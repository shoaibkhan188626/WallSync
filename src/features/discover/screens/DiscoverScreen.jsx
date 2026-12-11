import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import {
  Sparkles,
  RefreshCw,
  SlidersHorizontal,
  ArrowUp,
  WifiOff,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { WALLPAPER_CATEGORIES } from '../../../utils/constants';
import { MOCK_WALLPAPERS } from '../../../services/mockWallpapers';
import{} from '../../../services/'
import {
  WallpaperGridSkeleton,
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  AppButton,
  IconButton,
  SearchInput,
  CategoryPillList,
  WallpaperCard,
} from '../../../components';

const SCROLL_TOP_THRESHOLD = 450;

export function DiscoverScreen({ navigation }) {
  const { theme, isDark } = useTheme();
  const { isFavorite, toggleFavorite } = useFavorites();
  const insets = useSafeAreaInsets();

  const [selectedCategory, setSelectedCategory] = useState('all');
  const [showScrollTop, setShowScrollTop] = useState(false);

  const listRef = useRef(null);
  const fabAnim = useRef(new Animated.Value(0)).current;

  const filteredWallpapers = useMemo(() => {
    if (selectedCategory === 'all') {
      return MOCK_WALLPAPERS;
    }
    return MOCK_WALLPAPERS.filter(item =>
      item.metadata.categories.includes(selectedCategory),
    );
  }, [selectedCategory]);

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
      <ScreenHeader
        subtitle="WallSync Studio"
        title="Discover"
        rightAction={
          <IconButton
            icon={<SlidersHorizontal size={18} color={theme.colors.text} />}
            accessibilityLabel="Open search filters"
            onPress={() => navigation.navigate('Search')}
          />
        }
      />

      <SearchInput
        placeholder="Search photography, cameras, places..."
        onPress={() => navigation.navigate('Search')}
        style={{ marginBottom: theme.spacing.md }}
      />

      <CategoryPillList
        categories={WALLPAPER_CATEGORIES}
        selectedId={selectedCategory}
        onSelect={setSelectedCategory}
        style={{ marginBottom: theme.spacing.lg }}
      />

      <GlassCard
        variant="glass"
        elevated
        style={{ marginBottom: theme.spacing.lg }}
      >
        <View style={styles.badgeRow}>
          <Sparkles size={15} color={theme.colors.primary} />
          <AppText
            variant="label"
            color="primary"
            style={{ marginLeft: theme.spacing.xxs, letterSpacing: 1 }}
          >
            AUTO WALLPAPER ENGINE
          </AppText>
        </View>

        <AppText
          variant="heading"
          style={{
            marginTop: theme.spacing.xs,
            marginBottom: theme.spacing.xxs,
          }}
        >
          Independent Home & Lock Automation
        </AppText>

        <AppText variant="caption" style={{ marginBottom: theme.spacing.md }}>
          Schedule time-based, collection-driven, and offline-ready rotations
          across both screens.
        </AppText>

        <AppButton
          title="Configure Automation"
          variant="glass"
          size="sm"
          leftIcon={<RefreshCw size={15} color={theme.colors.primary} />}
          onPress={() => navigation.navigate('Settings')}
        />
      </GlassCard>

      <SectionHeader
        title="Curated Feed"
        subtitle={`${filteredWallpapers.length} high-resolution photographs`}
      />
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        ref={listRef}
        data={filteredWallpapers}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        ListHeaderComponent={renderHeader}
        columnWrapperStyle={styles.columnWrapper}
        contentContainerStyle={{
          paddingBottom: insets.bottom + 104,
        }}
        renderItem={({ item }) => (
          <WallpaperCard
            wallpaper={item}
            isFavorite={isFavorite(item.id)}
            onToggleFavorite={toggleFavorite}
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
            style={{ marginLeft: 5, fontSize: 11 }}
          >
            Top
          </AppText>
        </Pressable>
      </Animated.View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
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
