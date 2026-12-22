import { NativeModules, Platform } from 'react-native';
import {
  isPlainStoredObject,
  readStoredJSON,
  storage as defaultStorage,
  writeStoredJSON,
} from './storage';
import {
  isVerifiedVaultDownload,
  normalizeVaultManifest,
  planVaultSync,
  vaultOriginalUrl,
} from '../utils/vault';

export const VAULT_MANIFEST_KEY = '@wallsync/vault_manifest_v1';

// Tiny pub/sub so AutomationPanel's payload context picks up manifest
// changes made from the vault panel without a remount.
const listeners = new Set();
export function subscribeVaultManifest(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function notifyVaultManifest(manifest) {
  listeners.forEach(listener => {
    try {
      listener(manifest);
    } catch {
      // Listener errors must not break vault sync.
    }
  });
}

// Factory for unit tests; default instance binds the storage module + native.
export function createVaultService({
  storage,
  nativeModule,
  platformOS = 'android',
  now = () => new Date().toISOString(),
} = {}) {
  const nativeReady = () =>
    platformOS === 'android' &&
    nativeModule &&
    typeof nativeModule.downloadToVault === 'function';

  async function loadManifest() {
    // Versioned envelope with legacy raw-JSON fallback; a corrupt
    // payload is quarantined before an empty manifest can be
    // saved back over it (see storage.js).
    const stored = await readStoredJSON(
      storage,
      VAULT_MANIFEST_KEY,
      {},
      isPlainStoredObject,
    );
    return normalizeVaultManifest(stored);
  }

  async function saveManifest(manifest) {
    const normalized = normalizeVaultManifest(manifest);
    await writeStoredJSON(
      storage,
      VAULT_MANIFEST_KEY,
      normalized,
      isPlainStoredObject,
    );
    notifyVaultManifest(normalized);
    return normalized;
  }

  // Download every favourite not already in the vault, prune files for
  // items no longer favourited. Per-item failures are collected, never
  // abort the batch. onProgress({done,total}) after each attempt.
  async function syncVault(favoriteWallpapers = [], { onProgress } = {}) {
    if (!nativeReady()) {
      throw new Error(
        'Native WallSyncWallpaper module is not linked. Rebuild the Android app.',
      );
    }
    const manifest = await loadManifest();
    let nativeFiles = null;
    if (typeof nativeModule.listVault === 'function') {
      try {
        nativeFiles = await nativeModule.listVault();
      } catch {
        nativeFiles = null; // fall back to trusting the manifest
      }
    }
    const plan = planVaultSync({
      favoriteWallpapers,
      manifest,
      nativeFiles,
      sourceUrlFor: vaultOriginalUrl,
    });

    const next = { ...manifest };
    if (nativeFiles) {
      const byPath = new Map(nativeFiles.map(f => [f?.path, f]));
      for (const [id, entry] of Object.entries(next)) {
        const file = byPath.get(entry.path);
        // Dimensions are a pair: only a listing with BOTH axes
        // positive may replace the recorded pair. A zero axis
        // means the stored file no longer decodes — keep the old
        // pair here; planVaultSync already queued a re-download
        // (or prune) for that entry.
        if (file && Number(file.width) > 0 && Number(file.height) > 0) {
          next[id] = {
            ...entry,
            width: Number(file.width),
            height: Number(file.height),
          };
        }
      }
    }
    // Confirmed-missing files leave the active manifest before any
    // replacement download: if the download then fails, automation
    // falls back to the remote URL instead of a nonexistent file.
    for (const id of plan.missingIds || []) delete next[id];
    const failed = [];
    let downloaded = 0;
    const total = plan.toDownload.length;
    for (let i = 0; i < plan.toDownload.length; i += 1) {
      const item = plan.toDownload[i];
      const sourceUrl = vaultOriginalUrl(item);
      try {
        // Sequential on purpose: originals can be several MB each and
        // parallel downloads would hammer metered connections.
        if (!sourceUrl) {
          throw new Error('No original-resolution URL for this wallpaper');
        }
        const result = await nativeModule.downloadToVault(item.id, sourceUrl);
        // Replacement is all-or-nothing at the manifest level too:
        // an unverified result (zero/invalid dimension, no bytes,
        // bad path/URI) is a failed download and must not replace
        // a previous good entry. Native validates before renaming
        // over the old file, so the old copy is still on disk.
        if (!isVerifiedVaultDownload(result)) {
          throw new Error(
            'Downloaded vault file could not be verified (invalid dimensions)',
          );
        }
        next[item.id] = {
          id: item.id,
          path: result.path,
          fileUri: result.fileUri,
          bytes: Number(result.bytes),
          width: Number(result.width),
          height: Number(result.height),
          downloadedAt: now(),
          sourceUrl,
        };
        downloaded += 1;
      } catch (error) {
        failed.push({ id: item.id, message: error?.message || 'Download failed' });
      }
      if (onProgress) onProgress({ done: i + 1, total });
    }

    let pruned = 0;
    let pruneFailed = 0;
    const pruneFailures = [];
    const presentPathSet =
      nativeFiles == null
        ? null
        : new Set(nativeFiles.map(f => f?.path).filter(Boolean));
    for (const entry of plan.toPrune) {
      const alreadyMissing =
        presentPathSet != null && !presentPathSet.has(entry.path);
      try {
        if (alreadyMissing) {
          pruned += 1;
          delete next[entry.id];
          continue;
        }
        if (typeof nativeModule.deleteVaultEntry !== 'function') {
          throw new Error('deleteVaultEntry unavailable');
        }
        const deleted = await nativeModule.deleteVaultEntry(entry.path);
        if (deleted === false) throw new Error('Native delete returned false');
        pruned += 1;
        delete next[entry.id];
      } catch (error) {
        // Failed deletions keep their manifest entry for later
        // reconciliation and are never counted as pruned.
        pruneFailed += 1;
        pruneFailures.push({
          id: entry.id,
          message: error?.message || 'Delete failed',
        });
      }
    }

    const saved = await saveManifest(next);
    return {
      manifest: saved,
      downloaded,
      alreadyOffline: plan.alreadyOffline.length,
      pruned,
      pruneFailed,
      pruneFailures,
      failed,
    };
  }

  async function clearVault() {
    if (nativeReady() && typeof nativeModule.clearVault === 'function') {
      await nativeModule.clearVault();
    }
    return saveManifest({});
  }

  return { loadManifest, saveManifest, syncVault, clearVault };
}

const defaultService = createVaultService({
  storage: defaultStorage,
  nativeModule: NativeModules.WallSyncWallpaper,
  platformOS: Platform.OS,
});

export const loadVaultManifest = defaultService.loadManifest;
export const syncVault = defaultService.syncVault;
export const clearVault = defaultService.clearVault;
