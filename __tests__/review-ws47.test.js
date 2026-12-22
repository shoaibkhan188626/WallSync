/**
 * WS47 (P3): vault retry button disappears after a companion
 * (.backup) deletion failure — manifest empty hid Clear vault
 * though VAULT_CLEAR_PARTIAL said to tap it. Unresolved cleanup
 * is now journaled separately from the manifest, rendered as a
 * targeted retry, and detected after restart (persisted journal
 * + orphan mains listVault reports, e.g. a pre-fix .backup that
 * native recovery healed back to a main).
 */
import {
  createVaultService,
  normalizeVaultCleanup,
  VAULT_CLEANUP_BACKUP_KEY,
  VAULT_CLEANUP_KEY,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';

const entry = (id, downloadedAt = '2026-12-14T00:00:00.000Z') => ({
  id,
  path: `/data/vault/${id}.jpg`,
  fileUri: `file:///data/vault/${id}.jpg`,
  bytes: 1000,
  width: 1080,
  height: 1920,
  downloadedAt,
  sourceUrl: `https://example.com/${id}.jpg`,
});
const fav = id => ({
  id,
  source: {
    provider: 'openverse',
    originalUrl: `https://example.com/${id}.jpg`,
    previewUrl: `https://example.com/${id}.jpg`,
  },
  metadata: { title: id },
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
const journalOf = storage =>
  JSON.parse(storage.map.get(VAULT_CLEANUP_KEY)).data.failures;

describe('WS47 companion-only partial clear', () => {
  test('empty manifest still journals cleanup; restart detects it; targeted retry finishes it', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let backupDeleteFails = true;
    const deleteCalls = [];
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: backupDeleteFails
          ? [{ path: '/data/vault/a.jpg.backup', error: 'locked' }]
          : [],
        complete: !backupDeleteFails,
      }),
      listVault: async () => [],
      deleteVaultEntry: async filePath => {
        deleteCalls.push(filePath);
        if (filePath.endsWith('.backup') && backupDeleteFails) return false;
        return true;
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.message).toMatch(/Retry vault cleanup/);
    // The bug state: manifest empty, but cleanup tracked apart.
    expect(error.manifest).toEqual({});
    expect(error.cleanup).toEqual([
      expect.objectContaining({ path: '/data/vault/a.jpg.backup' }),
    ]);
    expect(error.cleanupPersisted).toBe(true);
    expect(journalOf(storage)).toEqual(error.cleanup);
    expect(storage.map.has(VAULT_CLEANUP_BACKUP_KEY)).toBe(true);

    // Restart: a fresh service over the same storage still sees
    // the pending cleanup even though the manifest is empty and
    // listVault cannot see the companion.
    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadVaultState()).resolves.toEqual({
      manifest: {},
      cleanup: error.cleanup,
    });

    // Retry while still locked: partial again, journal kept.
    const retryError = await restarted.retryCleanup().catch(e => e);
    expect(retryError.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(retryError.cleanup).toEqual([
      expect.objectContaining({ path: '/data/vault/a.jpg.backup' }),
    ]);
    expect(journalOf(storage)).toHaveLength(1);

    // Targeted retry deletes only the tracked path and clears
    // the journal.
    deleteCalls.length = 0;
    backupDeleteFails = false;
    await expect(restarted.retryCleanup()).resolves.toEqual({
      manifest: {},
      cleanup: [],
    });
    expect(deleteCalls).toEqual(['/data/vault/a.jpg.backup']);
    expect(journalOf(storage)).toEqual([]);
    await expect(restarted.loadVaultState()).resolves.toEqual({
      manifest: {},
      cleanup: [],
    });
  });

  test('clear-all retry also clears the journal', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let fails = true;
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: fails
          ? [{ path: '/data/vault/a.jpg.backup', error: 'locked' }]
          : [{ path: '/data/vault/a.jpg.backup', error: 'locked' }],
        complete: false,
      }),
      listVault: async () => [],
      deleteVaultEntry: async () => !fails,
    };
    const svc = createVaultService({ storage, nativeModule });
    await expect(svc.clearVault()).rejects.toMatchObject({
      code: 'VAULT_CLEAR_PARTIAL',
    });
    expect(journalOf(storage)).toHaveLength(1);
    fails = false;
    await expect(svc.clearVault()).resolves.toEqual({});
    expect(journalOf(storage)).toEqual([]);
  });

  test('no native module + journal pending + empty manifest stays partial, never claimed cleared', async () => {
    const storage = fakeStorage({
      [VAULT_CLEANUP_KEY]: envelope({
        failures: [
          {
            id: null,
            path: '/data/vault/a.jpg.backup',
            message: 'locked',
            failedAt: '2026-12-22T00:00:00.000Z',
          },
        ],
        updatedAt: '2026-12-22T00:00:00.000Z',
      }),
    });
    const svc = createVaultService({ storage, nativeModule: null });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.cleanup).toEqual([
      expect.objectContaining({ path: '/data/vault/a.jpg.backup' }),
    ]);
    expect(journalOf(storage)).toHaveLength(1);
    await expect(svc.retryCleanup()).rejects.toMatchObject({
      code: 'VAULT_CLEAR_PARTIAL',
    });
    expect(journalOf(storage)).toHaveLength(1);
  });

  test('main-file remainder is in both manifest and journal; retry removes entry + journal', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a'), b: entry('b') }),
    });
    let bFails = true;
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: [{ path: '/data/vault/b.jpg', error: 'locked' }],
        complete: false,
      }),
      listVault: async () => [{ path: '/data/vault/b.jpg', bytes: 5 }],
      deleteVaultEntry: async filePath =>
        !(filePath.endsWith('b.jpg') && bFails),
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(Object.keys(error.manifest)).toEqual(['b']);
    expect(error.cleanup).toEqual([
      expect.objectContaining({ id: 'b', path: '/data/vault/b.jpg' }),
    ]);

    bFails = false;
    nativeModule.listVault = async () => [];
    await expect(svc.retryCleanup()).resolves.toEqual({
      manifest: {},
      cleanup: [],
    });
    expect(journalOf(storage)).toEqual([]);
    const tombstones = await svc.loadTombstones();
    expect(tombstones.b).toBeTruthy();
  });
});

describe('WS47 restart detection without a journal (pre-fix leftover)', () => {
  test('orphan main listVault reports is detected, journaled, and survives a later listing failure', async () => {
    // Pre-fix state: clear deleted the main, .backup survived,
    // manifest saved empty. On restart native recovery heals
    // the .backup back to a main, so listVault reports a path
    // no manifest entry claims.
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ b: entry('b') }),
    });
    let listingFails = false;
    const deleteCalls = [];
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({ deleted: [], failed: [], complete: true }),
      listVault: async () => {
        if (listingFails) throw new Error('listing down');
        return [
          { path: '/data/vault/a.jpg', bytes: 5 },
          { path: '/data/vault/b.jpg', bytes: 5 },
        ];
      },
      deleteVaultEntry: async filePath => {
        deleteCalls.push(filePath);
        return true;
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const state = await svc.loadVaultState();
    expect(Object.keys(state.manifest)).toEqual(['b']);
    expect(state.cleanup).toEqual([
      expect.objectContaining({ path: '/data/vault/a.jpg' }),
    ]);
    expect(journalOf(storage)).toHaveLength(1);

    listingFails = true;
    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadCleanup()).resolves.toEqual([
      expect.objectContaining({ path: '/data/vault/a.jpg' }),
    ]);

    // Targeted retry removes the orphan only; b stays vaulted.
    const result = await restarted.retryCleanup();
    expect(deleteCalls).toEqual(['/data/vault/a.jpg']);
    expect(Object.keys(result.manifest)).toEqual(['b']);
    expect(result.cleanup).toEqual([]);
  });

  test('unreadable cleanup journal is unavailable, never "no cleanup pending"', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({}),
    });
    const realGet = storage.getItem;
    storage.getItem = async key => {
      if (key.startsWith(VAULT_CLEANUP_KEY)) {
        throw new Error('storage down');
      }
      return realGet(key);
    };
    const svc = createVaultService({ storage, nativeModule: null });
    await expect(svc.loadVaultState()).rejects.toMatchObject({
      code: 'VAULT_STORAGE_UNAVAILABLE',
    });
  });
});

describe('WS47 stale journal cannot delete a re-download', () => {
  test('entry downloaded after the failure supersedes the journal entry', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({
        a: entry('a', '2026-12-23T00:00:00.000Z'),
      }),
      [VAULT_CLEANUP_KEY]: envelope({
        failures: [
          {
            id: null,
            path: '/data/vault/a.jpg.backup',
            message: 'locked',
            failedAt: '2026-12-22T00:00:00.000Z',
          },
        ],
        updatedAt: '2026-12-22T00:00:00.000Z',
      }),
    });
    const deleteCalls = [];
    const svc = createVaultService({
      storage,
      nativeModule: {
        downloadToVault: async () => ({}),
        listVault: async () => [{ path: '/data/vault/a.jpg', bytes: 5 }],
        deleteVaultEntry: async filePath => {
          deleteCalls.push(filePath);
          return true;
        },
      },
    });
    const state = await svc.loadVaultState();
    expect(state.cleanup).toEqual([]);
    await expect(svc.retryCleanup()).resolves.toMatchObject({
      cleanup: [],
    });
    expect(deleteCalls).toEqual([]);
  });

  test('sync re-download supersedes and clears the journal', async () => {
    const storage = fakeStorage({
      [VAULT_CLEANUP_KEY]: envelope({
        failures: [
          {
            id: null,
            path: '/data/vault/a.jpg.backup',
            message: 'locked',
            failedAt: '2026-12-22T00:00:00.000Z',
          },
        ],
        updatedAt: '2026-12-22T00:00:00.000Z',
      }),
    });
    const svc = createVaultService({
      storage,
      nativeModule: {
        downloadToVault: async id => ({
          path: `/data/vault/${id}.jpg`,
          fileUri: `file:///data/vault/${id}.jpg`,
          bytes: 10,
          width: 1080,
          height: 1920,
        }),
        listVault: async () => [],
        deleteVaultEntry: async () => true,
        clearVault: async () => ({ deleted: [], failed: [], complete: true }),
      },
    });
    const result = await svc.syncVault([fav('a')]);
    expect(result.downloaded).toBe(1);
    expect(result.cleanup).toEqual([]);
    expect(journalOf(storage)).toEqual([]);
  });
});

describe('WS47 normalizeVaultCleanup', () => {
  test('dedupes by path, defaults message, drops malformed', () => {
    expect(
      normalizeVaultCleanup({
        failures: [
          { path: '/data/vault/a.jpg.backup' },
          { path: '/data/vault/a.jpg.backup', message: 'again' },
          { path: 42 },
          null,
          {
            id: 'b',
            path: '/data/vault/b.jpg',
            message: 'locked',
            failedAt: 'nope',
          },
        ],
      }),
    ).toEqual([
      {
        id: null,
        path: '/data/vault/a.jpg.backup',
        message: 'Delete failed',
        failedAt: null,
      },
      { id: 'b', path: '/data/vault/b.jpg', message: 'locked', failedAt: null },
    ]);
    expect(normalizeVaultCleanup(null)).toEqual([]);
    expect(normalizeVaultCleanup({})).toEqual([]);
  });
});
