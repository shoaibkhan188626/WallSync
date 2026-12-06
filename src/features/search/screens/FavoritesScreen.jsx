import React, { useMemo } from 'react';
import { View, FlatList, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Heart } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { MOCK_WALLPAPERS } from '../../../services/mockWallpapers';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  AppButton,
  WallpaperCard,
} from '../../../components';

export function FavoritesScreen({ navigation }) {
  const { theme } = useTheme();
  const { favoriteIds, isFavorite, toggleFavorite } = useFavorites();
  const insets = useSafeAreaInsets();

  const savedWallpapers = useMemo(
    () =>
      favoriteIds
        .map(id => MOCK_WALLPAPERS.find(item => item.id === id))
        .filter(Boolean),
    [favoriteIds],
  );

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', { wallpaper });
  };

  const renderHeader = () => (
    <View>
      <ScreenHeader subtitle="Offline Vault" title="Favorites" />
      <SectionHeader
        title="Saved Wallpapers"
        subtitle={`${savedWallpapers.length} bookmarked`}
      />
    </View>
  );

  const renderEmpty = () => (
    <GlassCard
      variant="glass"
      padding="xl"
      style={{ marginTop: theme.spacing.sm }}
    >
      <View style={styles.center}>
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
          <Heart size={22} color={theme.colors.primary} />
        </View>

        <AppText variant="subheading" align="center">
          No saved wallpapers yet
        </AppText>

        <AppText
          variant="caption"
          align="center"
          style={{
            marginTop: theme.spacing.xs,
            marginBottom: theme.spacing.lg,
          }}
        >
          Tap the heart on any photograph in Discover or Search to save it here.
        </AppText>

        <AppButton
          title="Browse Discover"
          variant="primary"
          size="sm"
          onPress={() => navigation.navigate('Discover')}
        />
      </View>
    </GlassCard>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={savedWallpapers}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={renderEmpty}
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
  columnWrapper: {
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  gridItem: {
    width: '48.2%',
  },
  center: {
    alignItems: 'center',
  },
  iconCircle: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
