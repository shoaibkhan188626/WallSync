import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  FlatList,
  ScrollView,
  Pressable,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search as SearchIcon, WifiOff } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
  
} from '../../../utils/constants';
import { resolveEmptyFeedState } from '../../../utils/feedState';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { searchRemoteWallpapers } from '../../../services/wallpaperApi';
import { resolveHasMore } from '../../../utils/pagination';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  SearchInput,
  CategoryPillList,
  ToneColorFilter,
  WallpaperCard,
  WallpaperGridSkeleton,
  ScrollTopFab,
} from '../../../components';
import { shouldShowScrollTop } from '../../../components/ui/ScrollTopFab';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';

const PAGE_SIZE = 20;

export function SearchScreen({ navigation }) {
  const { theme } = useTheme();
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const insets = useSafeAreaInsets();

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedProvider, setSelectedProvider] = useState('all');
  const [selectedTone, setSelectedTone] = useState('all');
  const [selectedColor, setSelectedColor] = useState(null);

  const [results, setResults] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [warning, setWarning] = useState(null);

  const requestSeqRef = useRef(0);
  const listRef = useRef(null);
  const [showScrollTop, setShowScrollTop] = useState(false);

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
    async ({ targetPage = 1, replace = true } = {}) => {
      if (!hasActiveFilter) {
        setResults([]);
        setHasMore(false);
        return;
      }

      const seq = ++requestSeqRef.current;
      if (replace) {
        setLoading(true);
      } else {
        setLoadingMore(true);
      }

      const response = await searchRemoteWallpapers({
        query: debouncedQuery,
        category: selectedCategory,
        provider: selectedProvider,
        tone: selectedTone,
        color: selectedColor,
        page: targetPage,
        pageSize: PAGE_SIZE,
      });

      if (seq !== requestSeqRef.current) {
        return;
      }

      setResults(prev => {
        if (replace) {
          return response.items;
        }
        const existingIds = new Set(prev.map(item => item.id));
        const uniqueNext = response.items.filter(
          item => !existingIds.has(item.id),
        );
        return [...prev, ...uniqueNext];
      });

      setIsOfflineFallback(Boolean(response.isOfflineFallback));
      setFetchFailed(Boolean(response.fetchFailed));
      setWarning(response.warning || null);
      setPage(targetPage);
      setHasMore(resolveHasMore({ meta: response.meta, items: response.items, pageSize: PAGE_SIZE, isOfflineFallback: response.isOfflineFallback , page: targetPage }));
      setLoading(false);
      setLoadingMore(false);
    },
    [
      hasActiveFilter,
      debouncedQuery,
      selectedCategory,
      selectedProvider,
      selectedTone,
      selectedColor,
    ],
  );

  useEffect(() => {
    runSearch({ targetPage: 1, replace: true });
  }, [runSearch]);

  const handleEndReached = () => {
    if (loading || loadingMore || !hasMore || page >= 100) {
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
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  };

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
      <ScreenHeader subtitle="Multi-Source Index" title="Search" />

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

          <AppText variant="subheading" align="center">
            {!hasActiveFilter
              ? 'Search across verified photography APIs'
              : fetchFailed
                ? resolveEmptyFeedState({ fetchFailed, hasFilter: true }).title
                : 'No matching wallpapers found'}
          </AppText>

          <AppText
            variant="caption"
            align="center"
            style={{ marginTop: theme.spacing.xs }}
          >
            {!hasActiveFilter
              ? 'Filter by category, source, tone or colour, or enter a subject above.'
              : fetchFailed
                ? resolveEmptyFeedState({ fetchFailed, hasFilter: true }).body
                : 'Try clearing filters or broadening your search term.'}
          </AppText>
        </View>
      </GlassCard>
    );
  };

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
        data={hasActiveFilter && !loading ? results : []}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.45}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={renderFooter()}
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
            onLongPress={openWallpaperActions}
            style={styles.gridItem}
          />
        )}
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
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
  },
  columnWrapper: {
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  gridItem: {
    width: '48.2%',
  },
  emptyContent: {
    alignItems: 'center',
  },
  iconCircle: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
});
