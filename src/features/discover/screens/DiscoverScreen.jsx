import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  FlatList,
  Animated,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  SlidersHorizontal,
  ArrowUp,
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
import { fetchDiscoverWallpapers } from '../../../services/wallpaperApi';
import { resolveHasMore } from '../../../utils/pagination';
import { loadAutomation } from '../../../services/automationService';
import {
  ScreenContainer,
  SectionHeader,
  AppButton,
  GlassCard,
  AppText,
  IconButton,
  SearchInput,
  CategoryPillList,
  ToneColorFilter,
  WallpaperCard,
  WallpaperGridSkeleton,
} from '../../../components';

const SCROLL_TOP_THRESHOLD = 450;
const PAGE_SIZE = 20;

// Fresh opaque seed per pull-to-refresh; must match the backend seed
// contract (<=32 chars, [A-Za-z0-9_-]).
function generateFeedSeed() {
  const random = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}-${random}`;
}

export function DiscoverScreen({ navigation }) {
  const { theme, isDark } = useTheme();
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
  const [wallpapers, setWallpapers] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [switchingFeed, setSwitchingFeed] = useState(false);
  const hasLoadedRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [warning, setWarning] = useState(null);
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
  const fabAnim = useRef(new Animated.Value(0)).current;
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
    }) => {
      const result = await fetchDiscoverWallpapers({
        category: targetCategory,
        tone: targetTone,
        color: targetColor,
        provider: targetProvider,
        page: targetPage,
        pageSize: PAGE_SIZE,
        seed: feedSeedRef.current,
      });

      // Drop stale responses: category or filters moved on mid-flight.
      if (
        activeCategoryRef.current !== targetCategory ||
        activeFiltersRef.current.tone !== targetTone ||
        activeFiltersRef.current.color !== targetColor ||
        activeFiltersRef.current.provider !== targetProvider
      ) {
        return;
      }

      setIsOfflineFallback(Boolean(result.isOfflineFallback));
      setFetchFailed(Boolean(result.fetchFailed));
      setWarning(result.warning || null);

      setWallpapers(prev => {
        if (replace) {
          return result.items;
        }
        const existingIds = new Set(prev.map(item => item.id));
        const uniqueNext = result.items.filter(
          item => !existingIds.has(item.id),
        );
        return [...prev, ...uniqueNext];
      });

      setHasMore(resolveHasMore({ meta: result.meta, items: result.items, pageSize: PAGE_SIZE, isOfflineFallback: result.isOfflineFallback , page: targetPage }));
      setPage(targetPage);
    },
    [],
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
  }, [selectedCategory, selectedTone, selectedColor, selectedProvider, loadFeed]);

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
    });
    setRefreshing(false);
  }, [selectedCategory, selectedTone, selectedColor, selectedProvider, loadFeed]);

  // Retry after a failed fetch: same selection, same seed, page 1.
  const handleRetry = useCallback(async () => {
    setSwitchingFeed(true);
    await loadFeed({
      targetCategory: selectedCategory,
      targetTone: selectedTone,
      targetColor: selectedColor,
      targetProvider: selectedProvider,
      targetPage: 1,
      replace: true,
    });
    setSwitchingFeed(false);
  }, [selectedCategory, selectedTone, selectedColor, selectedProvider, loadFeed]);

  const handleEndReached = useCallback(async () => {
    if (loadingInitial || loadingMore || refreshing || !hasMore || page >= 100) {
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
    loadingMore,
    refreshing,
    hasMore,
    selectedCategory,
    selectedTone,
    selectedColor,
    selectedProvider,
    page,
    loadFeed,
  ]);

  const updateScrollTopVisibility = visible => {
    setShowScrollTop(prev => {
      if (prev === visible) {
        return prev;
      }
      Animated.spring(fabAnim, {
        toValue: visible ? 1 : 0,
        friction: 7,
        tension: 150,
        useNativeDriver: true,
      }).start();
      return visible;
    });
  };

  const handleScroll = event => {
    const offsetY = event.nativeEvent.contentOffset.y;
    updateScrollTopVisibility(offsetY > SCROLL_TOP_THRESHOLD);
  };

  const scrollToTop = () => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

  const hasFilter =
    selectedTone !== 'all' ||
    Boolean(selectedColor) ||
    selectedProvider !== 'all';
  const emptyState = resolveEmptyFeedState({ fetchFailed, hasFilter });

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', { wallpaper });
  };

  const fabTranslateY = fabAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [24, 0],
  });

  const fabScale = fabAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.85, 1],
  });

  const renderHeader = () => (
    <View>
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <AppText variant="label" color="textSecondary" style={styles.eyebrow}>
            WALLSYNC STUDIO
          </AppText>
          <AppText variant="title" numberOfLines={1}>
            Discover
          </AppText>
        </View>
        <SearchInput
          placeholder="Search"
          onPress={() => navigation.navigate('Search')}
          style={styles.headerSearch}
        />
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
    if (!loadingMore) {
      return null;
    }
    return (
      <View style={styles.footerLoader}>
        <ActivityIndicator size="small" color={theme.colors.primary} />
      </View>
    );
  };

  return (
    <ScreenContainer>
      <FlatList
        ref={listRef}
        data={loadingInitial || switchingFeed ? [] : wallpapers}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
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
            </GlassCard>
          ) : null
        }
        columnWrapperStyle={styles.columnWrapper}
        contentContainerStyle={{
          paddingBottom: insets.bottom + 104,
        }}
        renderItem={({ item }) => (
          <WallpaperCard
            wallpaper={item}
            isFavorite={isFavorite(item.id)}
            onToggleFavorite={() => isReady && toggleFavorite(item)}
            onPress={openDetails}
            style={styles.gridItem}
          />
        )}
      />

      <Animated.View
        pointerEvents={showScrollTop ? 'auto' : 'none'}
        style={[
          styles.scrollTopWrapper,
          {
            bottom: Math.max(insets.bottom, theme.spacing.sm) + 74,
            right: theme.spacing.md,
            opacity: fabAnim,
            transform: [{ translateY: fabTranslateY }, { scale: fabScale }],
          },
        ]}
      >
        <Pressable
          onPress={scrollToTop}
          accessibilityRole="button"
          accessibilityLabel="Scroll to top"
          style={({ pressed }) => [
            styles.scrollTopButton,
            {
              backgroundColor: isDark
                ? 'rgba(18, 18, 22, 0.94)'
                : 'rgba(255, 255, 255, 0.95)',
              borderColor: theme.colors.glassBorder,
              borderRadius: theme.radius.full,
            },
            theme.shadows.md,
            pressed && styles.fabPressed,
          ]}
        >
          <ArrowUp size={18} color={theme.colors.primary} strokeWidth={2.3} />
          <AppText
            variant="label"
            weight="semibold"
            color="text"
            style={{ marginLeft: 5, fontSize: 12 }}
          >
            Top
          </AppText>
        </Pressable>
      </Animated.View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    paddingBottom: 14,
  },
  titleBlock: {
    flexShrink: 0,
  },
  eyebrow: {
    letterSpacing: 1.1,
    marginBottom: 2,
  },
  headerSearch: {
    flex: 1,
    height: 44,
  },
  retryButton: {
    alignSelf: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  columnWrapper: {
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  gridItem: {
    width: '48.2%',
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  scrollTopWrapper: {
    position: 'absolute',
    zIndex: 20,
  },
  scrollTopButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
  },
  fabPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.96 }],
  },
});
