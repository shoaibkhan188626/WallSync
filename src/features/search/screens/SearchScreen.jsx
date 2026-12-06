import React, { useMemo, useState } from 'react';
import { View, FlatList, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search as SearchIcon } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  IMAGE_PROVIDERS,
  WALLPAPER_CATEGORIES,
} from '../../../utils/constants';
import { MOCK_WALLPAPERS } from '../../../services/mockWallpapers';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  SearchInput,
  CategoryPillList,
  WallpaperCard,
} from '../../../components';

export function SearchScreen({ navigation }) {
  const { theme } = useTheme();
  const { isFavorite = () => false, toggleFavorite = () => {} } =
    useFavorites();
  const insets = useSafeAreaInsets();

  const [query, setQuery] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('all');
  const [selectedCategory, setSelectedCategory] = useState('all');

  const handleQueryChange = value => {
    if (typeof value === 'string') {
      setQuery(value);
    } else if (value?.nativeEvent?.text !== undefined) {
      setQuery(value.nativeEvent.text);
    } else {
      setQuery('');
    }
  };

  const results = useMemo(() => {
    const normalizedQuery =
      typeof query === 'string' ? query.trim().toLowerCase() : '';

    return MOCK_WALLPAPERS.filter(item => {
      if (
        selectedProvider !== 'all' &&
        item.source.provider !== selectedProvider
      ) {
        return false;
      }

      if (
        selectedCategory !== 'all' &&
        !item.metadata.categories.includes(selectedCategory)
      ) {
        return false;
      }

      if (!normalizedQuery) {
        return true;
      }

      const haystack = [
        item.metadata.title,
        item.source.photographer,
        item.source.provider,
        ...item.metadata.tags,
        ...item.metadata.categories,
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(normalizedQuery);
    });
  }, [query, selectedProvider, selectedCategory]);

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', { wallpaper });
  };

  // FIX: Store header as a JSX element rather than an inline render function
  // so FlatList updates it in place instead of unmounting SearchInput on every keystroke.
  const headerElement = (
    <View>
      <ScreenHeader subtitle="Multi-Provider Catalog" title="Search" />

      <SearchInput
        value={query}
        onChangeText={handleQueryChange}
        placeholder="Mountains, astrophotography, architecture..."
        style={{ marginBottom: theme.spacing.md }}
      />

      <CategoryPillList
        categories={IMAGE_PROVIDERS}
        selectedId={selectedProvider}
        onSelect={setSelectedProvider}
        style={{ marginBottom: theme.spacing.sm }}
      />

      <CategoryPillList
        categories={WALLPAPER_CATEGORIES}
        selectedId={selectedCategory}
        onSelect={setSelectedCategory}
        style={{ marginBottom: theme.spacing.lg }}
      />

      <SectionHeader
        title="Results"
        subtitle={`${results.length} matching wallpapers`}
      />
    </View>
  );

  const renderEmpty = () => (
    <GlassCard
      variant="glass"
      padding="xl"
      style={{ marginTop: theme.spacing.md, alignItems: 'center' }}
    >
      <View
        style={[
          styles.emptyIconWrap,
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
        No matching photographs
      </AppText>
      <AppText
        variant="caption"
        align="center"
        style={{ marginTop: theme.spacing.xs }}
      >
        Try clearing a provider or category filter or searching another keyword.
      </AppText>
    </GlassCard>
  );

  return (
    <ScreenContainer>
      <FlatList
        data={results}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // FIX: Pass JSX element directly instead of `renderHeader` function
        ListHeaderComponent={headerElement}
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
  emptyIconWrap: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
