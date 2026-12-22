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

  /**
   * Clear with partial-failure semantics (WS30). Native clearVault
   * ignores per-file delete() results, so success is verified via
   * listVault and remaining files get individual delete attempts.
   * Whatever still remains is reported as a retryable partial
   * failure (error.code VAULT_CLEAR_PARTIAL, error.manifest =
   * remaining entries, error.failures) with manifest + tombstones
   * left consistent: cleared entries stay tombstoned, remaining
   * entries have their tombstones rolled back and stay in the
   * manifest, so the panel still shows them and Clear can retry.
   * Full success resolves {} exactly as before.
   */
  async function clearVault() {
    const internal = await loadInternal();
    assertWritable(internal);
    const entries = Object.values(internal.rawManifest);
    const tombstonesBefore = { ...internal.tombstones };
    // Journal first: if storage is transiently down, abort with
    // the files untouched rather than deleting copies whose
    // manifest entries would resurrect on recovery.
    await journalDeletions(entries, internal);

    const failures = [];
    let nativeClearError = null;
    const canNativeClear =
      platformOS === 'android' &&
      nativeModule &&
      typeof nativeModule.clearVault === 'function';
    if (canNativeClear) {
      try {
        await nativeModule.clearVault();
      } catch (error) {
        nativeClearError = error;
      }
    }

    // Verify what actually remains; unknown listing = unknown, and
    // a failed/unavailable native clear with entries present is a
    // partial failure, never a claimed success.
    let remainingPaths = null;
    if (
      platformOS === 'android' &&
      nativeModule &&
      typeof nativeModule.listVault === 'function'
    ) {
      try {
        const listed = await nativeModule.listVault();
        if (Array.isArray(listed)) {
          remainingPaths = listed.map(f => f?.path).filter(Boolean);
        }
      } catch {
        remainingPaths = null;
      }
    }
    if (remainingPaths === null) {
      // No native module at all (non-native/test surface): the
      // manifest is the only layer, clear it as before. A present
      // but broken/unavailable native clear is partial, below.
      if (nativeModule && (!canNativeClear || nativeClearError)) {
        for (const entry of entries) {
          failures.push({
            id: entry.id,
            path: entry.path,
            message:
              nativeClearError?.message ||
              'Native vault clear is unavailable on this device.',
          });
        }
      }
      // Native clear succeeded but listing is unavailable: trust
      // the clear (previous behaviour), manifest empties below.
    } else if (remainingPaths.length > 0) {
      // Per-file retry for whatever native clear left behind
      // (including files with no manifest entry).
      for (const remainingPath of remainingPaths) {
        const entry = entries.find(e => e.path === remainingPath);
        try {
          if (typeof nativeModule.deleteVaultEntry !== 'function') {
            throw new Error('deleteVaultEntry unavailable');
          }
          const deleted = await nativeModule.deleteVaultEntry(remainingPath);
          if (deleted === false) {
            throw new Error('Native delete returned false');
          }
        } catch (error) {
          failures.push({
            id: entry?.id || null,
            path: remainingPath,
            message: error?.message || 'Delete failed',
          });
        }
      }
    }

    if (!failures.length) {
      return saveManifest({});
    }

    const remainingEntries = entries.filter(entry =>
      failures.some(failure => failure.path === entry.path),
    );
    // Remaining entries were not deleted: roll their tombstones
    // back so manifest/tombstones agree and they stay visible +
    // retryable. Cleared entries keep their tombstones.
    await rollbackDeletions(
      remainingEntries.map(entry => entry.id),
      tombstonesBefore,
    );
    const remainingManifest = {};
    for (const entry of remainingEntries) {
      remainingManifest[entry.id] = entry;
    }
    let saved = remainingManifest;
    try {
      saved = await saveManifest(remainingManifest);
    } catch {
      // Manifest write failed too: tombstones already distinguish
      // cleared (journaled) from remaining (rolled back), and the
      // partial error below still reports the true remainder.
    }
    const cleared = entries.length - remainingEntries.length;
    const error = new Error(
      `Vault partially cleared: ${cleared} removed, ${failures.length} could not be deleted. Tap Clear vault to retry the rest.`,
    );
    error.code = 'VAULT_CLEAR_PARTIAL';
    error.retryable = true;
    error.manifest = saved;
    error.failures = failures;
    error.cleared = cleared;
    error.remaining = failures.length;
    throw error;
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
