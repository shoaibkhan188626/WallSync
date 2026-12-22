/**
 * WS44-46 frontend. P0 Unsplash untouched; Kotlin source-shape only.
 * 44 photographer manual retry refresh=1, ordinary/append omit
 * 45 unverified vault clear preserves manifest/tombstone rollback
 * 46 cursor limit aligns backend 8192
 */
import fs from 'fs';
import path from 'path';
import { apiRequest } from '../src/services/apiClient';
import { fetchPhotographerWallpapers } from '../src/services/wallpaperApi';
import {
  MAX_CURSOR_LENGTH,
  inspectCursor,
  normalizeCursor,
} from '../src/utils/pagination';
import {
  createVaultService,
  normalizeNativeClearResult,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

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
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('WS44 photographer refresh', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 20, hasMore: false },
    });
  });
  const lastUrl = () => apiRequest.mock.calls.at(-1)[0];

  test('refresh=1 only manual replace, ordinary/append omit', async () => {
    await fetchPhotographerWallpapers({ provider: 'nasa', id: 'nasa' });
    expect(lastUrl()).not.toContain('refresh=');
    await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
      refresh: true,
    });
    expect(lastUrl()).toContain('refresh=1');
    await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
      page: 2,
      cursor: 'cur-1',
      refresh: true,
    });
    expect(lastUrl()).toContain('cursor=cur-1');
    expect(lastUrl()).not.toContain('refresh=');
  });

  test('screen initial ordinary, manual retries refresh, appends do not', () => {
    const screen = read(
      'src/features/photographer/screens/PhotographerScreen.jsx',
    );
    expect(screen).toContain('loadPage(1, true);');
    expect(screen).toContain('refresh: refresh && replace');
    expect(screen.match(/loadPage\(1, true, true\)/g)).toHaveLength(5);
    expect(screen).toContain('loadPage(page + 1, false)');
    expect(screen).not.toContain('loadPage(page + 1, false, true)');
  });
});

describe('WS45 unverified vault clearing', () => {
  test.each([
    ['legacy true', async () => true],
    [
      'empty structured incomplete',
      async () => ({ deleted: [], failed: [], complete: false }),
    ],
    [
      'enumeration error',
      async () => ({
        deleted: [],
        failed: [],
        complete: false,
        enumerationError: 'Vault directory could not be listed.',
      }),
    ],
  ])('%s + listing failure preserves entry and rolls back tombstone', async (_name, clearVault) => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault,
      listVault: async () => {
        throw new Error('unreadable');
      },
      deleteVaultEntry: async () => false,
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.unverified).toBe(true);
    expect(Object.keys(error.manifest)).toEqual(['a']);
    await expect(svc.loadManifest()).resolves.toMatchObject({
      a: expect.objectContaining({ id: 'a' }),
    });
    await expect(svc.loadTombstones()).resolves.toEqual({});
  });

  test('per-entry delete can verify legacy clear despite listing failure', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const svc = createVaultService({
      storage,
      nativeModule: {
        downloadToVault: async () => ({}),
        clearVault: async () => true,
        listVault: async () => {
          throw new Error('unreadable');
        },
        deleteVaultEntry: async () => true,
      },
    });
    await expect(svc.clearVault()).resolves.toEqual({});
    await expect(svc.loadManifest()).resolves.toEqual({});
  });

  test('normalize distinguishes verified empty from unverified empty', () => {
    expect(
      normalizeNativeClearResult({ deleted: [], failed: [], complete: true }),
    ).toMatchObject({ complete: true, enumerationError: null });
    expect(
      normalizeNativeClearResult({ deleted: [], failed: [], complete: false }),
    ).toMatchObject({ complete: false });
    expect(
      normalizeNativeClearResult({
        deleted: [],
        failed: [],
        complete: true,
        enumerationError: 'unreadable',
      }),
    ).toMatchObject({ complete: false, enumerationError: 'unreadable' });
  });

  test('Kotlin shared enumeration distinguishes absent vs unreadable', () => {
    const engine = read(
      'android/app/src/main/java/com/wallsync/wallpaper/WallpaperEngine.kt',
    );
    const module = read(
      'android/app/src/main/java/com/wallsync/wallpaper/WallSyncWallpaperModule.kt',
    );
    expect(engine).toContain('private fun enumerateVaultFiles');
    expect(engine).toContain('if (!dir.exists()) return emptyList()');
    expect(engine).toContain('VAULT_UNREADABLE');
    expect(engine).toContain('enumerateVaultFiles(dir)');
    expect(engine).not.toContain('dir.listFiles()?.toList() ?: emptyList()');
    expect(engine).not.toContain('?: emptyList()\n      }\n    }\n  }\n\n  /** Deletes a file');
    expect(module).toContain('"enumerationError"');
  });
});

describe('WS46 cursor limit contract', () => {
  test('8192 accepted, 8193 explicit oversized', () => {
    expect(MAX_CURSOR_LENGTH).toBe(8192);
    expect(normalizeCursor('x'.repeat(8192))).toHaveLength(8192);
    expect(normalizeCursor('x'.repeat(8193))).toBeNull();
    expect(inspectCursor('x'.repeat(8193))).toMatchObject({
      status: 'oversized',
      length: 8193,
    });
    const fixture = JSON.parse(
      read('__tests__/fixtures/contract/oversized-cursor-error.json'),
    );
    expect(JSON.stringify(fixture)).toContain('8192');
  });
});
