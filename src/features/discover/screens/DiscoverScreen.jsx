import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  SlidersHorizontal,
  WifiOff,
  RefreshCw,
  ChevronRight,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
} from '../../../utils/constants';
import { resolveEmptyFeedState } from '../../../utils/feedState';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { fetchDiscoverWallpapers } from '../../../services/wallpaperApi';
import {
  FEED_MAX_PAGE,
  FEED_PAGE_SIZE,
  usePaginatedFeed,
} from '../../../hooks/usePaginatedFeed';
import { loadAutomation } from '../../../services/automationService';
import {
  ScreenContainer,
  SectionHeader,
  AppButton,
  GlassCard,
  AppText,
  IconButton,
  CategoryPillList,
  ToneColorFilter,
  MasonryWallpaperGrid,
  WallpaperGridSkeleton,
  ScrollTopFab,
} from '../../../components';
import { shouldShowScrollTop } from '../../../components/ui/ScrollTopFab';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';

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
  const [automation, setAutomation] = useState(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      loadAutomation()
        .then(cfg => {
          if (!cancelled) {
            setAutomation(cfg);
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, []),
  );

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
            // pull-to-refresh / retry-for-complete. Appends and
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
  }, [selectedCategory, selectedTone, selectedColor, selectedProvider, loadFeed]);

  // Retry after a failed / partial fetch: same selection, same
  // seed, page 1, with the refresh signal so retry-for-complete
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
  }, [selectedCategory, selectedTone, selectedColor, selectedProvider, loadFeed]);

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

  const scrollToTop = () => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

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
          The sliders button still jumps there for filtered search. */}
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <AppText variant="label" color="textSecondary" style={styles.eyebrow}>
            WALLSYNC STUDIO
          </AppText>
          <AppText variant="title" numberOfLines={1}>
            Discover
          </AppText>
        </View>
        <IconButton
          icon={<SlidersHorizontal size={18} color={theme.colors.text} />}
          accessibilityLabel="Open search filters"
          onPress={() => navigation.navigate('Search')}
        />
      </View>

      <CategoryPillList
        categories={WALLPAPER_CATEGORIES}
        selectedId={selectedCategory}
        onSelect={setSelectedCategory}
        style={{ marginBottom: theme.spacing.sm }}
      />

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
        style={{ marginBottom: theme.spacing.md }}
      />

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
                  : 'Retry for complete results'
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

      <GlassCard
        variant="glass"
        padding="sm"
        onPress={() => navigation.navigate('Settings')}
        accessibilityLabel="Open auto-rotation settings"
        style={{ marginBottom: theme.spacing.md }}
      >
        <View style={styles.badgeRow}>
          <RefreshCw size={14} color={theme.colors.primary} />
          <AppText variant="caption" style={{ marginLeft: 8, flex: 1 }}>
            {automation?.enabled
              ? `Auto-rotation on — every ${automation.intervalHours}h from ${
                  automation.sourceType === 'category'
                    ? `${automation.category} category`
                    : automation.sourceType
                }${
                  automation.provider && automation.provider !== 'all'
                    ? ` · ${automation.provider}`
                    : ''
                } (${automation.target})`
              : 'Auto-rotation off — schedule wallpaper changes in Settings'}
          </AppText>
          <ChevronRight size={15} color={theme.colors.textSecondary} />
        </View>
      </GlassCard>

      <SectionHeader
        title={isOfflineFallback ? 'Curated Offline Feed' : 'Live Curated Feed'}
        subtitle={`${wallpapers.length} high-resolution photographs`}
      />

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
        onLongPress={openWallpaperActions}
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
    paddingTop: 8,
    paddingBottom: 14,
  },
  titleBlock: {
    flex: 1,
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
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
});
