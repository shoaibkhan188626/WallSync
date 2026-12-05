import React, { useMemo, useState } from 'react';
import { View, StyleSheet, FlatList } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sparkles, RefreshCw, SlidersHorizontal } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { WALLPAPER_CATEGORIES } from '../../../utils/constants';
import { MOCK_WALLPAPERS } from '../../../services/mockWallpapers';
import {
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

const CURATED_CATEGORIES = [
  'Nature & Landscapes',
  'Architecture',
  'Space & Astro',
  'Automotive',
  'Wildlife & Macro',
  'Cinematic',
];

export function DiscoverScreen({ navigation }) {
  const { theme } = useTheme();
  const { isFavorite, toggleFavorite } = useFavorites();
  const insets = useSafeAreaInsets();
  const [selectedCategory, setSelectedCategory] = useState('all');

  const filteredWallpapers = useMemo(() => {
    if (selectedCategory === 'all') {
      return MOCK_WALLPAPERS;
    }
    return MOCK_WALLPAPERS.filter(item =>
      item.metadata.categories(selectedCategory),
    );
  }, [selectedCategory]);

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', { wallpaper });
  };

  const renderHeader = () => (
    <View>
      <ScreenHeader
        subtitle="Discover"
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
          Schedule time-based, collection-driven, and offline rotations across
          both screens
        </AppText>

        <AppButton
          title="Configure Automation"
          variant="glass"
          size="sm"
          leftIcon={<RefreshCw size={15} color={theme.spacing.primary} />}
          onPress={() => navigation.navigate('Settings')}
        />

        <SectionHeader
          title="Curated Feed"
          subtitle={`${filteredWallpapers.length} high-resolution photographs`}
        />
      </GlassCard>
    </View>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={filteredWallpapers}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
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
});
