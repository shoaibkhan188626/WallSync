import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search as SearchIcon, WifiOff } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
  
} from '../../../utils/constants';
import { resolveEmptyFeedState } from '../../../utils/feedState';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { searchRemoteWallpapers } from '../../../services/wallpaperApi';
import {
  FEED_MAX_PAGE,
  FEED_PAGE_SIZE,
  usePaginatedFeed,
} from '../../../hooks/usePaginatedFeed';
import {
  ScreenContainer,
  ScreenHeader,
  AppButton,
  SectionHeader,
  GlassCard,
  AppText,
  SearchInput,
  CategoryPillList,
  ToneColorFilter,
  MasonryWallpaperGrid,
  WallpaperGridSkeleton,
  ScrollTopFab,
} from '../../../components';
import { shouldShowScrollTop } from '../../../components/ui/ScrollTopFab';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';

export function SearchScreen({ navigation }) {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const insets = useSafeAreaInsets();

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedProvider, setSelectedProvider] = useState('all');
  const [selectedTone, setSelectedTone] = useState('all');
  const [selectedColor, setSelectedColor] = useState(null);

  const feed = usePaginatedFeed();
  const {
    items: results,
    page,
    hasMore,
    loading,
    loadingMore,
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
  const { loadPage: feedLoadPage, clear: feedClear } = feed;
  const listRef = useRef(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 350);

    return () => clearTimeout(timer);
  }, [query]);

  const hasActiveFilter =
    Boolean(debouncedQuery) ||
    selectedCategory !== 'all' ||
    selectedProvider !== 'all' ||
    selectedTone !== 'all' ||
    Boolean(selectedColor);

  const runSearch = useCallback(
    async ({ targetPage = 1, replace = true, refresh = false } = {}) => {
      if (!hasActiveFilter) {
        feedClear();
        return;
      }
      await feedLoadPage({
        targetPage,
        replace,
        // Hook supplies the stored continuation cursor on
        // appends and null on replace, so query/filter changes
        // reset pagination instead of replaying a stale cursor.
        fetchPage: (_page, { cursor: requestCursor } = {}) =>
          searchRemoteWallpapers({
            query: debouncedQuery,
            category: selectedCategory,
            provider: selectedProvider,
            tone: selectedTone,
            color: selectedColor,
            page: targetPage,
            pageSize: FEED_PAGE_SIZE,
            cursor: requestCursor,
            // Refresh signal (cache bypass) on replace only —
            // pull-to-refresh / retry-for-complete. Appends and
            // query/filter changes never send it.
            refresh: refresh && replace,
          }),
      });
    },
    [
      hasActiveFilter,
      debouncedQuery,
      selectedCategory,
      selectedProvider,
      selectedTone,
      selectedColor,
      feedLoadPage,
      feedClear,
    ],
  );

  useEffect(() => {
    runSearch({ targetPage: 1, replace: true });
  }, [runSearch]);

  // Pull-to-refresh: same selection, page 1 replace, refresh
  // signal so the cached page is bypassed for fresh results.
  const handleRefresh = useCallback(async () => {
    if (!hasActiveFilter) return;
    setRefreshing(true);
    try {
      await runSearch({ targetPage: 1, replace: true, refresh: true });
    } finally {
      setRefreshing(false);
    }
  }, [hasActiveFilter, runSearch]);

  const handleEndReached = () => {
    if (loading || loadingMore || loadMoreError || !hasMore || page >= FEED_MAX_PAGE) {
      return;
    }
    runSearch({ targetPage: page + 1, replace: false });
  };

  // Same back-to-top behaviour as Discover: shared threshold and
  // ScrollTopFab component, animated scroll to offset 0.
  const handleScroll = event => {
    setShowScrollTop(shouldShowScrollTop(event.nativeEvent.contentOffset.y));
  };

  const scrollToTop = () => {
    listRef.current?.scrollToOffset({
      offset: 0,
      animated: !reducedMotion,
    });
  };

  // Re-tapping the already-focused Search tab scrolls back to
  // the top (same behaviour as the ScrollTopFab).
  useEffect(() => {
    const unsubscribe = navigation.addListener?.('tabPress', event => {
      if (!event?.defaultPrevented && navigation.isFocused?.()) {
        listRef.current?.scrollToOffset({
          offset: 0,
          animated: !reducedMotion,
        });
      }
    });
    return unsubscribe;
  }, [navigation, reducedMotion]);

  const { openWallpaperActions, actionSheetProps } =
    useWallpaperActions(navigation);

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', {
      wallpaper,
      listContext: buildDetailsListContext(results, wallpaper, 'search'),
    });
  };

  const renderHeader = () => (
    <View>
      <ScreenHeader subtitle="Find your next wallpaper" title="Search" />

      <SearchInput
        value={query}
        onChangeText={text => setQuery(text.slice(0, 100))}
        placeholder="Mountains, astrophotography, architecture..."
        style={{ marginBottom: theme.spacing.md }}
      />

      <CategoryPillList
        categories={WALLPAPER_CATEGORIES}
        selectedId={selectedCategory}
        onSelect={setSelectedCategory}
        style={{ marginBottom: theme.spacing.md }}
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.providerRow}
        style={{ marginBottom: theme.spacing.sm }}
      >
        {WALLPAPER_PROVIDERS.map(provider => {
          const isSelected = provider.id === selectedProvider;
          return (
            <Pressable
              key={provider.id}
              onPress={() => setSelectedProvider(provider.id)}
              accessibilityRole="button"
              accessibilityLabel={`Provider ${provider.label}`}
              accessibilityState={{ selected: isSelected }}
              style={[
                styles.providerChip,
                {
                  backgroundColor: isSelected
                    ? theme.colors.surfaceElevated
                    : theme.colors.glass,
                  borderColor: isSelected
                    ? theme.colors.primary
                    : theme.colors.glassBorder,
                  borderRadius: theme.radius.md,
                },
              ]}
            >
              <AppText
                variant="label"
                color={isSelected ? 'primary' : 'textSecondary'}
                style={{ fontSize: 12 }}
              >
                {provider.label}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      <ToneColorFilter
        tone={selectedTone}
        onToneChange={setSelectedTone}
        color={selectedColor}
        onColorChange={setSelectedColor}
        style={{ marginBottom: theme.spacing.lg }}
      />

      {(isOfflineFallback || warning) && (
        <GlassCard
          variant="glass"
          padding="sm"
          style={{ marginBottom: theme.spacing.md }}
        >
          <View style={styles.fallbackRow}>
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
                  ? 'Refresh search'
                  : cursorError && results.length > 0
                  ? 'Retry loading more'
                  : 'Try again to load everything'
              }
              variant="glass"
              size="sm"
              onPress={() =>
                cursorError &&
                !cursorError.restartRequired &&
                results.length > 0
                  ? runSearch({ targetPage: page + 1, replace: false })
                  : runSearch({ targetPage: 1, replace: true, refresh: true })
              }
              style={{ marginTop: theme.spacing.sm, alignSelf: 'flex-start' }}
            />
          )}
        </GlassCard>
      )}

      {hasActiveFilter && (
        <SectionHeader
          title="Results"
          subtitle={
            loading
              ? 'Searching providers...'
              : `${results.length} matching photographs`
          }
        />
      )}

      {hasActiveFilter && loading && <WallpaperGridSkeleton count={6} />}
    </View>
  );

  const renderEmpty = () => {
    if (loading) {
      return null;
    }
    const emptyState = resolveEmptyFeedState({
      fetchFailed,
      hasFilter: true,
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

    return (
      <GlassCard
        variant="glass"
        padding="xl"
        style={{ marginTop: theme.spacing.xs }}
      >
        <View style={styles.emptyContent}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderRadius: theme.radius.full,
                marginBottom: theme.spacing.md,
              },
            ]}
          >
            <SearchIcon size={22} color={theme.colors.primary} />
          </View>

          <View
            style={[
              styles.accentRule,
              {
                backgroundColor: theme.colors.primary,
                borderRadius: theme.radius.full,
                marginBottom: theme.spacing.md,
              },
            ]}
          />

          <AppText variant="subheading" align="center">
            {!hasActiveFilter
              ? 'Search across verified photography APIs'
              : emptyState.title}
          </AppText>

          <AppText
            variant="caption"
            align="center"
            style={{ marginTop: theme.spacing.xs }}
          >
            {!hasActiveFilter
              ? 'Filter by category, source, tone or colour, or enter a subject above.'
              : emptyState.body}
          </AppText>
          {hasActiveFilter && (fetchFailed || cursorError || cachePartial) && (
            <AppButton
              title="Retry"
              variant="glass"
              size="sm"
              onPress={() =>
                runSearch({ targetPage: 1, replace: true, refresh: true })
              }
              style={{ marginTop: theme.spacing.md }}
            />
          )}
          {hasActiveFilter && emptyState.showLoadMore && !loadMoreError && (
            // Empty page (including partial-empty) but the backend
            // says more pages exist (hasMore preserved): offer the
            // continuation explicitly alongside Retry — an empty
            // list may never fire onEndReached. Suppressed while a
            // load-more error is showing, whose footer retry
            // already re-requests the same failed page.
            <AppButton
              title="Load more results"
              variant="glass"
              size="sm"
              onPress={() => runSearch({ targetPage: page + 1, replace: false })}
              style={{ marginTop: theme.spacing.md }}
            />
          )}
        </View>
      </GlassCard>
    );
  };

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
                ? 'Refresh search'
                : 'Retry loading more'
            }
            variant="glass"
            size="sm"
            onPress={() =>
              cursorError?.restartRequired
                ? runSearch({ targetPage: 1, replace: true, refresh: true })
                : runSearch({ targetPage: page + 1, replace: false })
            }
            style={{ marginTop: theme.spacing.sm }}
          />
        </View>
      );
    }
    if (hasMore && results.length > 0 && page < FEED_MAX_PAGE) {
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
        items={hasActiveFilter && !loading ? results : []}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.45}
        refreshControl={
          hasActiveFilter ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={theme.colors.primary}
              colors={[theme.colors.primary]}
            />
          ) : undefined
        }
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={renderFooter()}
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
  fallbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  providerRow: {
    gap: 8,
    paddingRight: 16,
  },
  providerChip: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
  },
  emptyContent: {
    alignItems: 'center',
  },
  accentRule: {
    width: 28,
    height: 3,
  },
  iconCircle: {
    width: 52,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
});
