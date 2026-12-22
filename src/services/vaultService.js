import { NativeModules, Platform } from 'react-native';
import {
  isPlainStoredObject,
  readStoredJSONResult,
  storage as defaultStorage,
  writeStoredJSON,
} from './storage';
import {
  applyVaultTombstones,
  isVaultEntryTombstoned,
  isVerifiedVaultDownload,
  normalizeVaultManifest,
  normalizeVaultTombstones,
  planVaultSync,
  vaultOriginalUrl,
} from '../utils/vault';

export const VAULT_MANIFEST_KEY = '@wallsync/vault_manifest_v1';
// Last-known-good copy, written before every primary overwrite so
// a corrupt/missing primary can be restored instead of silently
// emptying the vault (quarantine alone only preserved the corrupt
// bytes, it never recovered the manifest).
export const VAULT_MANIFEST_BACKUP_KEY = `${VAULT_MANIFEST_KEY}.backup`;
// Deletion journal (WS24): tombstones for pruned/cleared entries,
// persisted BEFORE the native file is deleted and kept afterwards
// (with its own .backup mirror), so a stale manifest/backup
// restored after corruption or a transient storage failure can
// never resurrect a deleted entry. See utils/vault.js.
export const VAULT_TOMBSTONES_KEY = `${VAULT_MANIFEST_KEY}.tombstones`;
export const VAULT_TOMBSTONES_BACKUP_KEY = `${VAULT_TOMBSTONES_KEY}.backup`;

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

  function transientStorageError() {
    const error = new Error(
      'Vault storage is temporarily unavailable — nothing was changed. Please retry.',
    );
    error.code = 'VAULT_STORAGE_UNAVAILABLE';
    return error;
  }

  /**
   * Read a primary+backup pair. Transient failure is NOT empty:
   *  - valid primary always wins over a stale backup;
   *  - primary missing/corrupt ('empty'/'recovered', quarantined)
   *    restores + heals from a valid backup;
   *  - primary unreadable ('failed') with a valid backup returns
   *    the backup as degraded WITHOUT healing over the unseen
   *    primary (it may hold newer deletions/additions);
   *  - no usable copy + any 'failed' read is a transient failure
   *    (value null), never a genuine empty vault.
   */
  async function loadPair(key, backupKey) {
    const primary = await readStoredJSONResult(
      storage,
      key,
      {},
      isPlainStoredObject,
    );
    if (primary.status === 'ready') {
      return { value: primary.value, degraded: false };
    }
    const backup = await readStoredJSONResult(
      storage,
      backupKey,
      null,
      isPlainStoredObject,
    );
    if (backup.status === 'ready') {
      if (primary.status === 'failed') {
        return { value: backup.value, degraded: true };
      }
      try {
        // Heal the primary (writeStoredJSON quarantines a corrupt
        // primary first). If healing fails the restored value is
        // still returned; the next save retries the write.
        await writeStoredJSON(storage, key, backup.value, isPlainStoredObject);
      } catch {
        // In-memory recovery stands.
      }
      return { value: backup.value, degraded: false };
    }
    if (primary.status === 'failed' || backup.status === 'failed') {
      return { value: null, degraded: true };
    }
    // Both genuinely empty, or corrupt-and-quarantined: empty.
    return { value: {}, degraded: false };
  }

  async function loadInternal() {
    const manifestPair = await loadPair(
      VAULT_MANIFEST_KEY,
      VAULT_MANIFEST_BACKUP_KEY,
    );
    const tombstonePair = await loadPair(
      VAULT_TOMBSTONES_KEY,
      VAULT_TOMBSTONES_BACKUP_KEY,
    );
    if (manifestPair.value === null || tombstonePair.value === null) {
      throw transientStorageError();
    }
    const rawManifest = normalizeVaultManifest(manifestPair.value);
    const tombstones = normalizeVaultTombstones(tombstonePair.value);
    return {
      rawManifest,
      tombstones,
      // Tombstoned entries are deleted, whatever a stale
      // manifest/backup still claims.
      manifest: applyVaultTombstones(rawManifest, tombstones),
      degraded: manifestPair.degraded || tombstonePair.degraded,
    };
  }

  async function loadManifest() {
    return (await loadInternal()).manifest;
  }

  async function loadTombstones() {
    return (await loadInternal()).tombstones;
  }

  // Mutations refuse to run on a degraded (backup-only) read:
  // overwriting an unseen primary could resurrect deletions or
  // drop additions that only exist there.
  function assertWritable(internal) {
    if (internal.degraded) throw transientStorageError();
  }

  async function writePair(key, backupKey, value) {
    // Backup first: a crash/failure between the two writes leaves
    // either the old primary or a newer backup, both valid, and
    // loadPair prefers a valid primary. Writing the backup also
    // quarantines a corrupt backup before overwriting it.
    await writeStoredJSON(storage, backupKey, value, isPlainStoredObject);
    await writeStoredJSON(storage, key, value, isPlainStoredObject);
  }

  async function saveTombstones(tombstones) {
    const normalized = normalizeVaultTombstones(tombstones);
    await writePair(
      VAULT_TOMBSTONES_KEY,
      VAULT_TOMBSTONES_BACKUP_KEY,
      normalized,
    );
    return normalized;
  }

  /**
   * Journal deletions before any native file is removed. If the
   * journal cannot be persisted (storage transiently down) this
   * throws and the caller must not delete anything — a deletion
   * that cannot be journaled is a resurrection waiting to happen.
   */
  async function journalDeletions(entries, internal) {
    const list = (entries || []).filter(entry => entry?.id);
    if (!list.length) return internal.tombstones;
    assertWritable(internal);
    const next = { ...internal.tombstones };
    for (const entry of list) {
      next[entry.id] = { deletedAt: now(), path: entry.path || null };
    }
    const saved = await saveTombstones(next);
    internal.tombstones = saved;
    return saved;
  }

  // A native delete that failed did not delete: restore the
  // journal to its pre-prune state for those ids (best effort —
  // if storage is down the tombstone stands and the raw entry is
  // retried as a prune on the next sync instead of resurrecting
  // as a usable vault copy).
  async function rollbackDeletions(ids, previousTombstones) {
    if (!ids.length) return;
    try {
      const current = normalizeVaultTombstones(
        (await loadPair(VAULT_TOMBSTONES_KEY, VAULT_TOMBSTONES_BACKUP_KEY))
          .value || {},
      );
      const next = { ...current };
      for (const id of ids) {
        if (previousTombstones[id]) {
          next[id] = previousTombstones[id];
        } else {
          delete next[id];
        }
      }
      await saveTombstones(next);
    } catch {
      // Tombstone stands; reconciliation retries the prune.
    }
  }

  async function saveManifest(manifest) {
    const internal = await loadInternal();
    assertWritable(internal);
    const normalized = normalizeVaultManifest(manifest);
    // Entries disappearing from the manifest are deletions:
    // journal them before the manifest write so a later stale
    // backup restore cannot bring them back.
    const removed = Object.values(internal.rawManifest).filter(
      entry => !normalized[entry.id],
    );
    if (removed.length) {
      await journalDeletions(removed, internal);
    }
    await writePair(VAULT_MANIFEST_KEY, VAULT_MANIFEST_BACKUP_KEY, normalized);
    // Intentional re-adds (downloaded after their tombstone)
    // clear their journal entry; stale copies stay tombstoned
    // and are filtered from the returned/notified manifest.
    const reAdded = Object.values(normalized).filter(
      entry =>
        internal.tombstones[entry.id] &&
        !isVaultEntryTombstoned(entry, internal.tombstones),
    );
    if (reAdded.length) {
      const next = { ...internal.tombstones };
      for (const entry of reAdded) delete next[entry.id];
      try {
        internal.tombstones = await saveTombstones(next);
      } catch {
        // downloadedAt > deletedAt already protects the re-add.
      }
    }
    const visible = applyVaultTombstones(normalized, internal.tombstones);
    notifyVaultManifest(visible);
    return visible;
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
    // Strict load: a transient manifest/journal failure aborts
    // the sync before anything is downloaded, pruned or saved —
    // transient failure must never read as an empty vault.
    const internal = await loadInternal();
    assertWritable(internal);
    const manifest = internal.manifest;
    let nativeFiles = null;
    if (typeof nativeModule.listVault === 'function') {
      try {
          const listed = await nativeModule.listVault();
        nativeFiles = Array.isArray(listed) ? listed : null;
      } catch {
        nativeFiles = null; // unknown, not empty: trust the manifest
      }
    }
    const plan = planVaultSync({
      favoriteWallpapers,
      manifest: internal.rawManifest,
      nativeFiles,
      sourceUrlFor: vaultOriginalUrl,
      tombstones: internal.tombstones,
    });
    // Journal every prune before downloads/deletes: if storage
    // is transiently unavailable this throws with nothing changed.
    const tombstonesBeforePrune = { ...internal.tombstones };
    await journalDeletions(plan.toPrune, internal);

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

    if (pruneFailures.length) {
      await rollbackDeletions(
        pruneFailures.map(failure => failure.id),
        tombstonesBeforePrune,
      );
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
    const internal = await loadInternal();
    assertWritable(internal);
    // Journal first: if storage is transiently down, abort with
    // the files untouched rather than deleting copies whose
    // manifest entries would resurrect on recovery.
    await journalDeletions(Object.values(internal.rawManifest), internal);
    if (nativeReady() && typeof nativeModule.clearVault === 'function') {
      await nativeModule.clearVault();
    }
    return saveManifest({});
  }

  return { loadManifest, loadTombstones, saveManifest, syncVault, clearVault };
}

const defaultService = createVaultService({
  storage: defaultStorage,
  nativeModule: NativeModules.WallSyncWallpaper,
  platformOS: Platform.OS,
});

export const loadVaultManifest = defaultService.loadManifest;
export const syncVault = defaultService.syncVault;
export const clearVault = defaultService.clearVault;
