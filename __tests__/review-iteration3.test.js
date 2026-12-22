/**
 * Review iteration 3, frontend WS24/WS25 + backend continuation
 * cursor client. P0 Unsplash download tracking untouched.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { apiRequest } from '../src/services/apiClient';
import {
  fetchDiscoverWallpapers,
  fetchPhotographerWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
import { usePaginatedFeed } from '../src/hooks/usePaginatedFeed';
import { resolveEmptyFeedState } from '../src/utils/feedState';
import {
  resolveFeedContinuation,
  resolveHasMore,
} from '../src/utils/pagination';
import {
  createVaultService,
  VAULT_MANIFEST_BACKUP_KEY,
  VAULT_MANIFEST_KEY,
  VAULT_TOMBSTONES_KEY,
} from '../src/services/vaultService';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = id => ({
  id,
  source: { provider: 'openverse', photographer: 'Someone' },
  metadata: { title: id, tags: [], categories: [] },
});
const paramsOfCall = call => new URLSearchParams(call[0].split('?')[1]);

describe('cursor client: api layer', () => {
  beforeEach(() => apiRequest.mockReset());

  // Representative page sizes (contract min/default/max): a
  // deadline-cut short first page must still continue via cursor
  // until exhausted, with page always sent as the fallback.
  test.each([6, 20, 40])(
    'cursor walk at pageSize %i completes without gaps or duplicates',
    async pageSize => {
      const total = pageSize * 2 + 3;
      const all = Array.from({ length: total }, (_, i) => item(`w${i}`));
      apiRequest.mockImplementation(async url => {
        const params = new URLSearchParams(url.split('?')[1]);
        expect(params.get('pageSize')).toBe(String(pageSize));
        expect(params.get('page')).toBeTruthy();
        const cursor = params.get('cursor');
        const offset = cursor ? Number(cursor.replace('cur-', '')) : 0;
        // First page is deadline-cut to half size.
        const limit = offset === 0 ? Math.ceil(pageSize / 2) : pageSize;
        const slice = all.slice(offset, offset + limit);
        const next = offset + slice.length;
        const exhausted = next >= total;
        return {
          data: slice,
          meta: {
            page: Number(params.get('page')),
            pageSize,
            count: slice.length,
            hasMore: !exhausted,
            nextCursor: exhausted ? null : `cur-${next}`,
            stopReason: exhausted
              ? 'exhausted'
              : offset === 0
              ? 'deadline'
              : 'budget',
          },
        };
      });

      const seen = [];
      let cursor = null;
      let page = 1;
      for (;;) {
        const r = await fetchDiscoverWallpapers({
          category: 'nature',
          page,
          pageSize,
          cursor,
        });
        seen.push(...r.items.map(i => i.id));
        cursor = r.cursor;
        if (!r.meta.hasMore) {
          expect(r.stopReason).toBe('exhausted');
          expect(cursor).toBeNull();
          break;
        }
        expect(cursor).toBeTruthy();
        page += 1;
        expect(page).toBeLessThan(10);
      }
      expect(seen).toEqual(all.map(i => i.id));
      expect(new Set(seen).size).toBe(total);
      // First call had no cursor; later calls sent the stored one.
      expect(paramsOfCall(apiRequest.mock.calls[0]).get('cursor')).toBeNull();
      expect(paramsOfCall(apiRequest.mock.calls[1]).get('cursor')).toBe(
        `cur-${Math.ceil(pageSize / 2)}`,
      );
    },
  );

  test('meta.cursor spelling accepted; search sends cursor + page fallback', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: { page: 1, pageSize: 20, hasMore: true, cursor: 'abc123' },
    });
    const first = await searchRemoteWallpapers({ query: 'lake' });
    expect(first.cursor).toBe('abc123');
    expect(first.nextCursor).toBe('abc123');
    await searchRemoteWallpapers({
      query: 'lake',
      page: 2,
      cursor: first.cursor,
    });
    const params = paramsOfCall(apiRequest.mock.calls.at(-1));
    expect(params.get('cursor')).toBe('abc123');
    expect(params.get('page')).toBe('2');
  });

  test('old backend without cursor: no cursor param, page fallback only', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: { page: 2, pageSize: 20, hasMore: true },
    });
    const r = await fetchDiscoverWallpapers({ page: 2 });
    expect(r.cursor).toBeNull();
    expect(r.stopReason).toBeNull();
    expect(paramsOfCall(apiRequest.mock.calls.at(-1)).get('cursor')).toBeNull();
    expect(paramsOfCall(apiRequest.mock.calls.at(-1)).get('page')).toBe('2');
  });

  // Backend contract fixtures supersede the iteration-3 reading:
  // depth-limit is a per-request bound resumable via cursor;
  // exhausted and cursor-too-large are the terminal stops.
  test('terminal stopReasons clear cursor and hasMore; depth-limit resumes', async () => {
    for (const stopReason of ['exhausted', 'cursor-too-large']) {
      apiRequest.mockResolvedValue({
        data: [item('a')],
        meta: {
          page: 3,
          pageSize: 20,
          hasMore: true,
          nextCursor: 'should-not-replay',
          stopReason,
        },
      });
      const r = await fetchDiscoverWallpapers({ page: 3, cursor: 'prev' });
      expect(r.cursor).toBeNull();
      expect(r.meta.hasMore).toBe(false);
      expect(r.stopReason).toBe(stopReason);
      expect(
        resolveHasMore({ meta: r.meta, items: r.items, pageSize: 20, page: 3 }),
      ).toBe(false);
    }
  });

  test('depth-limit page keeps cursor and hasMore (fixture semantics)', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: {
        page: 1,
        pageSize: 20,
        hasMore: true,
        nextCursor: 'resume-me',
        stopReason: 'depth-limit',
      },
    });
    const r = await fetchDiscoverWallpapers({});
    expect(r.cursor).toBe('resume-me');
    expect(r.meta.hasMore).toBe(true);
    expect(r.cursorError).toBeNull();
  });

  test('deadline/budget empty page is partial-empty with continuation', async () => {
    for (const stopReason of ['deadline', 'budget']) {
      apiRequest.mockResolvedValue({
        data: [],
        meta: {
          page: 1,
          pageSize: 20,
          hasMore: false,
          nextCursor: 'continue-me',
          stopReason,
        },
      });
      const r = await searchRemoteWallpapers({ query: 'lake' });
      expect(r.partial).toBe(true);
      expect(r.fetchFailed).toBe(true);
      expect(r.cursor).toBe('continue-me');
      expect(r.warning).toBeTruthy();
      // Cursor alone proves hasMore for the continuation.
      expect(
        resolveFeedContinuation({
          meta: r.meta,
          items: r.items,
          pageSize: 20,
          page: 1,
          partial: r.partial,
        }),
      ).toMatchObject({
        hasMore: true,
        cursor: 'continue-me',
        retryable: true,
      });
    }
  });

  test('photographer feed carries cursor; depth-limit resumes via cursor', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: {
        page: 1,
        pageSize: 20,
        hasMore: true,
        nextCursor: 'creator-cur',
        stopReason: 'budget',
      },
    });
    const first = await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
    });
    expect(first.cursor).toBe('creator-cur');
    expect(first.hasMore).toBe(true);

    apiRequest.mockResolvedValue({
      data: [item('b')],
      meta: {
        page: 2,
        pageSize: 20,
        hasMore: true,
        nextCursor: 'creator-cur-2',
        stopReason: 'depth-limit',
      },
    });
    const second = await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
      page: 2,
      cursor: first.cursor,
    });
    expect(paramsOfCall(apiRequest.mock.calls.at(-1)).get('cursor')).toBe(
      'creator-cur',
    );
    expect(second.hasMore).toBe(true);
    expect(second.cursor).toBe('creator-cur-2');
  });
});

function harness(options) {
  const ref = {};
  function Probe() {
    ref.feed = usePaginatedFeed(options);
    return null;
  }
  act(() => {
    TestRenderer.create(<Probe />);
  });
  return ref;
}
const feedPage = (ids, extra = {}) => ({
  items: ids.map(id => ({ id })),
  meta: { hasMore: true },
  fetchFailed: false,
  isOfflineFallback: false,
  ...extra,
});

describe('cursor client: usePaginatedFeed', () => {
  test.each([6, 20, 40])(
    'short cursor page at pageSize %i keeps hasMore and appends deduped',
    async pageSize => {
      const ref = harness({ pageSize });
      const sentCursors = [];
      const firstIds = Array.from(
        { length: Math.ceil(pageSize / 2) },
        (_, i) => `w${i}`,
      );
      await act(async () => {
        await ref.feed.loadPage({
          fetchPage: async (_page, { cursor }) => {
            sentCursors.push(cursor);
            return feedPage(firstIds, {
              meta: {
                hasMore: false,
                nextCursor: 'cur-1',
                stopReason: 'deadline',
              },
            });
          },
        });
      });
      expect(sentCursors).toEqual([null]);
      expect(ref.feed.hasMore).toBe(true);
      expect(ref.feed.cursor).toBe('cur-1');
      expect(ref.feed.stopReason).toBe('deadline');

      // Overlapping page (provider offsets shifted) + duplicate
      // inside the page: dedupe by id.
      const overlap = [firstIds.at(-1), 'next-1', 'next-1', 'next-2'];
      await act(async () => {
        await ref.feed.loadPage({
          targetPage: 2,
          replace: false,
          fetchPage: async (_page, { cursor }) => {
            sentCursors.push(cursor);
            return feedPage(overlap, {
              meta: {
                hasMore: false,
                nextCursor: null,
                stopReason: 'exhausted',
              },
            });
          },
        });
      });
      expect(sentCursors).toEqual([null, 'cur-1']);
      expect(ref.feed.items.map(i => i.id)).toEqual([
        ...firstIds,
        'next-1',
        'next-2',
      ]);
      expect(ref.feed.hasMore).toBe(false);
      expect(ref.feed.cursor).toBeNull();
      expect(ref.feed.stopReason).toBe('exhausted');
    },
  );

  test('replace (query/filter/category change) resets cursor; clear too', async () => {
    const ref = harness();
    const sent = [];
    const load = (replace, ids, cursor) =>
      act(async () => {
        await ref.feed.loadPage({
          targetPage: replace ? 1 : 2,
          replace,
          fetchPage: async (_page, { cursor: sentCursor }) => {
            sent.push(sentCursor);
            return feedPage(ids, {
              meta: { hasMore: true, nextCursor: cursor },
            });
          },
        });
      });
    await load(true, ['a'], 'cur-a');
    await load(false, ['b'], 'cur-b');
    // New selection: replace must not replay cur-b.
    await load(true, ['x'], 'cur-x');
    expect(sent).toEqual([null, 'cur-a', null]);
    expect(ref.feed.cursor).toBe('cur-x');
    act(() => ref.feed.clear());
    expect(ref.feed.cursor).toBeNull();
    expect(ref.feed.stopReason).toBeNull();
  });

  test('failed append preserves cursor for retry; depth-limit keeps walk', async () => {
    const ref = harness();
    await act(async () => {
      await ref.feed.loadPage({
        fetchPage: async () =>
          feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
      });
    });
    const sent = [];
    await act(async () => {
      await ref.feed.loadPage({
        targetPage: 2,
        replace: false,
        fetchPage: async (_page, { cursor }) => {
          sent.push(cursor);
          return feedPage([], {
            fetchFailed: true,
            warning: 'down',
            meta: { hasMore: false },
          });
        },
      });
    });
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.loadMoreError).toBe('down');

    await act(async () => {
      await ref.feed.loadPage({
        targetPage: 2,
        replace: false,
        fetchPage: async (_page, { cursor }) => {
          sent.push(cursor);
          return feedPage(['b'], {
            meta: {
              hasMore: true,
              nextCursor: 'cur-2',
              stopReason: 'depth-limit',
            },
          });
        },
      });
    });
    expect(sent).toEqual(['cur-1', 'cur-1']);
    expect(ref.feed.items.map(i => i.id)).toEqual(['a', 'b']);
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.cursor).toBe('cur-2');
    expect(ref.feed.stopReason).toBe('depth-limit');
  });

  test('screens pass the hook cursor to the api (wiring)', () => {
    const read = rel =>
      fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    for (const rel of [
      'src/features/discover/screens/DiscoverScreen.jsx',
      'src/features/search/screens/SearchScreen.jsx',
      'src/features/photographer/screens/PhotographerScreen.jsx',
    ]) {
      expect(read(rel)).toContain('cursor: requestCursor');
    }
    expect(read('src/features/discover/screens/DiscoverScreen.jsx')).toContain(
      'stopReason,',
    );
    expect(read('src/features/search/screens/SearchScreen.jsx')).toContain(
      'stopReason,',
    );
  });
});

describe('stopReason feedState', () => {
  test('exhausted: genuine no-matches, no retry/load-more', () => {
    const state = resolveEmptyFeedState({
      hasFilter: true,
      hasMore: true,
      cursor: 'stale',
      stopReason: 'exhausted',
    });
    expect(state.kind).toBe('no-matches');
    expect(state.showRetry).toBe(false);
    expect(state.showLoadMore).toBe(false);
  });

  test('depth-limit with cursor: continuable, retry + load-more', () => {
    const state = resolveEmptyFeedState({
      hasFilter: true,
      hasMore: true,
      cursor: 'resume-me',
      stopReason: 'depth-limit',
    });
    expect(state.showRetry).toBe(true);
    expect(state.showLoadMore).toBe(true);
  });

  test('depth-limit with no continuation: limit copy, no load-more', () => {
    const state = resolveEmptyFeedState({
      hasFilter: true,
      hasMore: false,
      cursor: null,
      stopReason: 'depth-limit',
    });
    expect(state.kind).toBe('depth-limit');
    expect(state.showRetry).toBe(false);
    expect(state.showLoadMore).toBe(false);
  });

  test.each(['deadline', 'budget'])(
    '%s: retry and cursor load-more offered',
    stopReason => {
      const state = resolveEmptyFeedState({
        hasFilter: true,
        partial: true,
        fetchFailed: true,
        hasMore: true,
        cursor: 'cur',
        stopReason,
      });
      expect(state.showRetry).toBe(true);
      expect(state.showLoadMore).toBe(true);
      expect(state.stopReason).toBe(stopReason);
    },
  );
});

// --- WS24 vault tombstones -------------------------------------------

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
const fav = id => ({
  id,
  source: {
    provider: 'openverse',
    originalUrl: `https://example.com/${id}.jpg`,
  },
});
const envelope = data => JSON.stringify({ v: 1, data });

function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  const control = { failGet: new Set(), failSet: new Set() };
  return {
    map,
    control,
    getItem: async k => {
      if (control.failGet.has(k)) throw new Error('storage unavailable');
      return map.get(k) ?? null;
    },
    setItem: async (k, v) => {
      if (control.failSet.has(k)) throw new Error('storage unavailable');
      map.set(k, v);
    },
  };
}
const nativeStub = (overrides = {}) => ({
  listVault: async () => [],
  downloadToVault: async id => ({
    path: `/data/vault/${id}.jpg`,
    fileUri: `file:///data/vault/${id}.jpg`,
    bytes: 1000,
    width: 1080,
    height: 1920,
  }),
  deleteVaultEntry: async () => true,
  clearVault: async () => {},
  ...overrides,
});
const NOW = '2026-12-22T00:00:00.000Z';

describe('WS24 vault tombstones / transient storage', () => {
  test('prune journals tombstone before native delete; stale backup cannot resurrect', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ gone: entry('gone') }),
    });
    let journaledAtDelete = false;
    const nativeModule = nativeStub({
      listVault: async () => [{ path: '/data/vault/gone.jpg', bytes: 5 }],
      deleteVaultEntry: async () => {
        const journal = JSON.parse(
          storage.map.get(VAULT_TOMBSTONES_KEY) || '{"data":{}}',
        ).data;
        journaledAtDelete = Boolean(journal.gone);
        return true;
      },
    });
    const svc = createVaultService({ storage, nativeModule, now: () => NOW });
    const result = await svc.syncVault([]);
    expect(journaledAtDelete).toBe(true);
    expect(result.pruned).toBe(1);
    expect(result.manifest).toEqual({});

    // Stale manifest + backup restored (corruption recovery):
    // the tombstone still filters the deleted entry out.
    storage.map.set(VAULT_MANIFEST_KEY, envelope({ gone: entry('gone') }));
    storage.map.set(
      VAULT_MANIFEST_BACKUP_KEY,
      envelope({ gone: entry('gone') }),
    );
    await expect(svc.loadManifest()).resolves.toEqual({});
    // And reconciliation prunes the reappeared file again instead
    // of treating it as a usable vault copy.
    const again = await svc.syncVault([]);
    expect(again.manifest).toEqual({});
    expect(again.pruned).toBe(1);
  });

  test('clear journals before native clear; stale manifest cannot resurrect', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a'), b: entry('b') }),
    });
    let journaledAtClear = false;
    const nativeModule = nativeStub({
      clearVault: async () => {
        const journal = JSON.parse(
          storage.map.get(VAULT_TOMBSTONES_KEY) || '{"data":{}}',
        ).data;
        journaledAtClear = Boolean(journal.a && journal.b);
      },
    });
    const svc = createVaultService({ storage, nativeModule, now: () => NOW });
    await expect(svc.clearVault()).resolves.toEqual({});
    expect(journaledAtClear).toBe(true);
    storage.map.set(
      VAULT_MANIFEST_KEY,
      envelope({ a: entry('a'), b: entry('b') }),
    );
    await expect(svc.loadManifest()).resolves.toEqual({});
  });

  test('transient primary failure: backup shown, mutations refused, nothing overwritten', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
      [VAULT_MANIFEST_BACKUP_KEY]: envelope({ a: entry('a') }),
    });
    storage.control.failGet.add(VAULT_MANIFEST_KEY);
    const deleted = [];
    const svc = createVaultService({
      storage,
      nativeModule: nativeStub({
        listVault: async () => [{ path: '/data/vault/a.jpg', bytes: 5 }],
        deleteVaultEntry: async p => deleted.push(p),
      }),
      now: () => NOW,
    });
    // Degraded read still serves the backup for display…
    await expect(svc.loadManifest()).resolves.toEqual({ a: entry('a') });
    // …but sync/save refuse rather than treating it as empty or
    // overwriting the unseen primary.
    await expect(svc.syncVault([])).rejects.toMatchObject({
      code: 'VAULT_STORAGE_UNAVAILABLE',
    });
    await expect(svc.saveManifest({})).rejects.toMatchObject({
      code: 'VAULT_STORAGE_UNAVAILABLE',
    });
    expect(deleted).toEqual([]);
    expect(JSON.parse(storage.map.get(VAULT_MANIFEST_KEY)).data).toEqual({
      a: entry('a'),
    });
  });

  test('transient failure with no usable backup is not empty', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    storage.control.failGet.add(VAULT_MANIFEST_KEY);
    storage.control.failGet.add(VAULT_MANIFEST_BACKUP_KEY);
    const svc = createVaultService({ storage, nativeModule: nativeStub() });
    await expect(svc.loadManifest()).rejects.toMatchObject({
      code: 'VAULT_STORAGE_UNAVAILABLE',
    });
  });

  test('journal persist failure aborts prune/clear before native deletion', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ gone: entry('gone') }),
    });
    storage.control.failSet.add(VAULT_TOMBSTONES_KEY);
    storage.control.failSet.add(`${VAULT_TOMBSTONES_KEY}.backup`);
    const calls = [];
    const svc = createVaultService({
      storage,
      nativeModule: nativeStub({
        listVault: async () => [{ path: '/data/vault/gone.jpg', bytes: 5 }],
        deleteVaultEntry: async () => calls.push('delete'),
        clearVault: async () => calls.push('clear'),
      }),
      now: () => NOW,
    });
    await expect(svc.syncVault([])).rejects.toThrow();
    await expect(svc.clearVault()).rejects.toThrow();
    expect(calls).toEqual([]);
    // Entry is still there once storage recovers.
    storage.control.failSet.clear();
    await expect(svc.loadManifest()).resolves.toEqual({
      gone: entry('gone'),
    });
  });

  test('failed native prune rolls tombstone back and retains entry', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ stuck: entry('stuck') }),
    });
    const svc = createVaultService({
      storage,
      nativeModule: nativeStub({
        listVault: async () => [{ path: '/data/vault/stuck.jpg', bytes: 5 }],
        deleteVaultEntry: async () => false,
      }),
      now: () => NOW,
    });
    const result = await svc.syncVault([]);
    expect(result.pruneFailed).toBe(1);
    expect(Object.keys(result.manifest)).toEqual(['stuck']);
    await expect(svc.loadManifest()).resolves.toMatchObject({
      stuck: entry('stuck'),
    });
    await expect(svc.loadTombstones()).resolves.toEqual({});
  });

  test('intentional re-add after deletion downloads fresh and clears tombstone', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let clock = NOW;
    const svc = createVaultService({
      storage,
      nativeModule: nativeStub({
        listVault: async () => [{ path: '/data/vault/a.jpg', bytes: 5 }],
      }),
      now: () => clock,
    });
    await svc.syncVault([]);
    await expect(svc.loadManifest()).resolves.toEqual({});
    clock = '2026-12-23T00:00:00.000Z';
    const result = await svc.syncVault([fav('a')]);
    expect(result.downloaded).toBe(1);
    expect(result.manifest.a.downloadedAt).toBe(clock);
    await expect(svc.loadTombstones()).resolves.toEqual({});
    await expect(svc.loadManifest()).resolves.toMatchObject({
      a: { downloadedAt: clock },
    });
  });

  test('saveManifest removal journals deletion against stale backup', async () => {
    const storage = fakeStorage();
    const svc = createVaultService({
      storage,
      nativeModule: nativeStub(),
      now: () => NOW,
    });
    await svc.saveManifest({ a: entry('a') });
    await svc.saveManifest({});
    storage.map.set(VAULT_MANIFEST_KEY, envelope({ a: entry('a') }));
    storage.map.set(VAULT_MANIFEST_BACKUP_KEY, envelope({ a: entry('a') }));
    await expect(svc.loadManifest()).resolves.toEqual({});
  });
});

describe('WS25 native backup recovery wiring', () => {
  // No Kotlin compile in this environment; pin the recovery
  // contract in source like the screen-wiring tests above.
  const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const engine = read(
    'android/app/src/main/java/com/wallsync/wallpaper/WallpaperEngine.kt',
  );
  const module_ = read(
    'android/app/src/main/java/com/wallsync/wallpaper/WallSyncWallpaperModule.kt',
  );

  test('recovery runs on init and before listing', () => {
    expect(module_).toContain('WallpaperEngine.recoverVaultFiles');
    expect(engine).toContain('fun recoverVaultFiles');
    expect(engine).toContain('recoverVaultFilesLocked(context)');
  });

  test('.backup restore validates, cleans temp, handles renameTo failure', () => {
    expect(engine).toContain('.backup');
    expect(engine).toContain('restoreVaultBackup');
    expect(engine).toContain('isValidVaultFile');
    expect(engine).toContain('moveFileReplacing');
    expect(engine).toContain('quarantineVaultFile');
    expect(engine).toContain('".tmp-"');
  });

  test('prune/clear remove .backup companions so deletes cannot resurrect', () => {
    expect(engine).toContain('f.name.endsWith(".backup")');
    expect(engine).toContain('companions');
  });
});
