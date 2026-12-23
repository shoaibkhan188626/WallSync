import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  TextInput,
  Pressable,
  Modal,
  Alert,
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
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { useFavorites } from '../../../hooks/useFavorites';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  AppButton,
  IconButton,
  MasonryWallpaperGrid,
} from '../../../components';

export function FavoritesScreen({ navigation }) {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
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
  const [menuCollection, setMenuCollection] = useState(null);
  const listRef = useRef(null);

  // Re-tapping the already-focused Favourites tab scrolls the
  // grid back to the top.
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

  const confirmDeleteCollection = col => {
    setMenuCollection(null);
    Alert.alert(
      'Delete collection?',
      `"${col.name}" will be removed. Wallpapers stay in All Favourites.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => handleDeleteCollection(col.id),
        },
      ],
    );
  };

  const handleDeleteCollection = colId => {
    deleteCollection(colId);
    if (selectedCollectionId === colId) {
      setSelectedCollectionId('favorites');
    }
  };

  const { openWallpaperActions, actionSheetProps } =
    useWallpaperActions(navigation);

  const openDetails = wallpaper => {
    navigation.navigate('WallpaperDetails', {
      wallpaper,
      listContext: buildDetailsListContext(
        displayedWallpapers,
        wallpaper,
        selectedCollectionId === 'favorites' ? 'favourites' : 'collection',
      ),
    });
  };

  const renderHeader = () => (
    <View>
      <ScreenHeader
        subtitle="Saved on this device"
        title="Favourites"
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
        style={{ marginBottom: theme.spacing.xs }}
      >
        <Pressable
          onPress={() => setSelectedCollectionId('favorites')}
          accessibilityRole="button"
          accessibilityLabel="All favourites"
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
            All Favourites ({favoriteIds.length})
          </AppText>
        </Pressable>

        {collections.map(col => {
          const active = selectedCollectionId === col.id;
          return (
            <Pressable
              key={col.id}
              onPress={() => setSelectedCollectionId(col.id)}
              onLongPress={() => setMenuCollection(col)}
              delayLongPress={350}
              accessibilityRole="button"
              accessibilityLabel={`Collection ${col.name}`}
              accessibilityHint="Long-press to rename or delete this collection"
              accessibilityState={{ selected: active }}
              accessibilityActions={[
                { name: 'rename', label: 'Rename collection' },
                { name: 'delete', label: 'Delete collection' },
              ]}
              onAccessibilityAction={event => {
                if (event.nativeEvent.actionName === 'rename') {
                  setSelectedCollectionId(col.id);
                  startRename(col);
                } else if (event.nativeEvent.actionName === 'delete') {
                  confirmDeleteCollection(col);
                }
              }}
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

      {collections.length > 0 && (
        <AppText
          variant="caption"
          color="textMuted"
          style={{ marginBottom: theme.spacing.md }}
        >
          Long-press a collection to rename or delete it.
        </AppText>
      )}

      {activeCollection && renamingId === activeCollection.id && (
        <GlassCard
          variant="glass"
          padding="sm"
          style={{ marginBottom: theme.spacing.md }}
        >
          <View style={styles.inlineRow}>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={commitRename}
              accessibilityLabel="Collection name"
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
      <MasonryWallpaperGrid
        ref={listRef}
        items={isReady ? displayedWallpapers : []}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={isReady ? renderEmpty() : (<GlassCard variant="glass" padding="xl"><AppText variant="caption" align="center">Loading saved wallpapers...</AppText></GlassCard>)}
        contentContainerStyle={{
          paddingBottom: insets.bottom + 104,
        }}
        isFavorite={isFavorite}
        onToggleFavorite={item => isReady && toggleFavorite(item)}
        onPress={openDetails}
        onLongPress={openWallpaperActions}
      />
      <Modal
        visible={Boolean(menuCollection)}
        transparent
        animationType={reducedMotion ? 'none' : 'fade'}
        onRequestClose={() => setMenuCollection(null)}
      >
        <Pressable
          style={[styles.menuBackdrop, { backgroundColor: theme.colors.overlay }]}
          onPress={() => setMenuCollection(null)}
          accessibilityLabel="Close collection menu"
        >
          <GlassCard
            variant="surface"
            padding="lg"
            radius="xl"
            elevated
            style={styles.menuSheet}
          >
            <AppText variant="subheading" numberOfLines={1}>
              {menuCollection?.name}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Rename collection"
              style={styles.menuItem}
              onPress={() => {
                if (menuCollection) {
                  setSelectedCollectionId(menuCollection.id);
                  startRename(menuCollection);
                }
                setMenuCollection(null);
              }}
            >
              <Pencil size={17} color={theme.colors.text} />
              <AppText variant="bodyMedium" style={{ marginLeft: 10 }}>
                Rename
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete collection"
              style={styles.menuItem}
              onPress={() => menuCollection && confirmDeleteCollection(menuCollection)}
            >
              <Trash2 size={17} color={theme.colors.danger} />
              <AppText variant="bodyMedium" color="danger" style={{ marginLeft: 10 }}>
                Delete
              </AppText>
            </Pressable>
            <AppButton
              title="Cancel"
              variant="ghost"
              onPress={() => setMenuCollection(null)}
              style={{ marginTop: theme.spacing.sm }}
            />
          </GlassCard>
        </Pressable>
      </Modal>
      <WallpaperActionSheet {...actionSheetProps} />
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
    minHeight: 48,
    borderWidth: 1,
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
  },
  inlineInput: {
    flex: 1,
    paddingVertical: 4,
    paddingHorizontal: 8,
    includeFontPadding: false,
  },
  menuBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
  },
  menuSheet: {
    width: '100%',
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: 4,
  },
  center: {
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
});
