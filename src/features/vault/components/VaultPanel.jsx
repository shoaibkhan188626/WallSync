import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Alert, StyleSheet } from 'react-native';
import { CloudDownload, HardDrive, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { GlassCard, AppText, AppButton, Divider } from '../../../components';
import {
  loadVaultManifest,
  syncVault,
  clearVault,
} from '../../../services/vaultService';
import { formatBytes, vaultStats } from '../../../utils/vault';
import {
  loadAutomation,
  syncAutomation,
} from '../../../services/automationService';

// Offline favourites vault (Phase C): downloads favourite originals
// into app-private storage so rotation works with no network. After a
// sync/clear the automation payload is re-pushed so snapshot URLs
// switch between vault file:// paths and remote URLs immediately.
export function VaultPanel() {
  const { theme } = useTheme();
  const {
    favoriteIds,
    collections,
    savedWallpapersMap,
    getSavedWallpaperById,
    isReady,
  } = useFavorites();
  const [manifest, setManifest] = useState({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');

  const favoriteWallpapers = useMemo(
    () => favoriteIds.map(id => getSavedWallpaperById(id)).filter(Boolean),
    [favoriteIds, getSavedWallpaperById],
  );
  const stats = vaultStats(manifest, favoriteIds);

  useEffect(() => {
    let cancelled = false;
    loadVaultManifest()
      .then(loaded => {
        if (!cancelled) setManifest(loaded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const resyncAutomation = useCallback(
    async nextManifest => {
      try {
        const config = await loadAutomation();
        if (!config.enabled) return;
        await syncAutomation(config, {
          favoriteWallpapers,
          collections,
          savedWallpapersMap,
          vaultManifest: nextManifest,
        });
      } catch {
        // AutomationPanel re-syncs on its next context change anyway.
      }
    },
    [favoriteWallpapers, collections, savedWallpapersMap],
  );

  const handleSync = async () => {
    setBusy(true);
    setMessage('');
    setProgress({ done: 0, total: favoriteWallpapers.length });
    try {
      const result = await syncVault(favoriteWallpapers, {
        onProgress: setProgress,
      });
      setManifest(result.manifest);
      await resyncAutomation(result.manifest);
      // Complete failure is not progress: a sync where every
      // download failed (or prunes failed) must not read as
      // "Already up to date".
      const parts = [
        result.downloaded > 0
          ? `Downloaded ${result.downloaded}`
          : result.failed.length > 0
            ? 'Nothing downloaded'
            : 'Already up to date',
      ];
      if (result.pruned > 0) parts.push(`removed ${result.pruned} stale`);
      if (result.failed.length > 0) {
        parts.push(`${result.failed.length} failed — check connection and retry`);
      }
      if (result.pruneFailed > 0) {
        parts.push(
          `${result.pruneFailed} stale could not be removed — tap update to retry`,
        );
      }
      setMessage(`${parts.join(' · ')}.`);
    } catch (error) {
      setMessage(error?.message || 'Vault sync failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleClear = () => {
    Alert.alert(
      'Clear offline vault?',
      'Downloaded copies are deleted from this device. Favourites themselves stay saved and can be downloaded again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear vault',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              const cleared = await clearVault();
              setManifest(cleared);
              await resyncAutomation(cleared);
              setMessage('Vault cleared. Rotation will use remote URLs again.');
            } catch (error) {
              if (error?.code === 'VAULT_CLEAR_PARTIAL' && error.manifest) {
                // Partial clear: remaining entries stay in the
                // manifest (stats + Clear button stay accurate) and
                // Clear retries just the rest.
                setManifest(error.manifest);
                await resyncAutomation(error.manifest);
              }
              setMessage(error?.message || 'Could not clear the vault.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  return (
    <GlassCard variant="surface" padding="lg" radius="xl">
      <View style={styles.row}>
        <HardDrive size={18} color={theme.colors.primary} />
        <View style={[styles.flex, { marginLeft: theme.spacing.sm }]}>
          <AppText variant="bodyMedium" weight="semibold">
            {stats.offlineFavorites} of {stats.totalFavorites} favourites
            available offline
          </AppText>
          <AppText variant="caption" color="textSecondary" style={styles.subtitle}>
            {stats.count > 0
              ? `${formatBytes(stats.totalBytes)} in app-private storage. Rotation prefers these copies, so it works in airplane mode.`
              : 'Download favourite originals to this device so rotation works with no network.'}
          </AppText>
        </View>
      </View>

      <Divider spacing="md" />

      <AppButton
        title={
          busy && progress
            ? `Downloading ${progress.done}/${progress.total}…`
            : stats.count > 0
              ? 'Update offline vault'
              : 'Download favourites for offline'
        }
        variant="glass"
        loading={busy}
        disabled={busy || !isReady || favoriteWallpapers.length === 0}
        leftIcon={<CloudDownload size={16} color={theme.colors.text} />}
        onPress={handleSync}
        accessibilityLabel="Download favourites for offline use"
      />
      {stats.count > 0 && (
        <AppButton
          title="Clear vault"
          variant="ghost"
          disabled={busy}
          leftIcon={<Trash2 size={16} color={theme.colors.danger} />}
          onPress={handleClear}
          accessibilityLabel="Clear offline vault"
          style={{ marginTop: theme.spacing.xs }}
        />
      )}
      {favoriteWallpapers.length === 0 && (
        <AppText variant="caption" color="textSecondary" style={{ marginTop: theme.spacing.sm }}>
          Favourite some wallpapers first — the vault stores copies of those.
        </AppText>
      )}
      {Boolean(message) && (
        <AppText variant="caption" color="textSecondary" style={{ marginTop: theme.spacing.sm }}>
          {message}
        </AppText>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  subtitle: { marginTop: 2 },
});
