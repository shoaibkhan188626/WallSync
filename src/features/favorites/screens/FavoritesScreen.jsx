import React, { useMemo, useState } from 'react';
import {
  View,
  FlatList,
  ScrollView,
  TextInput,
  Pressable,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Heart,
  FolderPlus,
  Folder,
  Pencil,
  Trash2,
  Check,
  X,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  AppButton,
  IconButton,
  WallpaperCard,
} from '../../../components';

export function FavoritesScreen({ navigation }) {
  const { theme } = useTheme();
  const {
    favoriteIds = [],
    isFavorite,
    toggleFavorite,
    collections = [],
    getSavedWallpaperById,
    createCollection,
    renameCollection,
    deleteCollection,
    isReady,
  } = useFavorites() || {};
  const insets = useSafeAreaInsets();

  const [selectedCollectionId, setSelectedCollectionId] = useState('favorites');
  const [creating, setCreating] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState('');

  const activeCollection = useMemo(
    () => collections.find(col => col.id === selectedCollectionId) || null,
    [collections, selectedCollectionId],
  );

  const displayedWallpapers = useMemo(() => {
    const ids =
      selectedCollectionId === 'favorites'
        ? favoriteIds
        : activeCollection?.wallpaperIds || [];

    if (!Array.isArray(ids)) return [];

    return ids.map(id => getSavedWallpaperById(id)).filter(Boolean);
  }, [selectedCollectionId, favoriteIds, activeCollection, getSavedWallpaperById]);

  const handleCreateCollection = () => {
    const created = createCollection(newCollectionName);
    if (created) {
      setSelectedCollectionId(created.id);
    }
    setNewCollectionName('');
    setCreating(false);
  };

  const startRename = col => {
    setRenamingId(col.id);
    setRenameText(col.name);
  };

  const commitRename = () => {
    if (renamingId) {
      renameCollection(renamingId, renameText);
    }
    setRenamingId(null);
    setRenameText('');
  };

  const handleDeleteCollection = colId => {
    deleteCollection(colId);
    if (selectedCollectionId === colId) {
      setSelectedCollectionId('favorites');
    }
  };

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', { wallpaper });
  };

  const renderHeader = () => (
    <View>
      <ScreenHeader
        subtitle="Saved on this device"
        title="Favorites"
        rightAction={
          <IconButton
            icon={<FolderPlus size={18} color={theme.colors.text} />}
            accessibilityLabel="New collection"
            onPress={() => setCreating(prev => !prev)}
          />
        }
      />

      {creating && (
        <GlassCard
          variant="surface"
          padding="sm"
          style={{ marginBottom: theme.spacing.md }}
        >
          <View style={styles.inlineRow}>
            <TextInput
              value={newCollectionName}
              onChangeText={setNewCollectionName}
              placeholder="Collection title (e.g. AMOLED Night)..."
              placeholderTextColor={theme.colors.textMuted}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleCreateCollection}
              style={[
                styles.inlineInput,
                {
                  color: theme.colors.text,
                  fontSize: theme.typography.sizes.sm,
                },
              ]}
            />
            <IconButton
              icon={<Check size={16} color={theme.colors.success} />}
              size="sm"
              variant="ghost"
              accessibilityLabel="Confirm create"
              onPress={handleCreateCollection}
            />
            <IconButton
              icon={<X size={16} color={theme.colors.textSecondary} />}
              size="sm"
              variant="ghost"
              accessibilityLabel="Cancel create"
              onPress={() => {
                setCreating(false);
                setNewCollectionName('');
              }}
            />
          </View>
        </GlassCard>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.collectionStrip}
        style={{ marginBottom: theme.spacing.lg }}
      >
        <Pressable
          onPress={() => setSelectedCollectionId('favorites')}
          accessibilityRole="button"
          accessibilityLabel="All favorites"
          accessibilityState={{ selected: selectedCollectionId === 'favorites' }}
          style={[
            styles.collectionChip,
            {
              backgroundColor:
                selectedCollectionId === 'favorites'
                  ? theme.colors.surfaceElevated
                  : theme.colors.glass,
              borderColor:
                selectedCollectionId === 'favorites'
                  ? theme.colors.primary
                  : theme.colors.glassBorder,
              borderRadius: theme.radius.lg,
            },
          ]}
        >
          <Heart
            size={15}
            color={
              selectedCollectionId === 'favorites'
                ? theme.colors.primary
                : theme.colors.textSecondary
            }
          />
          <AppText
            variant="caption"
            weight="semibold"
            color={
              selectedCollectionId === 'favorites' ? 'text' : 'textSecondary'
            }
            style={{ marginLeft: 6 }}
          >
            All Favorites ({favoriteIds.length})
          </AppText>
        </Pressable>

        {collections.map(col => {
          const active = selectedCollectionId === col.id;
          return (
            <Pressable
              key={col.id}
              onPress={() => setSelectedCollectionId(col.id)}
              accessibilityRole="button"
              accessibilityLabel={`Collection ${col.name}`}
              accessibilityState={{ selected: active }}
              style={[
                styles.collectionChip,
                {
                  backgroundColor: active
                    ? theme.colors.surfaceElevated
                    : theme.colors.glass,
                  borderColor: active
                    ? theme.colors.primary
                    : theme.colors.glassBorder,
                  borderRadius: theme.radius.lg,
                },
              ]}
            >
              <Folder
                size={15}
                color={
                  active ? theme.colors.primary : theme.colors.textSecondary
                }
              />
              <AppText
                variant="caption"
                weight="semibold"
                color={active ? 'text' : 'textSecondary'}
                style={{ marginLeft: 6 }}
              >
                {col.name} ({col.wallpaperIds.length})
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      {activeCollection && (
        <GlassCard
          variant="glass"
          padding="sm"
          style={{ marginBottom: theme.spacing.md }}
        >
          {renamingId === activeCollection.id ? (
            <View style={styles.inlineRow}>
              <TextInput
                value={renameText}
                onChangeText={setRenameText}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={commitRename}
                style={[
                  styles.inlineInput,
                  {
                    color: theme.colors.text,
                    fontSize: theme.typography.sizes.sm,
                  },
                ]}
              />
              <IconButton
                icon={<Check size={16} color={theme.colors.success} />}
                size="sm"
                variant="ghost"
                accessibilityLabel="Save name"
                onPress={commitRename}
              />
              <IconButton
                icon={<X size={16} color={theme.colors.textSecondary} />}
                size="sm"
                variant="ghost"
                accessibilityLabel="Cancel rename"
                onPress={() => setRenamingId(null)}
              />
            </View>
          ) : (
            <View style={styles.manageBar}>
              <AppText variant="caption" color="textSecondary">
                Manage "{activeCollection.name}"
              </AppText>
              <View style={styles.manageActions}>
                <IconButton
                  icon={<Pencil size={15} color={theme.colors.text} />}
                  size="sm"
                  variant="ghost"
                  accessibilityLabel="Rename collection"
                  onPress={() => startRename(activeCollection)}
                />
                <IconButton
                  icon={<Trash2 size={15} color={theme.colors.danger} />}
                  size="sm"
                  variant="ghost"
                  accessibilityLabel="Delete collection"
                  onPress={() => handleDeleteCollection(activeCollection.id)}
                />
              </View>
            </View>
          )}
        </GlassCard>
      )}

      <SectionHeader
        title={activeCollection ? activeCollection.name : 'Saved Wallpapers'}
        subtitle={`${displayedWallpapers.length} ${
          displayedWallpapers.length === 1 ? 'wallpaper' : 'wallpapers'
        }`}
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
          {activeCollection ? (
            <Folder size={22} color={theme.colors.primary} />
          ) : (
            <Heart size={22} color={theme.colors.primary} />
          )}
        </View>

        <AppText variant="subheading" align="center">
          {activeCollection
            ? `${activeCollection.name} is empty`
            : 'No saved wallpapers yet'}
        </AppText>

        <AppText
          variant="caption"
          align="center"
          style={{
            marginTop: theme.spacing.xs,
            marginBottom: theme.spacing.lg,
          }}
        >
          {activeCollection
            ? 'Open any wallpaper and tap the folder icon in the top bar to add it to this collection.'
            : 'Tap the heart on any photograph in Discover or Search to save it here.'}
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
        data={isReady ? displayedWallpapers : []}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={isReady ? renderEmpty() : (<GlassCard variant="glass" padding="xl"><AppText variant="caption" align="center">Loading saved wallpapers...</AppText></GlassCard>)}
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
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  collectionStrip: {
    gap: 8,
    paddingRight: 16,
  },
  collectionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    borderWidth: 1,
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  inlineInput: {
    flex: 1,
    paddingVertical: 4,
    paddingHorizontal: 8,
    includeFontPadding: false,
  },
  manageBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
  },
  manageActions: {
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
