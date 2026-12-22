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
// Unresolved-cleanup journal (WS47): per-file deletions a clear
// could not finish, tracked SEPARATELY from the manifest. A
// companion-only failure (.backup/.quarantine, invisible to
// listVault) leaves the manifest legitimately empty — the main
// copy is gone — so keying the retry affordance off manifest
// entries made the retry button vanish while the partial-clear
// message still said to tap it, and a restart lost the failure
// entirely. This journal (with its own .backup mirror) is what
// the panel renders the retry button from, across restarts.
export const VAULT_CLEANUP_KEY = `${VAULT_MANIFEST_KEY}.cleanup`;
export const VAULT_CLEANUP_BACKUP_KEY = `${VAULT_CLEANUP_KEY}.backup`;
export const MAX_VAULT_CLEANUP_FAILURES = 1000;

/**
 * Native companion grouping parity: companions of a vault main
 * share the basename up to the first dot (`<hash>.jpg`,
 * `<hash>.jpg.backup`, `<hash>.tmp-…` are one group; see
 * WallpaperEngine.deleteManagedFile). A cleanup failure is
 * superseded when a fresh download lands in the same group.
 */
export function vaultPathGroup(path) {
  if (typeof path !== 'string' || !path) return null;
  const slash = path.lastIndexOf('/');
  const dir = slash >= 0 ? path.slice(0, slash) : '';
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const base = name.split('.')[0];
  return base ? `${dir}/${base}` : null;
}

/**
 * Normalize the persisted cleanup journal:
 * { failures: [{ id, path, message, failedAt }], updatedAt }.
 * A bare array is tolerated. Deduped by path, capped.
 */
export function normalizeVaultCleanup(raw) {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.failures)
    ? raw.failures
    : [];
  const byPath = new Map();
  for (const failure of list) {
    const path =
      typeof failure === 'string'
        ? failure
        : typeof failure?.path === 'string'
        ? failure.path
        : null;
    if (!path || byPath.has(path)) continue;
    const failedAt =
      typeof failure?.failedAt === 'string' &&
      !Number.isNaN(Date.parse(failure.failedAt))
        ? failure.failedAt
        : null;
    byPath.set(path, {
      id: typeof failure?.id === 'string' && failure.id ? failure.id : null,
      path,
      message:
        typeof failure?.message === 'string' && failure.message
          ? failure.message
          : 'Delete failed',
      failedAt,
    });
    if (byPath.size >= MAX_VAULT_CLEANUP_FAILURES) break;
  }
  return [...byPath.values()];
}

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

/**
 * Normalize the native clearVault structured result (WS37):
 *   { deleted: [path...], failed: [{ path, error }...],
 *     deletedCount, failedCount, complete }
 * Returns null for legacy results (true / undefined / {}) so the
 * caller falls back to listVault verification. Per-file failures
 * matter even for companion files (.backup/.quarantine) that
 * listVault never lists: a surviving backup can resurrect a
 * cleared entry on the next recovery pass.
 */
export function normalizeNativeClearResult(result) {
  if (!result || typeof result !== 'object') return null;
  if (
    !Array.isArray(result.deleted) &&
    !Array.isArray(result.failed) &&
    typeof result.complete !== 'boolean' &&
    !result.enumerationError
  ) {
    return null;
  }
  const pathOf = value =>
    typeof value === 'string'
      ? value
      : value && typeof value.path === 'string'
      ? value.path
      : null;
  const deleted = (result.deleted || []).map(pathOf).filter(Boolean);
  const failed = [];
  for (const value of result.failed || []) {
    const path = pathOf(value);
    if (!path) continue;
    failed.push({
      path,
      message:
        (value && (value.error || value.message)) ||
        'Native delete failed for this file.',
    });
  }
  const enumerationError =
    typeof result.enumerationError === 'string' && result.enumerationError
      ? result.enumerationError
      : null;
  return {
    deleted,
    failed,
    enumerationError,
    // WS45: an empty deleted/failed pair is only complete when
    // native explicitly verified enumeration. complete:false (or
    // an enumeration error) is unverified, never empty success.
    complete:
      result.complete === true && failed.length === 0 && !enumerationError,
  };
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

  // Vault mutation queue (WS36): sync (download+prune), clear and
  // manifest saves are multi-step read-modify-write sequences over
  // storage + native files. Run concurrently they resurrect each
  // other — a sync that started before a clear saves its manifest
  // (and files) back after the clear, a prune racing a download of
  // the same id revives a deleted entry. Every public operation
  // therefore runs strictly one-at-a-time, in call order; a
  // rejected operation never blocks the queue. Internal steps call
  // the *Internal functions directly (no re-queue, no deadlock);
  // callbacks (onProgress, manifest listeners) must not await a
  // queued vault operation from inside a running one.
  let operationChain = Promise.resolve();
  function enqueueVaultOperation(operation) {
    const run = operationChain.then(() => operation());
    operationChain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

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
    const cleanupPair = await loadPair(
      VAULT_CLEANUP_KEY,
      VAULT_CLEANUP_BACKUP_KEY,
    );
    if (
      manifestPair.value === null ||
      tombstonePair.value === null ||
      cleanupPair.value === null
    ) {
      // An unreadable cleanup journal is not "no cleanup
      // pending": hiding the retry button is the WS47 bug.
      throw transientStorageError();
    }
    const rawManifest = normalizeVaultManifest(manifestPair.value);
    const tombstones = normalizeVaultTombstones(tombstonePair.value);
    return {
      rawManifest,
      tombstones,
      cleanup: normalizeVaultCleanup(cleanupPair.value),
      // Tombstoned entries are deleted, whatever a stale
      // manifest/backup still claims.
      manifest: applyVaultTombstones(rawManifest, tombstones),
      degraded:
        manifestPair.degraded || tombstonePair.degraded || cleanupPair.degraded,
    };
  }

  async function loadManifestInternal() {
    return (await loadInternal()).manifest;
  }

  async function loadTombstonesInternal() {
    return (await loadInternal()).tombstones;
  }

  /**
   * Drop cleanup failures a later intentional re-download has
   * superseded: the tracked path now belongs to a live manifest
   * entry downloaded after the failure, so retrying the stale
   * journal entry would delete the new copy. Entries downloaded
   * before the failure (the partial-clear remainder) keep theirs.
   */
  function reconcileCleanup(cleanup, manifest) {
    const entries = Object.values(manifest || {});
    if (!entries.length) return cleanup;
    return cleanup.filter(failure => {
      const group = vaultPathGroup(failure.path);
      return !entries.some(entry => {
        if (vaultPathGroup(entry.path) !== group) return false;
        const downloadedAt = Date.parse(entry.downloadedAt || '');
        const failedAt = Date.parse(failure.failedAt || '');
        return (
          !Number.isNaN(downloadedAt) &&
          (Number.isNaN(failedAt) || downloadedAt > failedAt)
        );
      });
    });
  }

  async function saveCleanup(failures) {
    const normalized = normalizeVaultCleanup({ failures });
    await writePair(VAULT_CLEANUP_KEY, VAULT_CLEANUP_BACKUP_KEY, {
      failures: normalized,
      updatedAt: now(),
    });
    return normalized;
  }

  /**
   * Panel state: manifest + unresolved cleanup. Beyond the
   * persisted journal, leftover mains listVault reports that no
   * manifest entry claims are detected as unresolved cleanup —
   * that is how a pre-WS47 companion failure surfaces after a
   * restart (native recovery heals the surviving .backup back
   * to a main, which then lists as an orphan) and how a crash
   * between native download/clear and the manifest save is
   * caught. Detected orphans are journaled (best effort) so the
   * retry survives even if a later listing fails. A listing
   * failure proves nothing either way: the journal alone stands.
   */
  async function loadVaultStateInternal() {
    const internal = await loadInternal();
    let cleanup = reconcileCleanup(internal.cleanup, internal.manifest);
    if (
      platformOS === 'android' &&
      nativeModule &&
      typeof nativeModule.listVault === 'function'
    ) {
      let listed = null;
      try {
        const result = await nativeModule.listVault();
        listed = Array.isArray(result) ? result : null;
      } catch {
        listed = null;
      }
      if (listed) {
        const claimedPaths = new Set(
          Object.values(internal.manifest).map(entry => entry.path),
        );
        const trackedGroups = new Set(
          cleanup.map(failure => vaultPathGroup(failure.path)),
        );
        const orphans = [];
        for (const file of listed) {
          const path = file?.path;
          if (!path || claimedPaths.has(path)) continue;
          // A healed main whose .backup failure is already
          // journaled is the same unresolved group, not a second.
          if (trackedGroups.has(vaultPathGroup(path))) continue;
          trackedGroups.add(vaultPathGroup(path));
          orphans.push({
            id: null,
            path,
            message:
              'Leftover vault file is not in the offline vault manifest.',
            failedAt: now(),
          });
        }
        cleanup = [...cleanup, ...orphans];
      }
    }
    const journalChanged =
      cleanup.length !== internal.cleanup.length ||
      cleanup.some(
        (failure, index) => failure.path !== internal.cleanup[index]?.path,
      );
    if (journalChanged && !internal.degraded) {
      try {
        cleanup = await saveCleanup(cleanup);
      } catch {
        // Detection repeats on the next load; the in-memory
        // result still renders the retry button this session.
      }
    }
    return { manifest: internal.manifest, cleanup };
  }

  async function loadCleanupInternal() {
    return (await loadVaultStateInternal()).cleanup;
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

  async function saveManifestInternal(manifest) {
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
  async function syncVaultInternal(
    favoriteWallpapers = [],
    { onProgress } = {},
  ) {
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
    // Groups whose tracked cleanup failure this sync resolves:
    // a fresh verified download supersedes the old leftover, and
    // a confirmed prune delete removes the group (companions
    // included). Already-missing prunes prove nothing about a
    // surviving companion, so they do not supersede.
    const cleanupResolvedGroups = new Set();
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
        cleanupResolvedGroups.add(vaultPathGroup(result.path));
        downloaded += 1;
      } catch (error) {
        failed.push({
          id: item.id,
          message: error?.message || 'Download failed',
        });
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
        cleanupResolvedGroups.add(vaultPathGroup(entry.path));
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
    const saved = await saveManifestInternal(next);
    // Reconcile the cleanup journal against what this sync
    // proved: superseded groups leave it, everything else stays
    // tracked for the retry button. Manifest first — if the
    // journal write then fails, the stale entry is still guarded
    // by reconcileCleanup/retryCleanup against the fresh entry's
    // downloadedAt, so it can never delete the new copy.
    let cleanup = reconcileCleanup(internal.cleanup, saved).filter(
      failure => !cleanupResolvedGroups.has(vaultPathGroup(failure.path)),
    );
    if (cleanup.length !== internal.cleanup.length) {
      try {
        cleanup = await saveCleanup(cleanup);
      } catch {
        // In-memory result stands; disk journal reconciles on load.
      }
    }
    return {
      manifest: saved,
      cleanup,
      downloaded,
      alreadyOffline: plan.alreadyOffline.length,
      pruned,
      pruneFailed,
      pruneFailures,
      failed,
    };
  }

  /**
   * Clear with partial-failure semantics (WS30/WS37). Native
   * clearVault returns a structured per-file result
   * ({deleted, failed:[{path,error}]}); legacy builds return
   * true/undefined, so success is still verified via listVault
   * either way and whatever remains (listed mains plus structured
   * failures, including .backup companions listVault never lists)
   * gets individual delete attempts. Whatever still remains is
   * reported as a retryable partial failure (error.code
   * VAULT_CLEAR_PARTIAL, error.manifest = remaining entries,
   * error.failures = per-file deleted/failed detail,
   * error.cleanup = the same failures journaled separately)
   * with manifest + tombstones left consistent: cleared entries
   * stay tombstoned, remaining entries have their tombstones
   * rolled back and stay in the manifest. WS47: failures with
   * no remaining entry (a .backup companion whose main is gone)
   * leave an empty manifest, so they are persisted to the
   * cleanup journal — that, not manifest count, is what keeps
   * the panel's retry button rendered, including after restart.
   * Full success resolves {} exactly as before and clears the
   * journal. Runs inside the vault operation queue, so a sync
   * download/prune can never interleave and resurrect entries.
   */
  async function clearVaultInternal() {
    const internal = await loadInternal();
    assertWritable(internal);
    const entries = Object.values(internal.rawManifest);
    const priorCleanup = internal.cleanup;
    const tombstonesBefore = { ...internal.tombstones };
    // Journal first: if storage is transiently down, abort with
    // the files untouched rather than deleting copies whose
    // manifest entries would resurrect on recovery.
    await journalDeletions(entries, internal);

    const failureByPath = new Map();
    const noteFailure = (path, message) => {
      if (!path) return;
      const entry = entries.find(e => e.path === path);
      const prior = priorCleanup.find(failure => failure.path === path);
      failureByPath.set(path, {
        id: entry?.id || prior?.id || null,
        path,
        message: message || prior?.message || 'Delete failed',
      });
    };
    let nativeClearError = null;
    let structured = null;
    const canNativeClear =
      platformOS === 'android' &&
      nativeModule &&
      typeof nativeModule.clearVault === 'function';
    if (canNativeClear) {
      try {
        structured = normalizeNativeClearResult(
          await nativeModule.clearVault(),
        );
      } catch (error) {
        nativeClearError = error;
      }
    }
    if (structured) {
      for (const failure of structured.failed) {
        noteFailure(failure.path, failure.message);
      }
    }
    const provenDeletedPaths = new Set(structured?.deleted || []);
    let unverifiedReason = null;
    if (structured && !structured.complete && !structured.failed.length) {
      unverifiedReason =
        structured.enumerationError ||
        'Native vault clear could not verify that every file was removed.';
    }

    // Verify what actually remains; unknown listing = unknown, and
    // a failed/unavailable native clear with entries present is a
    // partial failure, never a claimed success.
    let remainingPaths = null;
    let listingError = null;
    if (
      platformOS === 'android' &&
      nativeModule &&
      typeof nativeModule.listVault === 'function'
    ) {
      try {
        const listed = await nativeModule.listVault();
        if (Array.isArray(listed)) {
          remainingPaths = listed.map(f => f?.path).filter(Boolean);
        } else {
          listingError = new Error('Native vault listing was unavailable.');
        }
      } catch (error) {
        listingError = error;
      }
    }
    if (remainingPaths !== null) {
      for (const entry of entries) {
        if (!remainingPaths.includes(entry.path)) {
          provenDeletedPaths.add(entry.path);
        }
      }
      // A journaled main absent from the listing is proven gone;
      // a journaled companion is not — listVault never lists it,
      // so only a structured complete clear or a per-file delete
      // below can prove it.
      for (const prior of priorCleanup) {
        if (
          !remainingPaths.includes(prior.path) &&
          !/\.(backup|quarantine)$/.test(prior.path) &&
          !prior.path.includes('.tmp-') &&
          !prior.path.includes('.bak-')
        ) {
          provenDeletedPaths.add(prior.path);
        }
      }
    } else if (nativeModule && platformOS === 'android') {
      // WS45: legacy true / empty structured result + listing
      // failure used to erase the manifest unverified. Entries
      // not proven deleted by a structured result stay unresolved
      // unless a per-entry delete below proves removal.
      const unresolved = entries.filter(
        entry => !provenDeletedPaths.has(entry.path),
      );
      if (unresolved.length && (!structured || !structured.complete)) {
        unverifiedReason =
          unverifiedReason ||
          listingError?.message ||
          nativeClearError?.message ||
          'Native vault clear could not be verified.';
      }
      if (!canNativeClear || nativeClearError) {
        unverifiedReason =
          unverifiedReason ||
          nativeClearError?.message ||
          'Native vault clear is unavailable on this device.';
      }
    }

    // Per-file retry for listed mains, structured failures,
    // journaled cleanup from an earlier partial clear, and (when
    // listing is unknown) manifest entries not proven gone.
    // deleteVaultEntry also removes companions, so success is
    // proof for that entry; failure preserves it below.
    const retryPaths = [
      ...new Set([
        ...(remainingPaths || []),
        ...failureByPath.keys(),
        ...priorCleanup
          .filter(failure => !provenDeletedPaths.has(failure.path))
          .map(failure => failure.path),
        ...(remainingPaths === null
          ? entries
              .filter(entry => !provenDeletedPaths.has(entry.path))
              .map(entry => entry.path)
          : []),
      ]),
    ];
    if (nativeModule && platformOS === 'android') {
      for (const remainingPath of retryPaths) {
        try {
          if (typeof nativeModule.deleteVaultEntry !== 'function') {
            throw new Error('deleteVaultEntry unavailable');
          }
          const deleted = await nativeModule.deleteVaultEntry(remainingPath);
          if (deleted === false) {
            throw new Error('Native delete returned false');
          }
          failureByPath.delete(remainingPath);
          provenDeletedPaths.add(remainingPath);
        } catch (error) {
          if (!failureByPath.has(remainingPath)) {
            noteFailure(
              remainingPath,
              unverifiedReason || error?.message || 'Delete failed',
            );
          }
        }
      }
    }
    // Any entry still not proven deleted after an unverified
    // clear/listing is a recoverable partial failure, even when
    // native reported no per-file failures.
    if (unverifiedReason) {
      for (const entry of entries) {
        if (!provenDeletedPaths.has(entry.path)) {
          noteFailure(entry.path, unverifiedReason);
        }
      }
    }
    // Journaled cleanup nothing proved deleted stays unresolved
    // — including when native is unavailable entirely and the
    // manifest is already empty (the WS47 disappearance). A
    // structured complete clear enumerated the whole directory,
    // companions included, so it proves every journaled path.
    for (const prior of priorCleanup) {
      if (
        !provenDeletedPaths.has(prior.path) &&
        !(structured && structured.complete) &&
        !failureByPath.has(prior.path)
      ) {
        noteFailure(
          prior.path,
          unverifiedReason ||
            'Native vault clear is unavailable on this device.',
        );
      }
    }
    const failures = [...failureByPath.values()];

    if (!failures.length) {
      const clearedManifest = await saveManifestInternal({});
      if (priorCleanup.length) {
        try {
          await saveCleanup([]);
        } catch {
          // Files are gone but the journal still claims cleanup
          // is pending: report partial so the retry button stays
          // and the targeted retry (delete of a missing path
          // succeeds natively) can clear the journal.
          const error = new Error(
            'Vault files were removed, but the cleanup record could not be updated. Tap Retry vault cleanup to finish.',
          );
          error.code = 'VAULT_CLEAR_PARTIAL';
          error.retryable = true;
          error.manifest = clearedManifest;
          error.failures = priorCleanup.map(({ id, path, message }) => ({
            id,
            path,
            message,
          }));
          error.cleanup = priorCleanup;
          error.cleanupPersisted = false;
          error.cleared = entries.length;
          error.remaining = priorCleanup.length;
          error.deleted = structured ? structured.deleted : null;
          error.unverified = Boolean(unverifiedReason);
          error.enumerationError = structured?.enumerationError || null;
          throw error;
        }
      }
      return clearedManifest;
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
    // Journal the unresolved cleanup separately BEFORE the
    // manifest save: companion-only failures have no remaining
    // entry, so this journal is the only record that a retry is
    // still owed — in-session and after restart alike.
    const failedAt = now();
    let cleanup = failures.map(failure => ({ ...failure, failedAt }));
    let cleanupPersisted = true;
    try {
      cleanup = await saveCleanup(cleanup);
    } catch {
      // Storage down mid-clear: error.cleanup below still drives
      // the in-session retry button; cleanupPersisted says the
      // restart record could not be written.
      cleanupPersisted = false;
    }
    let saved = remainingManifest;
    try {
      saved = await saveManifestInternal(remainingManifest);
    } catch {
      // Manifest write failed too: tombstones already distinguish
      // cleared (journaled) from remaining (rolled back), and the
      // partial error below still reports the true remainder.
    }
    const cleared = entries.length - remainingEntries.length;
    const error = new Error(
      `Vault partially cleared: ${cleared} removed, ${failures.length} could not be deleted. Tap Retry vault cleanup to retry the rest.`,
    );
    error.code = 'VAULT_CLEAR_PARTIAL';
    error.retryable = true;
    error.manifest = saved;
    error.failures = failures;
    error.cleanup = cleanup;
    error.cleanupPersisted = cleanupPersisted;
    error.cleared = cleared;
    error.remaining = failures.length;
    // Structured per-file detail from native, when it reported it.
    error.deleted = structured ? structured.deleted : null;
    error.unverified = Boolean(unverifiedReason);
    error.enumerationError = structured?.enumerationError || null;
    throw error;
  }

  /**
   * Targeted retry of journaled unresolved cleanup (WS47):
   * deletes ONLY the tracked paths (deleteVaultEntry removes a
   * path's whole companion group), never the rest of the vault —
   * unlike clearVault, which is clear-all. Stale journal entries
   * superseded by a later re-download are dropped, not deleted.
   * Remaining failures stay journaled and are reported as
   * VAULT_CLEAR_PARTIAL with error.cleanup, same contract as a
   * partial clear. Success resolves { manifest, cleanup: [] }.
   */
  async function retryCleanupInternal() {
    const internal = await loadInternal();
    assertWritable(internal);
    const pending = reconcileCleanup(internal.cleanup, internal.manifest);
    if (!pending.length) {
      if (internal.cleanup.length) {
        try {
          await saveCleanup([]);
        } catch {
          // Stale journal reconciles again on the next load.
        }
      }
      return { manifest: internal.manifest, cleanup: [] };
    }
    const entries = Object.values(internal.rawManifest);
    // Journal deletions for tracked entries still in the raw
    // manifest before removing their files (same rule as clear).
    const trackedEntries = entries.filter(entry =>
      pending.some(failure => failure.path === entry.path),
    );
    const tombstonesBefore = { ...internal.tombstones };
    await journalDeletions(trackedEntries, internal);

    const remaining = [];
    const deletedGroups = new Set();
    let removed = 0;
    for (const failure of pending) {
      try {
        if (
          platformOS !== 'android' ||
          !nativeModule ||
          typeof nativeModule.deleteVaultEntry !== 'function'
        ) {
          throw new Error('Native vault delete is unavailable on this device.');
        }
        const deleted = await nativeModule.deleteVaultEntry(failure.path);
        if (deleted === false) {
          throw new Error('Native delete returned false');
        }
        deletedGroups.add(vaultPathGroup(failure.path));
        removed += 1;
      } catch (deleteError) {
        remaining.push({
          ...failure,
          message: deleteError?.message || failure.message || 'Delete failed',
          failedAt: now(),
        });
      }
    }

    // Entries whose group was deleted leave the manifest;
    // entries whose delete failed stay (tombstone rolled back by
    // virtue of remaining visible — re-journaled only on the
    // next attempt, and reconcileCleanup keeps their failure).
    const nextManifest = { ...internal.manifest };
    let manifestChanged = false;
    for (const entry of Object.values(nextManifest)) {
      if (deletedGroups.has(vaultPathGroup(entry.path))) {
        delete nextManifest[entry.id];
        manifestChanged = true;
      }
    }
    let saved = nextManifest;
    if (manifestChanged) {
      saved = await saveManifestInternal(nextManifest);
    }
    if (remaining.length && trackedEntries.length) {
      // Tracked entries that survived: undo the tombstones
      // journaled above so they stay visible + retryable.
      const survivedIds = trackedEntries
        .filter(entry => remaining.some(failure => failure.path === entry.path))
        .map(entry => entry.id);
      if (survivedIds.length) {
        await rollbackDeletions(survivedIds, tombstonesBefore);
        saved = applyVaultTombstones(
          nextManifest,
          normalizeVaultTombstones(
            (await loadPair(VAULT_TOMBSTONES_KEY, VAULT_TOMBSTONES_BACKUP_KEY))
              .value || {},
          ),
        );
        notifyVaultManifest(saved);
      }
    }

    let cleanup = remaining;
    let cleanupPersisted = true;
    try {
      cleanup = await saveCleanup(remaining);
    } catch {
      cleanupPersisted = false;
    }
    if (!remaining.length && cleanupPersisted) {
      return { manifest: saved, cleanup: [] };
    }
    const failures = (remaining.length ? remaining : pending).map(
      ({ id, path, message }) => ({ id, path, message }),
    );
    const error = new Error(
      remaining.length
        ? `Vault cleanup still incomplete: ${removed} removed, ${remaining.length} could not be deleted. Tap Retry vault cleanup to retry the rest.`
        : 'Vault files were removed, but the cleanup record could not be updated. Tap Retry vault cleanup to finish.',
    );
    error.code = 'VAULT_CLEAR_PARTIAL';
    error.retryable = true;
    error.manifest = saved;
    error.failures = failures;
    error.cleanup = remaining.length ? cleanup : pending;
    error.cleanupPersisted = cleanupPersisted;
    error.cleared = removed;
    error.remaining = failures.length;
    error.deleted = null;
    error.unverified = false;
    error.enumerationError = null;
    throw error;
  }

  // Public surface: everything queued (reads too, so a load never
  // observes a mid-clear/mid-sync manifest+tombstone pair).
  const loadManifest = () => enqueueVaultOperation(loadManifestInternal);
  const loadTombstones = () => enqueueVaultOperation(loadTombstonesInternal);
  const loadCleanup = () => enqueueVaultOperation(loadCleanupInternal);
  const loadVaultState = () => enqueueVaultOperation(loadVaultStateInternal);
  const saveManifest = manifest =>
    enqueueVaultOperation(() => saveManifestInternal(manifest));
  const syncVault = (favoriteWallpapers, options) =>
    enqueueVaultOperation(() => syncVaultInternal(favoriteWallpapers, options));
  const clearVault = () => enqueueVaultOperation(clearVaultInternal);
  const retryCleanup = () => enqueueVaultOperation(retryCleanupInternal);

  return {
    loadManifest,
    loadTombstones,
    loadCleanup,
    loadVaultState,
    saveManifest,
    syncVault,
    clearVault,
    retryCleanup,
  };
}

const defaultService = createVaultService({
  storage: defaultStorage,
  nativeModule: NativeModules.WallSyncWallpaper,
  platformOS: Platform.OS,
});

export const loadVaultManifest = defaultService.loadManifest;
export const loadVaultCleanup = defaultService.loadCleanup;
export const loadVaultState = defaultService.loadVaultState;
export const syncVault = defaultService.syncVault;
export const clearVault = defaultService.clearVault;
export const retryVaultCleanup = defaultService.retryCleanup;
