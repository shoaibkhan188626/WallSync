/**
 * WS47: companion-file (.backup) clear failure must stay
 * retryable even though the manifest empties — unresolved paths
 * are journaled, survive a service restart, and clear on retry.
 */
import fs from 'fs';
import path from 'path';
import {
  createVaultService,
  VAULT_CLEANUP_BACKUP_KEY,
  VAULT_CLEANUP_KEY,
  VAULT_CLEAR_PENDING_PATH,
  VAULT_MANIFEST_BACKUP_KEY,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';

const entry = id => ({
  id,
  path: `/data/vault/${id}.jpg`,
  fileUri: `file:///data/vault/${id}.jpg`,
  bytes: 1000,
  width: 1080,
  height: 1920,
  downloadedAt: '2026-12-14T00:00:00.000Z',
  sourceUrl: `https://example.com/${id}.jpg`,
});
const envelope = data => JSON.stringify({ v: 1, data });
function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: async k => map.get(k) ?? null,
    setItem: async (k, v) => map.set(k, v),
  };
}

describe('WS47 vault cleanup retry', () => {
  test('companion-only failure: manifest empties but cleanup journal keeps retry, restart sees it, retry clears it', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let backupDeletable = false;
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: [
          { path: '/data/vault/a.jpg.backup', error: 'locked' },
        ],
        complete: false,
      }),
      listVault: async () => [],
      deleteVaultEntry: async target => {
        if (target.endsWith('.backup')) return backupDeletable;
        return true;
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.manifest).toEqual({});
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg.backup',
    ]);
    expect(error.message).toMatch(/Retry vault cleanup/);
    await expect(svc.loadManifest()).resolves.toEqual({});
    await expect(svc.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg.backup' },
    ]);

    // Simulated app restart: a fresh service over the same
    // storage still sees the journaled leftover.
    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg.backup' },
    ]);

    backupDeletable = true;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  // Native double: main file deletes, companion .backup only
  // deletes once state.backupDeletable flips.
  function companionNative(state) {
    return {
      downloadToVault: async () => ({}),
      clearVault: async () => {
        state.clearCalls += 1;
        return state.backupDeletable
          ? {
              deleted: ['/data/vault/a.jpg', '/data/vault/a.jpg.backup'],
              failed: [],
              complete: true,
            }
          : {
              deleted: ['/data/vault/a.jpg'],
              failed: [{ path: '/data/vault/a.jpg.backup', error: 'locked' }],
              complete: false,
            };
      },
      listVault: async () => [],
      deleteVaultEntry: async target =>
        target.endsWith('.backup') ? state.backupDeletable : true,
    };
  }

  test('WS52: saveCleanup failure after clear does not commit empty manifest; restart still sees retry', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    // Allow the write-ahead candidate journal (backup + primary),
    // then fail every later cleanup-journal write: the exact
    // post-clear saveCleanup(failures) cannot persist.
    let cleanupWrites = 0;
    let failCleanupAfter = 2;
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (k === VAULT_CLEANUP_KEY || k === VAULT_CLEANUP_BACKUP_KEY) {
          cleanupWrites += 1;
          if (cleanupWrites > failCleanupAfter) {
            throw new Error('storage down');
          }
        }
        return base.setItem(k, v);
      },
    };
    const state = { backupDeletable: false, clearCalls: 0 };
    const svc = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.cleanupJournalPersisted).toBe(false);
    expect(error.message).toMatch(/could not be saved/);
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg.backup',
    ]);
    // The empty manifest was NOT committed over the journal
    // failure: the raw entry is still stored.
    expect(JSON.parse(base.map.get(VAULT_MANIFEST_KEY)).data.a).toBeTruthy();

    // Simulated restart: visible manifest is empty (tombstoned)
    // but the write-ahead journal keeps the retry visible instead
    // of the companion becoming invisible/unretryable.
    const restarted = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    await expect(restarted.loadManifest()).resolves.toEqual({});
    const pending = await restarted.loadCleanup();
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.map(f => f.path)).toContain('/data/vault/a.jpg');

    // Storage recovers and the companion unlocks: retry finishes.
    failCleanupAfter = Infinity;
    state.backupDeletable = true;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  test('WS52: journal primary write failure still recovers exact failures from newer .backup after restart', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    // Fail only the cleanup PRIMARY from its second write on: the
    // post-clear journal lands in .backup (written first) but not
    // the primary, which still holds the write-ahead candidates.
    let primaryWrites = 0;
    let failPrimaryAfter = 1;
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (k === VAULT_CLEANUP_KEY) {
          primaryWrites += 1;
          if (primaryWrites > failPrimaryAfter) {
            throw new Error('primary write failed');
          }
        }
        return base.setItem(k, v);
      },
    };
    const state = { backupDeletable: false, clearCalls: 0 };
    const svc = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.cleanupJournalPersisted).toBe(false);

    const restarted = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    // WS56/WS57 union: the primary still holds the write-ahead
    // candidates with clearPending, the backup the exact failure;
    // a pending marker in either copy keeps both retryable
    // (deleting the already-gone main file is a native no-op).
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg' },
      { path: '/data/vault/a.jpg.backup' },
    ]);

    failPrimaryAfter = Infinity;
    state.backupDeletable = true;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  test('WS52: cleanup journal unavailable up front aborts clear before any deletion', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (k === VAULT_CLEANUP_KEY || k === VAULT_CLEANUP_BACKUP_KEY) {
          throw new Error('storage down');
        }
        return base.setItem(k, v);
      },
    };
    const state = { backupDeletable: false, clearCalls: 0 };
    const svc = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_STORAGE_UNAVAILABLE');
    expect(state.clearCalls).toBe(0);

    const restarted = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    await expect(restarted.loadManifest()).resolves.toMatchObject({
      a: { path: '/data/vault/a.jpg' },
    });
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  test('WS53: cleanup journal load failure rejects instead of collapsing to empty', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const storage = {
      map: base.map,
      getItem: async k => {
        if (k === VAULT_CLEANUP_KEY || k === VAULT_CLEANUP_BACKUP_KEY) {
          throw new Error('read failed');
        }
        return base.getItem(k);
      },
      setItem: base.setItem,
    };
    const svc = createVaultService({
      storage,
      nativeModule: companionNative({ backupDeletable: true, clearCalls: 0 }),
    });
    await expect(svc.loadCleanup()).rejects.toMatchObject({
      code: 'VAULT_STORAGE_UNAVAILABLE',
    });
  });

  test('WS56: saveCleanup([]) failure after a proven-complete clear still commits the empty manifest and surfaces a coded retry', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    // Allow the write-ahead candidate journal (backup + primary),
    // then fail every later cleanup-journal write: the success-path
    // saveCleanup([]) cannot clear the journal even though native
    // deletion proved complete.
    let cleanupWrites = 0;
    let failCleanupAfter = 2;
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (k === VAULT_CLEANUP_KEY || k === VAULT_CLEANUP_BACKUP_KEY) {
          cleanupWrites += 1;
          if (cleanupWrites > failCleanupAfter) {
            throw new Error('storage down');
          }
        }
        return base.setItem(k, v);
      },
    };
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg', '/data/vault/a.jpg.backup'],
        failed: [],
        complete: true,
      }),
      listVault: async () => [],
      deleteVaultEntry: async () => true,
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    // Not a raw storage error: the panel only reacts to coded
    // errors, so an uncoded throw left it showing the deleted
    // entry with no cleanupPending and no explanation.
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.cleanupJournalPersisted).toBe(false);
    expect(error.manifest).toEqual({});
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg',
    ]);
    expect(error.message).toMatch(/Retry vault cleanup/);
    // The proven deletion is committed, not held hostage by the
    // journal-clear failure.
    expect(JSON.parse(base.map.get(VAULT_MANIFEST_KEY)).data).toEqual({});

    // Simulated restart: empty manifest, candidate journal still
    // visible so the retry button survives.
    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadManifest()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg' },
    ]);

    // Storage recovers: retry finishes and clears the journal.
    failCleanupAfter = Infinity;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });


  test('WS56: journal-clear primary write failure keeps clearPending durable after restart', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    // Fail only the cleanup PRIMARY from its second write on.
    // The success-path saveCleanup([]) then lands an empty,
    // clearPending=false journal in the .backup mirror (written
    // first) while the primary still holds the pending journal:
    // newer-backup-wins alone would read that as no cleanup
    // pending and the retry would vanish after a restart.
    let primaryWrites = 0;
    let failPrimaryAfter = 1;
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (k === VAULT_CLEANUP_KEY) {
          primaryWrites += 1;
          if (primaryWrites > failPrimaryAfter) {
            throw new Error('primary write failed');
          }
        }
        return base.setItem(k, v);
      },
    };
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg', '/data/vault/a.jpg.backup'],
        failed: [],
        complete: true,
      }),
      listVault: async () => [],
      deleteVaultEntry: async () => true,
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.cleanupJournalPersisted).toBe(false);
    expect(error.manifest).toEqual({});
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg',
    ]);
    expect(JSON.parse(base.map.get(VAULT_MANIFEST_KEY)).data).toEqual({});

    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadManifest()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg' },
    ]);

    failPrimaryAfter = Infinity;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
    // Marker cleared in both copies only after the full write.
    expect(
      JSON.parse(base.map.get(VAULT_CLEANUP_KEY)).data.clearPending,
    ).toBe(false);
    expect(
      JSON.parse(base.map.get(VAULT_CLEANUP_BACKUP_KEY)).data.clearPending,
    ).toBe(false);
  });

  test('WS57: empty-manifest clear journals clearPending before native deletion, companion failure survives exact-journal failure', async () => {
    // No manifest entries and no prior journal: previously no
    // write-ahead journal was written at all, so a companion
    // leftover discovered by native clear became invisible if
    // persisting the exact failures then failed.
    const base = fakeStorage();
    let cleanupWrites = 0;
    let failCleanupAfter = 2; // allow the write-ahead marker pair
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (k === VAULT_CLEANUP_KEY || k === VAULT_CLEANUP_BACKUP_KEY) {
          cleanupWrites += 1;
          if (cleanupWrites > failCleanupAfter) {
            throw new Error('storage down');
          }
        }
        return base.setItem(k, v);
      },
    };
    const state = { backupDeletable: false, clearCalls: 0 };
    const svc = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.cleanupJournalPersisted).toBe(false);
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg.backup',
    ]);
    expect(error.message).toMatch(/pending cleanup is still recorded/);

    // Restart: exact leftover path was never persisted, but the
    // durable marker still surfaces the retry.
    const restarted = createVaultService({
      storage,
      nativeModule: companionNative(state),
    });
    await expect(restarted.loadManifest()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: VAULT_CLEAR_PENDING_PATH },
    ]);

    failCleanupAfter = Infinity;
    state.backupDeletable = true;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  test('WS57: manifest commit failure after a proven-complete clear is coded and marker keeps retry after restart', async () => {
    const base = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let failManifestWrites = true;
    const storage = {
      map: base.map,
      getItem: base.getItem,
      setItem: async (k, v) => {
        if (
          failManifestWrites &&
          (k === VAULT_MANIFEST_KEY || k === VAULT_MANIFEST_BACKUP_KEY)
        ) {
          throw new Error('manifest write failed');
        }
        return base.setItem(k, v);
      },
    };
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg', '/data/vault/a.jpg.backup'],
        failed: [],
        complete: true,
      }),
      listVault: async () => [],
      deleteVaultEntry: async () => true,
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.manifest).toEqual({});
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg',
    ]);
    expect(error.message).toMatch(/Retry vault cleanup/);

    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg' },
    ]);

    failManifestWrites = false;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
    expect(JSON.parse(base.map.get(VAULT_MANIFEST_KEY)).data).toEqual({});
  });

  test.each([
    [
      'enumeration error + listing failure',
      async () => ({
        deleted: [],
        failed: [],
        complete: false,
        enumerationError: 'Vault directory could not be listed.',
      }),
    ],
    [
      'structured incomplete + listing failure',
      async () => ({ deleted: [], failed: [], complete: false }),
    ],
    ['legacy clear + listing failure', async () => true],
    [
      'native clear throws + listing failure',
      async () => {
        throw new Error('native boom');
      },
    ],
  ])(
    'WS57: empty-manifest %s is unverified partial, marker survives restart',
    async (_name, failingClear) => {
      const storage = fakeStorage();
      let verified = false;
      const nativeModule = {
        downloadToVault: async () => ({}),
        clearVault: async () =>
          verified
            ? { deleted: [], failed: [], complete: true }
            : failingClear(),
        listVault: async () => {
          if (!verified) throw new Error('unreadable');
          return [];
        },
        deleteVaultEntry: async () => true,
      };
      const svc = createVaultService({ storage, nativeModule });
      const error = await svc.clearVault().catch(e => e);
      // No manifest entry exists to attach the failure to, but an
      // unverified empty result must never report success or clear
      // the durable marker: orphan mains/companions may remain.
      expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
      expect(error.unverified).toBe(true);
      expect(error.manifest).toEqual({});
      expect(error.cleanupPending.map(f => f.path)).toEqual([
        VAULT_CLEAR_PENDING_PATH,
      ]);
      expect(error.message).toMatch(/could not be verified/);
      expect(error.message).toMatch(/Retry vault cleanup/);

      const restarted = createVaultService({ storage, nativeModule });
      await expect(restarted.loadCleanup()).resolves.toMatchObject([
        { path: VAULT_CLEAR_PENDING_PATH },
      ]);

      verified = true;
      await expect(restarted.clearVault()).resolves.toEqual({});
      await expect(restarted.loadCleanup()).resolves.toEqual([]);
    },
  );

  test('WS57: enumeration error preserves marker even when known entries are proven gone', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let verified = false;
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () =>
        verified
          ? {
              deleted: ['/data/vault/a.jpg', '/data/vault/a.jpg.backup'],
              failed: [],
              complete: true,
            }
          : {
              deleted: ['/data/vault/a.jpg'],
              failed: [],
              complete: false,
              enumerationError: 'Vault directory could not be listed.',
            },
      // Listing proves the known main is gone; it cannot prove
      // unknown companion/orphan files are gone.
      listVault: async () => [],
      deleteVaultEntry: async () => true,
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.unverified).toBe(true);
    expect(error.enumerationError).toMatch(/could not be listed/);
    expect(error.manifest).toEqual({});
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      VAULT_CLEAR_PENDING_PATH,
    ]);

    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadManifest()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: VAULT_CLEAR_PENDING_PATH },
    ]);

    verified = true;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  test('panel renders retry from cleanupPending even when stats.count is 0', () => {
    const panel = fs.readFileSync(
      path.join(
        __dirname,
        '..',
        'src/features/vault/components/VaultPanel.jsx',
      ),
      'utf8',
    );
    expect(panel).toContain('cleanupPending.length > 0');
    expect(panel).toContain("'Retry vault cleanup'");
    expect(panel).toContain('loadVaultCleanup');
    expect(panel).toContain('VAULT_CLEAR_PENDING_PATH');
    // WS53: cleanup load errors must not collapse to an empty journal.
    expect(panel).not.toContain('loadVaultCleanup().catch');
  });
});
