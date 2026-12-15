import { NativeModules, Platform } from 'react-native';
import {
  isPlainStoredObject,
  readStoredJSON,
  storage as defaultStorage,
  writeStoredJSON,
} from './storage';
import { wallpaperImageUrl } from '../utils/automation';
import { normalizeVaultManifest, planVaultSync } from '../utils/vault';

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
      sourceUrlFor: wallpaperImageUrl,
    });

    const next = { ...manifest };
    const failed = [];
    let downloaded = 0;
    const total = plan.toDownload.length;
    for (let i = 0; i < plan.toDownload.length; i += 1) {
      const item = plan.toDownload[i];
      const sourceUrl = wallpaperImageUrl(item);
      try {
        // Sequential on purpose: originals can be several MB each and
        // parallel downloads would hammer metered connections.
        const result = await nativeModule.downloadToVault(item.id, sourceUrl);
        next[item.id] = {
          id: item.id,
          path: result.path,
          fileUri: result.fileUri,
          bytes: Number(result.bytes) || 0,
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
    for (const entry of plan.toPrune) {
      try {
        if (typeof nativeModule.deleteVaultEntry === 'function') {
            await nativeModule.deleteVaultEntry(entry.path);
        }
        pruned += 1;
      } catch {
        // File already gone counts as pruned; manifest entry drops either way.
        pruned += 1;
      }
      delete next[entry.id];
    }

    const saved = await saveManifest(next);
    return {
      manifest: saved,
      downloaded,
      alreadyOffline: plan.alreadyOffline.length,
      pruned,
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
