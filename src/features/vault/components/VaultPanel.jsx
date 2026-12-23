import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { View, Alert, StyleSheet, AccessibilityInfo } from 'react-native';
import { CloudDownload, HardDrive, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { GlassCard, AppText, AppButton, Divider } from '../../../components';
import {
  loadVaultManifest,
  loadVaultCleanup,
  VAULT_CLEAR_PENDING_PATH,
  syncVault,
  clearVault,
} from '../../../services/vaultService';
import { formatBytes, vaultStats } from '../../../utils/vault';
import { AutomationSyncContext } from '../../automation/AutomationSyncContext';

// Offline favourites vault (Phase C): downloads favourite originals
// into app-private storage so rotation works with no network. After a
// sync/clear the provider (single owner of the native automation
// payload, WS71) is notified via syncNow so snapshot URLs switch
// between vault file:// paths and remote URLs — this panel never
// writes the automation payload itself, so it cannot overwrite the
// provider's category candidates with a payload that omits them.
export function VaultPanel({ onStatusChange } = {}) {
  const { theme } = useTheme();
  const {
    favoriteIds,
    getSavedWallpaperById,
    isReady,
  } = useFavorites();
  const automationSync = useContext(AutomationSyncContext);
  const [manifest, setManifest] = useState({});
  // Load state is explicit: an unreadable vault (transient
  // storage failure) is 'unavailable' with a retry, never an
  // empty vault — showing "0 of N available offline" would claim
  // downloads are gone when they were simply not read.
  const [loadStatus, setLoadStatus] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  // Single announcement path for vault finish/failure: exactly
  // one AccessibilityInfo announcement per completion. (Two
  // polite live regions — this panel's plus a hidden opacity-0
  // one in Settings — could double-announce while expanded and
  // stay silent while collapsed, since the hidden region's text
  // never changed in the accessibility tree reliably.)
  const announceResult = useCallback(text => {
    setMessage(text);
    AccessibilityInfo.announceForAccessibility(text);
  }, []);
  // WS47: unresolved clear leftovers (incl. companion files with
  // no manifest entry), journaled by the service so the retry
  // button survives manifest-empty and app restarts.
  const [cleanupPending, setCleanupPending] = useState([]);
  // WS68: report busy/progress/result upward so the collapsed
  // Settings section summary keeps showing download feedback
  // while this panel is hidden (it stays mounted, see Settings).
  useEffect(() => {
    onStatusChange?.({ busy, progress, message });
  }, [busy, progress, message, onStatusChange]);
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
      const loaded = await loadVaultManifest();
      // WS53: a cleanup-journal load failure is NOT an empty
      // journal. Collapsing it to [] hid the Retry vault cleanup
      // button for leftovers that may still exist; propagate it
      // to the unavailable state below (visible, retryable load)
      // exactly like a manifest load failure.
      const pending =
        typeof loadVaultCleanup === 'function'
          ? await loadVaultCleanup()
          : [];
      if (!mountedRef.current) return;
      setManifest(loaded);
      setCleanupPending(Array.isArray(pending) ? pending : []);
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

  // Notify the provider only; it rebuilds and pushes the payload
  // with its full context (favourites, collections, vault manifest
  // and live-category candidates). Standalone (no provider) there
  // is deliberately no fallback write.
  const notifyAutomationSync = useCallback(
    async nextManifest => {
      try {
        await automationSync?.syncNow?.(nextManifest);
      } catch {
        // Provider debounced sync still runs on the manifest
        // subscription change.
      }
    },
    [automationSync],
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
      setLoadStatus('ready');
      setLoadError('');
      await notifyAutomationSync(result.manifest);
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
      announceResult(`${parts.join(' · ')}.`);
    } catch (error) {
      if (error?.code === 'VAULT_STORAGE_UNAVAILABLE') {
        setLoadStatus('unavailable');
        setLoadError(error.message);
      }
      announceResult(error?.message || 'Vault sync failed.');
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
              setCleanupPending([]);
              setLoadStatus('ready');
              setLoadError('');
              await notifyAutomationSync(cleared);
              announceResult('Vault cleared. Rotation will use remote URLs again.');
            } catch (error) {
              if (error?.code === 'VAULT_STORAGE_UNAVAILABLE') {
                setLoadStatus('unavailable');
                setLoadError(error.message);
              }
              if (error?.code === 'VAULT_CLEAR_PARTIAL') {
                setCleanupPending(
                  error.cleanupPending || error.failures || [],
                );
              }
              if (error?.code === 'VAULT_CLEAR_PARTIAL' && error.manifest) {
                // Partial clear: remaining entries stay in the
                // manifest (stats + Clear button stay accurate) and
                // Clear retries just the rest.
                setManifest(error.manifest);
                await notifyAutomationSync(error.manifest);
              }
              announceResult(error?.message || 'Could not clear the vault.');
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
              : stats.count > 0
              ? `${formatBytes(stats.totalBytes)} in app-private storage. Rotation prefers these copies, so it works in airplane mode.`
              : 'Download favourite originals to this device so rotation works with no network.'}
          </AppText>
        </View>
      </View>

      <Divider spacing="md" />

      {loadStatus === 'ready' && cleanupPending.length > 0 && (
        <AppText
          variant="caption"
          color="textSecondary"
          style={{ marginBottom: theme.spacing.sm }}>
          {cleanupPending.some(
            pending => pending.path === VAULT_CLEAR_PENDING_PATH,
          )
            ? 'A vault cleanup did not finish earlier. Retry cleanup to complete it.'
            : `${cleanupPending.length} leftover vault file${cleanupPending.length === 1 ? '' : 's'} could not be deleted earlier. Retry cleanup to remove ${cleanupPending.length === 1 ? 'it' : 'them'}.`}
        </AppText>
      )}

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
      {loadStatus === 'ready' &&
        (stats.count > 0 || cleanupPending.length > 0) && (
        <AppButton
          title={
            stats.count > 0 ? 'Clear vault' : 'Retry vault cleanup'
          }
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
