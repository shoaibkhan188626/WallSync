import React, { useState } from 'react';
import {
  Modal,
  View,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { X, FolderPlus, Check, Folder } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { useFavorites } from '../../../hooks/useFavorites';
import { GlassCard, AppText, AppButton, IconButton } from '../../../components';

export function CollectionPickerModal({ visible, onClose, wallpaper, wallpaperId }) {
  const wallpaperIdResolved = wallpaper?.id || wallpaperId;
  const wallpaperArg = wallpaper || wallpaperIdResolved;
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const { collections, createCollection, toggleWallpaperInCollection } =
    useFavorites();

  const [newName, setNewName] = useState('');

  const handleCreate = () => {
    const created = createCollection(newName);
    if (created && wallpaperIdResolved) {
      toggleWallpaperInCollection(created.id, wallpaperArg);
    }
    setNewName('');
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
    >
      <View
        style={[styles.backdrop, { backgroundColor: theme.colors.overlay }]}
      >
        <GlassCard
          variant="surface"
          padding="lg"
          radius="xl"
          elevated
          style={styles.sheet}
        >
          <View style={styles.header}>
            <View>
              <AppText variant="label" color="primary">
                VAULT COLLECTIONS
              </AppText>
              <AppText variant="heading" style={{ marginTop: 2 }}>
                Save to Collection
              </AppText>
            </View>
            <IconButton
              icon={<X size={18} color={theme.colors.text} />}
              size="sm"
              accessibilityLabel="Close modal"
              onPress={onClose}
            />
          </View>

          <View
            style={[
              styles.createRow,
              { marginTop: theme.spacing.md, gap: theme.spacing.xs },
            ]}
          >
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="New collection name..."
              placeholderTextColor={theme.colors.textMuted}
              returnKeyType="done"
              onSubmitEditing={handleCreate}
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.glass,
                  borderColor: theme.colors.glassBorder,
                  borderRadius: theme.radius.md,
                  paddingHorizontal: theme.spacing.sm,
                  fontSize: theme.typography.sizes.sm,
                },
              ]}
            />
            <AppButton
              title="Create"
              size="sm"
              disabled={!newName.trim()}
              leftIcon={<FolderPlus size={15} color="#090B10" />}
              onPress={handleCreate}
            />
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            style={{ maxHeight: 260, marginTop: theme.spacing.md }}
          >
            {collections.length === 0 ? (
              <AppText
                variant="caption"
                align="center"
                style={{ paddingVertical: theme.spacing.lg }}
              >
                Create your first collection above to group saved wallpapers.
              </AppText>
            ) : (
              collections.map(col => {
                const isMember =
                  wallpaperIdResolved &&
                  col.wallpaperIds.includes(wallpaperIdResolved);

                return (
                  <Pressable
                    key={col.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${isMember?'Remove from':'Add to'} collection ${col.name}`}
                    accessibilityState={{ selected: Boolean(isMember) }}
                    onPress={() =>
                      wallpaperIdResolved &&
                      toggleWallpaperInCollection(col.id, wallpaperArg)
                    }
                    style={[
                      styles.collectionRow,
                      {
                        backgroundColor: isMember
                          ? theme.colors.glass
                          : 'transparent',
                        borderColor: isMember
                          ? theme.colors.primaryMuted
                          : theme.colors.glassBorder,
                        borderRadius: theme.radius.md,
                        padding: theme.spacing.sm,
                        marginBottom: theme.spacing.xs,
                      },
                    ]}
                  >
                    <Folder
                      size={18}
                      color={
                        isMember
                          ? theme.colors.primary
                          : theme.colors.textSecondary
                      }
                    />
                    <View style={{ flex: 1, marginLeft: theme.spacing.sm }}>
                      <AppText variant="bodyMedium" weight="semibold">
                        {col.name}
                      </AppText>
                      <AppText variant="caption">
                        {col.wallpaperIds.length}{' '}
                        {col.wallpaperIds.length === 1
                          ? 'wallpaper'
                          : 'wallpapers'}
                      </AppText>
                    </View>
                    {isMember && (
                      <Check size={18} color={theme.colors.primary} />
                    )}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </GlassCard>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  sheet: {
    width: '100%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    height: 48,
    borderWidth: 1,
    includeFontPadding: false,
  },
  collectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
});
