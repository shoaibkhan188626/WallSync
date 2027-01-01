import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  View,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  SlidersHorizontal,
  WifiOff,
  RefreshCw,
  ChevronRight,
  X,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
} from '../../../utils/constants';
import { resolveEmptyFeedState } from '../../../utils/feedState';
import {
  wallpaperOfTheDay,
  parseStoredWotd,
  serializeWotd,
  WOTD_STORAGE_KEY,
} from '../../../utils/wallpaperOfDay';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { fetchDiscoverWallpapers } from '../../../services/wallpaperApi';
import {
  FEED_MAX_PAGE,
  FEED_PAGE_SIZE,
  usePaginatedFeed,
} from '../../../hooks/usePaginatedFeed';
import { AutomationSyncContext } from '../../automation/AutomationSyncContext';
import { formatAutomationStatus } from '../../automation/automationStatus';
import { useTabRetapScroll } from '../../../hooks/useTabRetapScroll';
import { storage } from '../../../services/storage';
import {
  ScreenContainer,
  AppButton,
  GlassCard,
  AppText,
  IconButton,
  CategoryPillList,
  ToneColorFilter,
  MasonryWallpaperGrid,
  CachedImage,
  WallpaperGridSkeleton,
  ScrollTopFab,
} from '../../../components';
import { shouldShowScrollTop } from '../../../components/ui/ScrollTopFab';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';
import {
  PINNED_CATEGORIES_STORAGE_KEY,
  parsePinnedCategories,
  serializePinnedCategories,
  togglePinnedCategory,
  orderCategories,
} from '../../../utils/pinnedCategories';

const AUTO_ROTATION_CARD_DISMISSED_KEY =
  '@wallsync/discover_auto_rotation_card_dismissed_v1';
const LONG_PRESS_HINT_SEEN_KEY = '@wallsync/discover_long_press_hint_seen_v1';

// Fresh opaque seed per pull-to-refresh; must match the backend seed
// contract (<=32 chars, [A-Za-z0-9_-]).
function generateFeedSeed() {
  const random = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}-${random}`;
}

export function DiscoverScreen({ navigation }) {
  const { theme } = useTheme();
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const insets = useSafeAreaInsets();

  const [selectedCategory, setSelectedCategory] = useState('all');
  const [pinnedCategories, setPinnedCategories] = useState([]);

  useEffect(() => {
    let cancelled = false;
    storage
      .getItem(PINNED_CATEGORIES_STORAGE_KEY)
      .then(raw => {
        if (!cancelled) {
          setPinnedCategories(parsePinnedCategories(raw));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTogglePinned = useCallback(categoryId => {
    setPinnedCategories(previous => {
      const next = togglePinnedCategory(previous, categoryId);
      storage
        .setItem(PINNED_CATEGORIES_STORAGE_KEY, serializePinnedCategories(next))
        .catch(() => {});
      return next;
    });
  }, []);
  // Phase B tone/colour filters. They persist across category
  // switches (only the refresh seed is category-scoped), so a user
  // browsing AMOLED nature can hop to AMOLED space in one tap.
  const [selectedTone, setSelectedTone] = useState('all');
  const [selectedColor, setSelectedColor] = useState(null);
  // Source filter, same contract as Search: 'all' = every provider
  // (param omitted), otherwise one provider id. Persists across
  // category switches, refresh and load-more like tone/colour.
  const [selectedProvider, setSelectedProvider] = useState('all');
  // Shared feed state machine; Discover drives its own
  // initial/switching/refreshing flags around it (manageLoading
  // off) and drops stale responses by category/filter identity.
  const feed = usePaginatedFeed({ initialHasMore: true });
  const {
    items: wallpapers,
    page,
    hasMore,
    setHasMore,
    loadingMore,
    setLoadingMore,
    isOfflineFallback,
    fetchFailed,
    warning,
    partial,
    serviceUnavailable,
    allProvidersFailed,
    loadMoreError,
    cursor,
    stopReason,
    cursorError,
    cached,
    cachePartial,
  } = feed;
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [switchingFeed, setSwitchingFeed] = useState(false);
  const hasLoadedRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  // Live provider config (WS75): no duplicate storage read on focus.
  const automationSync = useContext(AutomationSyncContext);
  const automation = automationSync?.loaded ? automationSync.config : null;
  const [showFilters, setShowFilters] = useState(null);
  // null = dismissal/seen flags not loaded yet; the card and hint
  // render only once known not dismissed/seen, so they never flash
  // for users who already dismissed them.
  const [rotationCardDismissed, setRotationCardDismissed] = useState(null);
  const [longPressHintSeen, setLongPressHintSeen] = useState(null);
  const [wotd, setWotd] = useState(null);

  useEffect(() => {
    let cancelled = false;
    storage
      .getString(AUTO_ROTATION_CARD_DISMISSED_KEY)
      .then(value => {
        if (!cancelled) {
          setRotationCardDismissed(value === '1');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRotationCardDismissed(false);
        }
      });
    storage
      .getString(LONG_PRESS_HINT_SEEN_KEY)
      .then(value => {
        if (!cancelled) {
          setLongPressHintSeen(value === '1');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLongPressHintSeen(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dismissRotationCard = useCallback(() => {
    setRotationCardDismissed(true);
    storage.setString(AUTO_ROTATION_CARD_DISMISSED_KEY, '1').catch(() => {});
  }, []);

  const dismissLongPressHint = useCallback(() => {
    setLongPressHintSeen(true);
    storage.setString(LONG_PRESS_HINT_SEEN_KEY, '1').catch(() => {});
  }, []);

  // Pin today's pick: stored wallpaper wins all day; first feed
  // of the day chooses and stores it.
  useEffect(() => {
    let cancelled = false;
    storage
      .getString(WOTD_STORAGE_KEY)
      .then(raw => {
        if (cancelled) return;
        const stored = parseStoredWotd(raw);
        if (stored) {
          setWotd(stored);
        } else if (wallpapers.length > 0) {
          const pick = wallpaperOfTheDay(wallpapers);
          if (pick) {
            setWotd(pick);
            storage
              .setString(WOTD_STORAGE_KEY, serializeWotd(pick))
              .catch(() => {});
          }
        }
      })
      .catch(() => {
        if (!cancelled && wallpapers.length > 0) {
          setWotd(wallpaperOfTheDay(wallpapers));
        }
      });
    return () => {
      cancelled = true;
    };
    // Only the first non-empty feed matters; later pages must not
    // change today's pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallpapers.length > 0]);

  const listRef = useRef(null);
  const activeCategoryRef = useRef(selectedCategory);
  const activeFiltersRef = useRef({
    tone: selectedTone,
    color: selectedColor,
    provider: selectedProvider,
  });
  const previousCategoryRef = useRef(selectedCategory);
  // Current refresh seed: null = unseeded (cached) feed. Pagination
  // reuses it so pages don't reshuffle mid-scroll; category switch
  // clears it so a fresh category starts on the fast cached feed.
  const feedSeedRef = useRef(null);

  const loadFeed = useCallback(
    async ({
      targetCategory,
      targetTone,
      targetColor,
      targetProvider,
      targetPage,
      replace = false,
      refresh = false,
    }) => {
      await feed.loadPage({
        targetPage,
        replace,
        manageLoading: false,
        // Cursor is the hook's stored continuation for appends
        // and null on replace (category/filter/refresh/retry),
        // so a stale cursor never crosses selections.
        fetchPage: (_page, { cursor: requestCursor } = {}) =>
          fetchDiscoverWallpapers({
            category: targetCategory,
            tone: targetTone,
            color: targetColor,
            provider: targetProvider,
            page: targetPage,
            pageSize: FEED_PAGE_SIZE,
            seed: feedSeedRef.current,
            cursor: requestCursor,
            // Refresh signal (cache bypass) on replace only —
            // pull-to-refresh / try-again-for-full-results. Appends and
            // selection switches never send it.
            refresh: refresh && replace,
          }),
        // Drop stale responses: category or filters moved on mid-flight.
        isStale: () =>
          activeCategoryRef.current !== targetCategory ||
          activeFiltersRef.current.tone !== targetTone ||
          activeFiltersRef.current.color !== targetColor ||
          activeFiltersRef.current.provider !== targetProvider,
      });
    },
    // feed.loadPage is stable; feed object identity is not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feed.loadPage],
  );

  // Category or tone/colour change: back to page 1, replace the
  // feed. The refresh seed clears only on a category switch (fresh
  // category = fast cached feed); a filter change keeps the seed so
  // the shuffled order stays consistent, and pull-to-refresh always
  // generates a fresh one. Filters persist across categories.
  useEffect(() => {
    activeCategoryRef.current = selectedCategory;
    activeFiltersRef.current = {
      tone: selectedTone,
      color: selectedColor,
      provider: selectedProvider,
    };
    if (previousCategoryRef.current !== selectedCategory) {
      previousCategoryRef.current = selectedCategory;
      feedSeedRef.current = null;
    }
    let isCancelled = false;

    const bootstrap = async () => {
      if (hasLoadedRef.current) {
        setSwitchingFeed(true);
      } else {
        setLoadingInitial(true);
      }
      setHasMore(true);
      await loadFeed({
        targetCategory: selectedCategory,
        targetTone: selectedTone,
        targetColor: selectedColor,
        targetProvider: selectedProvider,
        targetPage: 1,
        replace: true,
      });
      if (!isCancelled) {
        hasLoadedRef.current = true;
        setLoadingInitial(false);
        setSwitchingFeed(false);
      }
    };

    bootstrap();

    return () => {
      isCancelled = true;
    };
  }, [
    selectedCategory,
    selectedTone,
    selectedColor,
    selectedProvider,
    loadFeed,
    setHasMore,
  ]);

  const handleRefresh = useCallback(async () => {
    feedSeedRef.current = generateFeedSeed();
    setRefreshing(true);
    await loadFeed({
      targetCategory: selectedCategory,
      targetTone: selectedTone,
      targetColor: selectedColor,
      targetProvider: selectedProvider,
      targetPage: 1,
      replace: true,
      refresh: true,
    });
    setRefreshing(false);
  }, [
    selectedCategory,
    selectedTone,
    selectedColor,
    selectedProvider,
    loadFeed,
  ]);

  // Retry after a failed / partial fetch: same selection, same
  // seed, page 1, with the refresh signal so trying again for full results
  // bypasses the cached partial page instead of re-serving it.
  const handleRetry = useCallback(async () => {
    setSwitchingFeed(true);
    await loadFeed({
      targetCategory: selectedCategory,
      targetTone: selectedTone,
      targetColor: selectedColor,
      targetProvider: selectedProvider,
      targetPage: 1,
      replace: true,
      refresh: true,
    });
    setSwitchingFeed(false);
  }, [
    selectedCategory,
    selectedTone,
    selectedColor,
    selectedProvider,
    loadFeed,
  ]);

  // Retry a failed append (incl. cursor-store unavailable, where
  // the hook preserved cursor + hasMore): same page + cursor, no
  // refresh signal — this is a continuation, not a restart.
  const handleRetryAppend = useCallback(async () => {
    setLoadingMore(true);
    await loadFeed({
      targetCategory: selectedCategory,
      targetTone: selectedTone,
      targetColor: selectedColor,
      targetProvider: selectedProvider,
      targetPage: page + 1,
      replace: false,
    });
    setLoadingMore(false);
  }, [
    selectedCategory,
    selectedTone,
    selectedColor,
    selectedProvider,
    page,
    loadFeed,
    setLoadingMore,
  ]);

  const handleEndReached = useCallback(async () => {
    if (
      loadingInitial ||
      switchingFeed ||
      loadingMore ||
      refreshing ||
      loadMoreError ||
      !hasMore ||
      page >= FEED_MAX_PAGE
    ) {
      return;
    }
    setLoadingMore(true);
    await loadFeed({
      targetCategory: selectedCategory,
      targetTone: selectedTone,
      targetColor: selectedColor,
      targetProvider: selectedProvider,
      targetPage: page + 1,
      replace: false,
    });
    setLoadingMore(false);
  }, [
    loadingInitial,
    switchingFeed,
    loadingMore,
    refreshing,
    loadMoreError,
    hasMore,
    selectedCategory,
    selectedTone,
    selectedColor,
    selectedProvider,
    page,
    loadFeed,
    setLoadingMore,
  ]);

  const handleScroll = event => {
    setShowScrollTop(shouldShowScrollTop(event.nativeEvent.contentOffset.y));
  };

  const reducedMotion = useReducedMotion();
  const scrollToTop = useCallback(() => {
    listRef.current?.scrollToOffset({
      offset: 0,
      animated: !reducedMotion,
    });
  }, [reducedMotion]);

  // Re-tapping the Discover tab scrolls back to the top
  // (deferred past tabPress dispatch, WS78).
  useTabRetapScroll(navigation, scrollToTop);

  const hasFilter =
    selectedTone !== 'all' ||
    Boolean(selectedColor) ||
    selectedProvider !== 'all';
  const emptyState = resolveEmptyFeedState({
    fetchFailed,
    hasFilter,
    partial,
    serviceUnavailable,
    allProvidersFailed,
    hasMore,
    page,
    maxPage: FEED_MAX_PAGE,
    stopReason,
    cursor,
    cursorError,
    cached,
    cachePartial,
  });

  const { openWallpaperActions, actionSheetProps } =
    useWallpaperActions(navigation);

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', {
      wallpaper,
      // Loaded-list snapshot so Details swipe left/right walks the
      // feed the user came from (windowed in the helper).
      listContext: buildDetailsListContext(wallpapers, wallpaper, 'discover'),
    });
  };

  const renderHeader = () => (
    <View>
      {/* No search field here: the dedicated Search tab owns search.
          The sliders button toggles the provider/tone/colour
          filters below. */}
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <AppText variant="title" numberOfLines={1}>
              Discover
            </AppText>
            {/* Identity gesture: a single accent dot beside the
                wordmark, in the theme primary. */}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.titleDot,
                { backgroundColor: theme.colors.primary },
              ]}
            />
          </View>
        </View>
        <IconButton
          icon={<SlidersHorizontal size={18} color={theme.colors.text} />}
          accessibilityLabel={
            showFilters ?? hasFilter ? 'Hide filters' : 'Show filters'
          }
          accessibilityState={{ expanded: showFilters ?? hasFilter }}
          onPress={() => setShowFilters(value => !(value ?? hasFilter))}
        />
      </View>

      <CategoryPillList
        categories={orderCategories(WALLPAPER_CATEGORIES, pinnedCategories)}
        selectedId={selectedCategory}
        onSelect={setSelectedCategory}
          onLongPress={handleTogglePinned}
          pinnedIds={pinnedCategories}
        style={{ marginBottom: theme.spacing.sm }}
      />

      {selectedCategory === 'all' && !hasFilter && wotd && (
        <Pressable
          onPress={() => openDetails(wotd)}
          accessibilityRole="button"
          accessibilityLabel="Wallpaper of the day, open details"
          style={[
            styles.wotdHero,
            {
              borderRadius: theme.radius.lg,
              borderColor: theme.colors.glassBorder,
              marginBottom: theme.spacing.md,
            },
          ]}
        >
          <CachedImage
            source={{
              uri: wotd?.source?.previewUrl || wotd?.source?.originalUrl,
            }}
            resizeMode="cover"
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.wotdScrim} />
          <View style={styles.wotdText}>
            <AppText variant="caption" weight="bold" color="#10B981">
              WALLPAPER OF THE DAY
            </AppText>
            <AppText variant="title" color="#FFFFFF" numberOfLines={1}>
              {wotd?.metadata?.title || 'Today’s pick'}
            </AppText>
          </View>
        </Pressable>
      )}

      {(showFilters ?? hasFilter) && (
        <>
          <CategoryPillList
            categories={WALLPAPER_PROVIDERS}
            selectedId={selectedProvider}
            onSelect={setSelectedProvider}
            accessibilityLabelPrefix="Provider"
            style={{ marginBottom: theme.spacing.sm }}
          />

          <ToneColorFilter
            tone={selectedTone}
            onToneChange={setSelectedTone}
            color={selectedColor}
            onColorChange={setSelectedColor}
            style={{ marginBottom: theme.spacing.sm }}
          />
        </>
      )}

      {(isOfflineFallback || warning) && (
        <GlassCard
          variant="glass"
          padding="sm"
          style={{ marginBottom: theme.spacing.md }}
        >
          <View style={styles.badgeRow}>
            <WifiOff size={14} color={theme.colors.warning} />
            <AppText
              variant="caption"
              color="warning"
              style={{ marginLeft: 8, flex: 1 }}
            >
              {warning || 'Offline sample catalog — live catalog unavailable.'}
            </AppText>
          </View>
          {(cachePartial || partial || cursorError) && (
            <AppButton
              title={
                cursorError?.restartRequired
                  ? 'Refresh feed'
                  : cursorError && wallpapers.length > 0
                  ? 'Retry loading more'
                  : 'Try again to load everything'
              }
              variant="glass"
              size="sm"
              onPress={
                cursorError &&
                !cursorError.restartRequired &&
                wallpapers.length > 0
                  ? handleRetryAppend
                  : handleRetry
              }
              style={{ marginTop: theme.spacing.sm, alignSelf: 'flex-start' }}
            />
          )}
        </GlassCard>
      )}

      {rotationCardDismissed === false && (
        <GlassCard
          variant="glass"
          padding="sm"
          style={{ marginBottom: theme.spacing.sm }}
        >
          <View style={styles.badgeRow}>
            <Pressable
              onPress={() => navigation.navigate('Settings')}
              accessibilityRole="button"
              accessibilityLabel="Open auto-rotation settings"
              style={({ pressed }) => [
                styles.rotationCardMain,
                pressed && styles.pressedDim,
              ]}
            >
              <RefreshCw size={14} color={theme.colors.primary} />
              <AppText variant="caption" style={{ marginLeft: 8, flex: 1 }}>
                {formatAutomationStatus({
                  config: automation,
                  syncState: automationSync?.syncState,
                  loaded: automationSync?.loaded,
                  loadError: automationSync?.loadError,
                  validation: automationSync?.validation,
                  prefix: true,
                })}
              </AppText>
              <ChevronRight size={15} color={theme.colors.textSecondary} />
            </Pressable>
            <Pressable
              onPress={dismissRotationCard}
              accessibilityRole="button"
              accessibilityLabel="Dismiss auto-rotation card"
              style={({ pressed }) => [
                styles.dismissButton,
                pressed && styles.pressedDim,
              ]}
            >
              <X size={16} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        </GlassCard>
      )}

      {longPressHintSeen === false &&
        !loadingInitial &&
        wallpapers.length > 0 && (
          <GlassCard
            variant="glass"
            padding="sm"
            style={{ marginBottom: theme.spacing.sm }}
          >
            <View style={styles.badgeRow}>
              <AppText variant="caption" style={{ flex: 1 }}>
                Tip: long-press a wallpaper for more options, like applying,
                downloading or adding it to a collection.
              </AppText>
              <Pressable
                onPress={dismissLongPressHint}
                accessibilityRole="button"
                accessibilityLabel="Dismiss long-press tip"
                style={({ pressed }) => [
                  styles.dismissButton,
                  pressed && styles.pressedDim,
                ]}
              >
                <X size={16} color={theme.colors.textSecondary} />
              </Pressable>
            </View>
          </GlassCard>
        )}

      {(loadingInitial || switchingFeed) && (
        <View accessibilityLabel="Loading wallpapers">
          <WallpaperGridSkeleton count={6} />
        </View>
      )}
    </View>
  );

  const renderFooter = () => {
    if (loadingMore) {
      return (
        <View style={styles.footerLoader}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
        </View>
      );
    }
    if (loadMoreError) {
      return (
        <View style={styles.footerLoader}>
          <AppText variant="caption" color="warning" align="center">
            {loadMoreError}
          </AppText>
          <AppButton
            title={
              cursorError?.restartRequired
                ? 'Refresh feed'
                : 'Retry loading more'
            }
            variant="glass"
            size="sm"
            onPress={
              cursorError?.restartRequired ? handleRetry : handleRetryAppend
            }
            style={{ marginTop: theme.spacing.sm }}
          />
        </View>
      );
    }
    if (hasMore && wallpapers.length > 0 && page < FEED_MAX_PAGE) {
      return (
        <View style={styles.footerLoader}>
          <AppButton
            title="Load more results"
            variant="glass"
            size="sm"
            onPress={handleEndReached}
          />
        </View>
      );
    }
    return null;
  };

  return (
    <ScreenContainer>
      <MasonryWallpaperGrid
        hideCategoryBadge={selectedCategory !== 'all'}
        ref={listRef}
        items={loadingInitial || switchingFeed ? [] : wallpapers}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.45}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
        ListHeaderComponent={renderHeader()}
        ListFooterComponent={renderFooter()}
        ListEmptyComponent={
          !loadingInitial && !switchingFeed ? (
            <GlassCard variant="glass" padding="xl">
              <AppText variant="subheading" align="center">
                {emptyState.title}
              </AppText>
              <AppText
                variant="caption"
                align="center"
                style={{ marginTop: theme.spacing.xs }}
              >
                {emptyState.body}
              </AppText>
              {emptyState.showRetry && (
                <AppButton
                  title="Retry"
                  variant="glass"
                  size="sm"
                  onPress={handleRetry}
                  style={[styles.retryButton, { marginTop: theme.spacing.md }]}
                />
              )}
              {emptyState.showLoadMore && !loadMoreError && (
                // Partial-empty / empty page with backend hasMore:
                // Load More alongside Retry (same filtered
                // selection + seed via handleEndReached).
                <AppButton
                  title="Load more results"
                  variant="glass"
                  size="sm"
                  onPress={handleEndReached}
                  style={[styles.retryButton, { marginTop: theme.spacing.sm }]}
                />
              )}
            </GlassCard>
          ) : null
        }
        contentContainerStyle={{
          paddingBottom: insets.bottom + 104,
        }}
        isFavorite={isFavorite}
        onToggleFavorite={item => isReady && toggleFavorite(item)}
        onPress={openDetails}
        onLongPress={item => {
          // Using the gesture retires the first-run tip.
          if (longPressHintSeen === false) {
            dismissLongPressHint();
          }
          openWallpaperActions(item);
        }}
      />

      <ScrollTopFab visible={showScrollTop} onPress={scrollToTop} />
      <WallpaperActionSheet {...actionSheetProps} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 4,
    paddingBottom: 8,
  },
  titleBlock: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: 7,
    marginTop: 10,
  },
  rotationCardMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
  },
  dismissButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    // No negative margins: the full 48dp box is the real,
    // unclipped touch region.
  },
  pressedDim: {
    opacity: 0.7,
  },
  eyebrow: {
    letterSpacing: 1.1,
    marginBottom: 2,
  },
  retryButton: {
    alignSelf: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  wotdHero: {
    height: 210,
    overflow: 'hidden',
    borderWidth: 1,
    justifyContent: 'flex-end',
  },
  wotdScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  wotdText: { padding: 16 },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
});
