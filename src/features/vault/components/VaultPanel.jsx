import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { View, Alert, StyleSheet } from 'react-native';
import { CloudDownload, HardDrive, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { GlassCard, AppText, AppButton, Divider } from '../../../components';
import {
  loadVaultState,
  syncVault,
  clearVault,
  retryVaultCleanup,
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
  // Unresolved cleanup (WS47) is tracked separately from the
  // manifest: a companion-only (.backup) deletion failure leaves
  // the manifest empty, so the retry button must key off this,
  // not stats.count — otherwise it vanishes exactly when the
  // partial-clear message says to tap it. Loaded from the
  // persisted journal (+ orphan detection) on mount, so it also
  // survives an app restart.
  const [cleanupFailures, setCleanupFailures] = useState([]);
  // Load state is explicit: an unreadable vault (transient
  // storage failure) is 'unavailable' with a retry, never an
  // empty vault — showing "0 of N available offline" would claim
  // downloads are gone when they were simply not read.
  const [loadStatus, setLoadStatus] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const favoriteWallpapers = useMemo(
    () => favoriteIds.map(id => getSavedWallpaperById(id)).filter(Boolean),
    [favoriteIds, getSavedWallpaperById],
  );
  const stats = vaultStats(manifest, favoriteIds);

  const loadVault = useCallback(async () => {
    setLoadStatus('loading');
    setLoadError('');
    try {
      const loaded = await loadVaultState();
      if (!mountedRef.current) return;
      setManifest(loaded.manifest);
      setCleanupFailures(loaded.cleanup || []);
      setLoadStatus('ready');
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadStatus('unavailable');
      setLoadError(
        error?.message ||
          'WallSync could not read the offline vault on this device.',
      );
    }
  }, []);

  useEffect(() => {
    loadVault();
  }, [loadVault]);

  const vaultUnavailable = loadStatus === 'unavailable';
  const vaultLoading = loadStatus === 'loading';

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
      if (Array.isArray(result.cleanup)) {
        setCleanupFailures(result.cleanup);
      }
      setLoadStatus('ready');
      setLoadError('');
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
      if (error?.code === 'VAULT_STORAGE_UNAVAILABLE') {
        setLoadStatus('unavailable');
        setLoadError(error.message);
      }
      setMessage(error?.message || 'Vault sync failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  // Shared partial-failure handling: remaining entries stay in
  // the manifest and unresolved deletions stay in the cleanup
  // journal state, so the retry button below stays rendered
  // even when the manifest is empty (companion-only failure).
  const applyPartialError = async error => {
    if (error?.code === 'VAULT_STORAGE_UNAVAILABLE') {
      setLoadStatus('unavailable');
      setLoadError(error.message);
    }
    if (error?.code === 'VAULT_CLEAR_PARTIAL') {
      if (error.manifest) {
        setManifest(error.manifest);
        await resyncAutomation(error.manifest);
      }
      const cleanup = error.cleanup || error.failures;
      if (Array.isArray(cleanup)) {
        setCleanupFailures(cleanup);
      }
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
              setCleanupFailures([]);
              setLoadStatus('ready');
              setLoadError('');
              await resyncAutomation(cleared);
              setMessage('Vault cleared. Rotation will use remote URLs again.');
            } catch (error) {
              await applyPartialError(error);
              setMessage(error?.message || 'Could not clear the vault.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  // Targeted retry: deletes only the tracked leftover files,
  // not any copies downloaded since the partial clear.
  const handleRetryCleanup = () => {
    Alert.alert(
      'Retry vault cleanup?',
      'Leftover vault files that could not be deleted earlier are removed from this device. Favourites themselves stay saved.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Retry cleanup',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              const result = await retryVaultCleanup();
              setManifest(result.manifest);
              setCleanupFailures(result.cleanup || []);
              setLoadStatus('ready');
              setLoadError('');
              await resyncAutomation(result.manifest);
              setMessage('Vault cleanup complete. Leftover files removed.');
            } catch (error) {
              await applyPartialError(error);
              setMessage(error?.message || 'Could not finish vault cleanup.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  const hasCleanupPending = cleanupFailures.length > 0;

  return (
    <GlassCard variant="surface" padding="lg" radius="xl">
      <View style={styles.row}>
        <HardDrive size={18} color={theme.colors.primary} />
        <View style={[styles.flex, { marginLeft: theme.spacing.sm }]}>
          <AppText variant="bodyMedium" weight="semibold">
            {vaultUnavailable
              ? 'Offline vault unavailable'
              : vaultLoading
              ? 'Checking offline vault…'
              : `${stats.offlineFavorites} of ${stats.totalFavorites} favourites available offline`}
          </AppText>
          <AppText variant="caption" color="textSecondary" style={styles.subtitle}>
            {vaultUnavailable
              ? `${loadError} Your favourites and any downloaded copies are unchanged — retry to check again.`
              : vaultLoading
              ? 'Reading downloaded favourites on this device.'
              : hasCleanupPending
              ? `${cleanupFailures.length} leftover vault ${
                  cleanupFailures.length === 1 ? 'file' : 'files'
                } could not be deleted. Retry cleanup to remove ${
                  cleanupFailures.length === 1 ? 'it' : 'them'
                }.${
                  stats.count > 0
                    ? ` ${formatBytes(stats.totalBytes)} in app-private storage.`
                    : ''
                }`
              : stats.count > 0
              ? `${formatBytes(stats.totalBytes)} in app-private storage. Rotation prefers these copies, so it works in airplane mode.`
              : 'Download favourite originals to this device so rotation works with no network.'}
          </AppText>
        </View>
      </View>

      <Divider spacing="md" />

      {vaultUnavailable && (
        <AppButton
          title="Retry loading offline vault"
          variant="glass"
          disabled={busy}
          onPress={loadVault}
          accessibilityLabel="Retry loading offline vault"
          style={{ marginBottom: theme.spacing.sm }}
        />
      )}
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
        disabled={
          busy ||
          vaultUnavailable ||
          vaultLoading ||
          !isReady ||
          favoriteWallpapers.length === 0
        }
        leftIcon={<CloudDownload size={16} color={theme.colors.text} />}
        onPress={handleSync}
        accessibilityLabel="Download favourites for offline use"
      />
      {loadStatus === 'ready' && hasCleanupPending && (
        <AppButton
          title="Retry vault cleanup"
          variant="ghost"
          disabled={busy}
          leftIcon={<Trash2 size={16} color={theme.colors.danger} />}
          onPress={handleRetryCleanup}
          accessibilityLabel="Retry vault cleanup"
          style={{ marginTop: theme.spacing.xs }}
        />
      )}
      {loadStatus === 'ready' && stats.count > 0 && (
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
