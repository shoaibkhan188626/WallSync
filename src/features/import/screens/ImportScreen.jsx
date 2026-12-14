import React, { useMemo, useState } from 'react';
import { View, Image, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Heart, FolderPlus, Smartphone, Lock, Layers, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  ScreenContainer,
  ScreenHeader,
  GlassCard,
  AppText,
  AppButton,
  Divider,
} from '../../../components';
import {
  applyWallpaperFromUri,
  WALLPAPER_TARGETS,
} from '../../../services/wallpaperService';
import { recordApply } from '../../../services/historyService';
import { discardImport } from '../../../services/shareService';
import { buildImportedWallpaper } from '../../../utils/share';
import { formatBytes } from '../../../utils/vault';
import { CollectionPickerModal } from '../../collections/components/CollectionPickerModal';

// Share-in landing screen (Phase C). The image is already copied into
// app-private imports by native code; here the user applies it, saves
// it to favourites/collections (snapshot model, labelled Imported —
// no invented provider or licence), or discards it.
export function ImportScreen({ route, navigation }) {
  const imported = route.params?.imported || {};
  const { theme } = useTheme();
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const insets = useSafeAreaInsets();
  const [applying, setApplying] = useState(null);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [message, setMessage] = useState('');

  // Stable id for this import session so favourite state is coherent.
  const wallpaper = useMemo(
    () => buildImportedWallpaper(imported, imported.importedAt || Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [imported.fileUri],
  );
  const saved = wallpaper ? isFavorite(wallpaper.id) : false;

  if (!wallpaper) {
    return (
      <ScreenContainer scrollable>
        <ScreenHeader subtitle="Shared image" title="Import" />
        <GlassCard variant="surface" padding="lg" radius="xl">
          <AppText variant="bodyMedium">
            That shared image could not be opened.
          </AppText>
          <AppButton
            title="Go back"
            variant="glass"
            onPress={() => navigation.goBack()}
            style={{ marginTop: theme.spacing.md }}
          />
        </GlassCard>
      </ScreenContainer>
    );
  }

  const handleApply = async (target, label) => {
    setApplying(target);
    setMessage('');
    try {
      await applyWallpaperFromUri(imported.fileUri, target);
      recordApply({ wallpaper, target, origin: 'manual' }).catch(() => {});
      setMessage(`Applied to ${label}.`);
    } catch (error) {
      setMessage(error?.message || 'Failed to apply wallpaper.');
    } finally {
      setApplying(null);
    }
  };

  const handleDiscard = async () => {
    if (!saved) {
      await discardImport(imported.path);
    }
    navigation.goBack();
  };

  const dimensions =
    imported.width > 0 && imported.height > 0
      ? `${imported.width} × ${imported.height} · `
      : '';

  return (
    <ScreenContainer scrollable>
      <ScreenHeader subtitle="Shared image" title="Import wallpaper" />
      <View
        style={[
          styles.previewWrap,
          { borderRadius: theme.radius.xl, borderColor: theme.colors.glassBorder },
        ]}
      >
        <Image
          source={{ uri: imported.fileUri }}
          resizeMode="cover"
          style={styles.preview}
          accessibilityLabel="Imported wallpaper preview"
        />
      </View>
      <AppText variant="caption" color="textSecondary" style={{ marginTop: theme.spacing.sm }}>
        {dimensions}
        {formatBytes(imported.bytes)} · Imported — original source and licence
        unknown, so WallSync credits it to you and never redistributes it.
      </AppText>

      <Divider spacing="lg" />

      <View style={styles.actionRow}>
        <AppButton
          title="Home"
          variant="glass"
          loading={applying === WALLPAPER_TARGETS.HOME}
          leftIcon={<Smartphone size={16} color={theme.colors.text} />}
          onPress={() => handleApply(WALLPAPER_TARGETS.HOME, 'Home Screen')}
          style={styles.action}
        />
        <AppButton
          title="Lock"
          variant="glass"
          loading={applying === WALLPAPER_TARGETS.LOCK}
          leftIcon={<Lock size={16} color={theme.colors.text} />}
          onPress={() => handleApply(WALLPAPER_TARGETS.LOCK, 'Lock Screen')}
          style={styles.action}
        />
        <AppButton
          title="Both"
          variant="primary"
          loading={applying === WALLPAPER_TARGETS.BOTH}
          leftIcon={<Layers size={16} color={theme.colors.background} />}
          onPress={() => handleApply(WALLPAPER_TARGETS.BOTH, 'Home & Lock Screens')}
          style={styles.action}
        />
      </View>

      <AppButton
        title={saved ? 'Saved to favourites' : 'Save to favourites'}
        variant="glass"
        disabled={!isReady || saved}
        leftIcon={
          <Heart
            size={16}
            color={saved ? theme.colors.danger : theme.colors.text}
            fill={saved ? theme.colors.danger : 'transparent'}
          />
        }
        onPress={() => toggleFavorite(wallpaper)}
        style={{ marginTop: theme.spacing.sm }}
      />
      <AppButton
        title="Add to collection"
        variant="glass"
        leftIcon={<FolderPlus size={16} color={theme.colors.text} />}
        onPress={() => setPickerVisible(true)}
        style={{ marginTop: theme.spacing.sm }}
      />
      <AppButton
        title={saved ? 'Done' : 'Discard import'}
        variant="ghost"
        leftIcon={
          saved ? undefined : <Trash2 size={16} color={theme.colors.danger} />
        }
        onPress={handleDiscard}
        style={{ marginTop: theme.spacing.sm, marginBottom: insets.bottom + 24 }}
      />
      {Boolean(message) && (
        <AppText variant="caption" color="textSecondary">
          {message}
        </AppText>
      )}

      <CollectionPickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        wallpaper={wallpaper}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  previewWrap: {
    overflow: 'hidden',
    borderWidth: 1,
    aspectRatio: 0.62,
    maxHeight: 520,
    alignSelf: 'center',
    width: '100%',
  },
  preview: { width: '100%', height: '100%' },
  actionRow: { flexDirection: 'row', gap: 8 },
  action: { flex: 1 },
});
