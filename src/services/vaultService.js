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
// Unresolved-clear journal (WS47): per-file deletions that failed
// during a clear — including companion .backup files with no
// manifest entry — persisted (with .backup mirror) so the retry
// survives an app restart. Without it, a companion-only failure
// emptied the manifest, the panel hid its Clear button, and the
// leftover file became unretryable.
export const VAULT_CLEANUP_KEY = `${VAULT_MANIFEST_KEY}.cleanup`;
export const VAULT_CLEANUP_BACKUP_KEY = `${VAULT_CLEANUP_KEY}.backup`;
// Durable clear-pending marker (WS56/WS57): the cleanup journal
// carries clearPending=true from BEFORE native deletion starts
// until a proven-complete clear has committed the empty manifest
// AND cleared the journal in BOTH copies. The failures list alone
// was not durable enough: a journal-clear write that landed in
// the .backup mirror but failed on the primary read back as an
// empty journal (newer backup wins), and a clear starting from an
// empty manifest wrote no journal at all, so a companion leftover
// discovered by native clear had no marker if persisting the
// exact failures then failed. loadCleanup surfaces a marker-only
// journal as this synthetic entry so the panel retry survives a
// restart; it is never a real file path and never stored.
export const VAULT_CLEAR_PENDING_PATH = '__wallsync_vault_clear_pending__';
export function vaultClearPendingEntry() {
  return {
    id: null,
    path: VAULT_CLEAR_PENDING_PATH,
    message: 'Vault cleanup pending',
  };
}

export function normalizeVaultCleanup(value) {
  const failures = Array.isArray(value?.failures) ? value.failures : [];
  const normalizedFailures = failures
    .filter(
      failure =>
        failure &&
        typeof failure.path === 'string' &&
        failure.path &&
        failure.path !== VAULT_CLEAR_PENDING_PATH,
    )
    .map(failure => ({
      id: failure.id || null,
      path: failure.path,
      message: failure.message || 'Delete failed',
    }));
  return {
    failures: normalizedFailures,
    // Legacy journals (WS47-WS53) have no flag: recorded failures
    // are pending by definition.
    clearPending:
      value?.clearPending === true || normalizedFailures.length > 0,
    updatedAt: value?.updatedAt || null,
  };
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

  /**
   * Cleanup journal pair (WS52). writePair writes the .backup
   * mirror FIRST, so the backup is the commit point: if the
   * primary write then fails, the backup holds the newer journal
   * and must win over the stale-but-valid primary — preferring
   * the primary (loadPair's rule) would silently drop unresolved
   * companion files. Newer updatedAt wins; on a timestamp tie the
   * backup wins too (same-millisecond saves: the backup was
   * written by the later save, the primary may be its predecessor).
   * A backup that cannot be read at all while a primary exists is
   * ambiguous — it may hold a newer journal — so it is a
   * transient failure (value null), never an empty journal (WS53).
   */
  async function loadCleanupPair() {
    const primary = await readStoredJSONResult(
      storage,
      VAULT_CLEANUP_KEY,
      {},
      isPlainStoredObject,
    );
    const backup = await readStoredJSONResult(
      storage,
      VAULT_CLEANUP_BACKUP_KEY,
      null,
      isPlainStoredObject,
    );
    if (primary.status === 'ready' && backup.status === 'ready') {
      const primaryCleanup = normalizeVaultCleanup(primary.value);
      const backupCleanup = normalizeVaultCleanup(backup.value);
      if (primaryCleanup.clearPending || backupCleanup.clearPending) {
        // WS56/WS57: a pending marker in EITHER copy is durable.
        // writePair writes the backup first, so clearing the
        // journal can land an empty, newer backup while the
        // primary still holds the pending journal (primary write
        // failed) — newer-wins would read that as "no cleanup
        // pending" and the retry would vanish after a restart.
        // The marker only clears when BOTH copies say so, which
        // requires the full journal-clear write to succeed.
        // Failures union (superset retry: deleting an
        // already-gone path is a native no-op).
        const byPath = new Map();
        for (const failure of primaryCleanup.failures) {
          byPath.set(failure.path, failure);
        }
        for (const failure of backupCleanup.failures) {
          byPath.set(failure.path, failure);
        }
        const merged = {
          failures: [...byPath.values()],
          clearPending: true,
          updatedAt:
            [primaryCleanup.updatedAt, backupCleanup.updatedAt]
              .filter(Boolean)
              .sort()
              .pop() || null,
        };
        try {
          await writeStoredJSON(
            storage,
            VAULT_CLEANUP_KEY,
            merged,
            isPlainStoredObject,
          );
        } catch {
          // Either copy still carries the marker; next load merges.
        }
        return { value: merged, degraded: false };
      }
      const primaryAt = Date.parse(primary.value?.updatedAt || '');
      const backupAt = Date.parse(backup.value?.updatedAt || '');
      const backupWins =
        Number.isFinite(backupAt) &&
        (!Number.isFinite(primaryAt) || backupAt >= primaryAt);
      if (!backupWins) return { value: primary.value, degraded: false };
      try {
        await writeStoredJSON(
          storage,
          VAULT_CLEANUP_KEY,
          backup.value,
          isPlainStoredObject,
        );
      } catch {
        // The backup journal stands; the next save retries healing.
      }
      return { value: backup.value, degraded: false };
    }
    if (primary.status === 'ready') {
      if (backup.status === 'failed') return { value: null, degraded: true };
      return { value: primary.value, degraded: false };
    }
    if (backup.status === 'ready') {
      if (primary.status === 'failed') {
        return { value: backup.value, degraded: true };
      }
      try {
        await writeStoredJSON(
          storage,
          VAULT_CLEANUP_KEY,
          backup.value,
          isPlainStoredObject,
        );
      } catch {
        // In-memory recovery stands.
      }
      return { value: backup.value, degraded: false };
    }
    if (primary.status === 'failed' || backup.status === 'failed') {
      return { value: null, degraded: true };
    }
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
    const cleanupPair = await loadCleanupPair();
    if (
      manifestPair.value === null ||
      tombstonePair.value === null ||
      cleanupPair.value === null
    ) {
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
      cleanup: normalizeVaultCleanup(cleanupPair.value),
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

  async function saveCleanup(failures, clearPending) {
    const normalized = normalizeVaultCleanup({
      failures,
      clearPending:
        clearPending === undefined ? failures.length > 0 : clearPending,
      updatedAt: now(),
    });
    await writePair(VAULT_CLEANUP_KEY, VAULT_CLEANUP_BACKUP_KEY, normalized);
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
   * Clear with partial-failure semantics (WS30/WS37). Native
   * clearVault returns a structured per-file result
   * ({deleted, failed:[{path,error}]}); legacy builds return
   * true/undefined, so success is still verified via listVault
   * either way and whatever remains (listed mains plus structured
   * failures, including .backup companions listVault never lists)
   * gets individual delete attempts. Whatever still remains is
   * reported as a retryable partial failure (error.code
   * VAULT_CLEAR_PARTIAL, error.manifest = remaining entries,
   * error.failures = per-file deleted/failed detail) with
   * manifest + tombstones left consistent: cleared entries stay
   * tombstoned, remaining entries have their tombstones rolled
   * back and stay in the manifest, so the panel still shows them
   * and Clear can retry. Full success resolves {} exactly as
   * before. Runs inside the vault operation queue, so a sync
   * download/prune can never interleave and resurrect entries.
   */
  async function clearVaultInternal() {
    const internal = await loadInternal();
    assertWritable(internal);
    const entries = Object.values(internal.rawManifest);
    const tombstonesBefore = { ...internal.tombstones };
    // Write-ahead cleanup journal (WS52): record every path this
    // clear may leave unresolved — manifest entries plus leftovers
    // journaled by an earlier clear — BEFORE anything is deleted
    // or tombstoned. If persisting the exact failures afterwards
    // fails, this candidate journal is what survives a restart and
    // keeps the retry visible (a companion .backup failure with an
    // emptied, tombstoned manifest would otherwise be invisible).
    // If even the candidate journal cannot be persisted, abort
    // with nothing changed rather than deleting unjournaled.
    const candidatesByPath = new Map();
    for (const failure of internal.cleanup.failures) {
      candidatesByPath.set(failure.path, failure);
    }
    for (const entry of entries) {
      if (entry.path && !candidatesByPath.has(entry.path)) {
        candidatesByPath.set(entry.path, {
          id: entry.id,
          path: entry.path,
          message: 'Vault cleanup pending',
        });
      }
    }
    // Always journal, even with zero candidates (WS57): native
    // clear can discover companion leftovers no manifest entry
    // knows about, and if persisting those exact failures later
    // fails, this marker is the only durable trace that a clear
    // is unfinished.
    try {
      await saveCleanup([...candidatesByPath.values()], true);
    } catch (cause) {
      const error = transientStorageError();
      error.message =
        'Vault cleanup could not be journaled, so nothing was deleted. Please retry.';
      error.cause = cause;
      throw error;
    }
    // Journal deletions: if storage is transiently down, abort
    // with the files untouched rather than deleting copies whose
    // manifest entries would resurrect on recovery.
    await journalDeletions(entries, internal);

    const failureByPath = new Map();
    const noteFailure = (path, message) => {
      if (!path) return;
      const entry = entries.find(e => e.path === path);
      failureByPath.set(path, {
        id: entry?.id || null,
        path,
        message: message || 'Delete failed',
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

    // Per-file retry for listed mains, structured failures, and
    // (when listing is unknown) manifest entries not proven gone.
    // deleteVaultEntry also removes companions, so success is
    // proof for that entry; failure preserves it below.
    const retryPaths = [
      ...new Set([
        ...(remainingPaths || []),
        ...failureByPath.keys(),
        // WS47: leftovers journaled by an earlier clear (possibly
        // before an app restart) retry here even when the
        // manifest is already empty.
        ...internal.cleanup.failures.map(failure => failure.path),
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
    // WS57: unverified deletion must not report success just
    // because there is no known entry left to attach a failure
    // to. An enumeration error means unknown orphan/companion
    // files may remain even when every known entry is proven
    // gone; a structured incomplete result with no explicit
    // failures, a native clear that threw, and a legacy clear
    // whose listing failed on an empty manifest likewise prove
    // nothing about leftovers. Preserve the durable clearPending
    // marker (synthetic failure below; saveCleanup keeps
    // clearPending=true) and surface a retryable partial instead
    // of clearing the journal on the success path. Explicit
    // structured failures that per-file retry resolved, and
    // legacy clears verified per-entry, remain proven success.
    const clearUnverified = Boolean(
      structured?.enumerationError ||
        (structured &&
          !structured.complete &&
          structured.failed.length === 0) ||
        nativeClearError ||
        (!structured &&
          remainingPaths === null &&
          entries.length === 0 &&
          nativeModule &&
          platformOS === 'android'),
    );
    if (clearUnverified && !unverifiedReason) {
      unverifiedReason =
        nativeClearError?.message ||
        listingError?.message ||
        'Native vault clear could not be verified.';
    }
    if (clearUnverified && failureByPath.size === 0) {
      noteFailure(VAULT_CLEAR_PENDING_PATH, unverifiedReason);
    }
    const failures = [...failureByPath.values()];

    if (!failures.length) {
      // WS56/WS57 ordering: commit the empty manifest BEFORE
      // clearing the journal/marker. Clearing the journal first
      // (or letting either write throw raw) left the panel —
      // which only reacts to coded errors — showing deleted
      // entries with no cleanupPending, and a restart could lose
      // the retry entirely. Either failure now surfaces as a
      // coded, retryable partial while the durable clearPending
      // marker (written ahead above) keeps the retry visible
      // after a restart; the retry deletes already-missing paths
      // as native no-ops and finishes the bookkeeping.
      const pending = candidatesByPath.size
        ? [...candidatesByPath.values()]
        : [vaultClearPendingEntry()];
      const partialAfterCompleteClear = (message, cause, journalPersisted) => {
        const error = new Error(message);
        error.code = 'VAULT_CLEAR_PARTIAL';
        error.retryable = true;
        error.manifest = {};
        error.failures = [];
        error.cleanupPending = pending;
        error.cleanupJournalPersisted = journalPersisted;
        error.cleanupJournalError = cause?.message || null;
        error.cleared = entries.length;
        error.remaining = pending.length;
        error.deleted = structured ? structured.deleted : null;
        error.unverified = false;
        error.enumerationError = null;
        return error;
      };
      let saved;
      try {
        saved = await saveManifestInternal({});
      } catch (manifestError) {
        throw partialAfterCompleteClear(
          'Vault files were deleted, but the empty vault list could ' +
            'not be saved. Tap Retry vault cleanup to finish.',
          manifestError,
          true,
        );
      }
      try {
        await saveCleanup([], false);
      } catch (journalError) {
        throw partialAfterCompleteClear(
          'Vault files were deleted, but the cleanup list could not ' +
            'be cleared, so the leftover-file reminder may reappear. ' +
            'Tap Retry vault cleanup to finish.',
          journalError,
          false,
        );
      }
      return saved;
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
    // WS52 ordering: persist the exact unresolved journal BEFORE
    // committing the (possibly empty) manifest. Committing first
    // and swallowing a journal failure emptied the manifest and
    // left a companion .backup invisible and unretryable after a
    // restart. If the journal cannot be persisted, the manifest
    // is left uncommitted and the failure is surfaced on the
    // error; the write-ahead candidate journal above still keeps
    // the retry visible after a restart.
    let cleanupJournalPersisted = true;
    let cleanupJournalError = null;
    try {
      await saveCleanup(failures, true);
    } catch (journalError) {
      cleanupJournalPersisted = false;
      cleanupJournalError = journalError;
    }
    let saved = remainingManifest;
    if (cleanupJournalPersisted) {
      try {
        saved = await saveManifestInternal(remainingManifest);
      } catch {
        // Manifest write failed too: the journal above (and the
        // tombstones) already distinguish cleared from remaining,
        // and the partial error below reports the true remainder.
      }
    }
    const cleared = entries.length - remainingEntries.length;
    const journalNote = cleanupJournalPersisted
      ? ''
      : ' The cleanup list could not be saved in full, so tap retry now' +
        '; the pending cleanup is still recorded for after a restart.';
    const unverifiedOnly =
      failures.length === 1 &&
      failures[0].path === VAULT_CLEAR_PENDING_PATH;
    const error = new Error(
      (unverifiedOnly
        ? 'Vault clear could not be verified, so leftover files may ' +
          'remain. Tap Retry vault cleanup to try again.'
        : remainingEntries.length === 0
        ? `Vault cleared, but ${failures.length} leftover file${failures.length === 1 ? '' : 's'} could not be deleted. Tap Retry vault cleanup to try again.`
        : `Vault partially cleared: ${cleared} removed, ${failures.length} could not be deleted. Tap Clear vault to retry the rest.`) +
        journalNote,
    );
    error.code = 'VAULT_CLEAR_PARTIAL';
    error.retryable = true;
    error.manifest = saved;
    error.failures = failures;
    error.cleanupPending = failures;
    error.cleanupJournalPersisted = cleanupJournalPersisted;
    error.cleanupJournalError = cleanupJournalError?.message || null;
    error.cleared = cleared;
    error.remaining = failures.length;
    // Structured per-file detail from native, when it reported it.
    error.deleted = structured ? structured.deleted : null;
    error.unverified = Boolean(clearUnverified || unverifiedReason);
    error.enumerationError = structured?.enumerationError || null;
    throw error;
  }

  // Public surface: everything queued (reads too, so a load never
  // observes a mid-clear/mid-sync manifest+tombstone pair).
  const loadManifest = () => enqueueVaultOperation(loadManifestInternal);
  const loadTombstones = () => enqueueVaultOperation(loadTombstonesInternal);
  const loadCleanup = () =>
    enqueueVaultOperation(async () => {
      const { cleanup } = await loadInternal();
      if (cleanup.failures.length) return cleanup.failures;
      // Marker-only journal (WS57): a clear is unfinished even
      // though no exact leftover path was ever persisted.
      return cleanup.clearPending ? [vaultClearPendingEntry()] : [];
    });
  const saveManifest = manifest =>
    enqueueVaultOperation(() => saveManifestInternal(manifest));
  const syncVault = (favoriteWallpapers, options) =>
    enqueueVaultOperation(() => syncVaultInternal(favoriteWallpapers, options));
  const clearVault = () => enqueueVaultOperation(clearVaultInternal);

  return { loadManifest, loadTombstones, loadCleanup, saveManifest, syncVault, clearVault };
}

const defaultService = createVaultService({
  storage: defaultStorage,
  nativeModule: NativeModules.WallSyncWallpaper,
  platformOS: Platform.OS,
});

export const loadVaultManifest = defaultService.loadManifest;
export const loadVaultCleanup = defaultService.loadCleanup;
export const syncVault = defaultService.syncVault;
export const clearVault = defaultService.clearVault;
