/**
 * ChatGPT/Claude review P1/P2 fixes: non-Latin search tokens,
 * gibberish/no-token empty state, vault replacement atomicity and
 * zero-dimension handling, rotation failure-record cap.
 * (Partial/contract cases live in partial-response.test.js against
 * the shared backend fixture.)
 */
import fs from 'fs';
import path from 'path';
import { apiRequest } from '../src/services/apiClient';
import {
  fetchPhotographerWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
import {
  filterRelevantSearchResults,
  queryTokens,
} from '../src/utils/searchRelevance';
import {
  hasInvalidVaultDimensions,
  isVerifiedVaultDownload,
  planVaultSync,
} from '../src/utils/vault';
import { createVaultService } from '../src/services/vaultService';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = (id, title, tags = []) => ({
  id,
  source: {
    provider: 'openverse',
    photographer: 'Someone',
    previewUrl: 'https://x/p.jpg',
    originalUrl: 'https://x/o.jpg',
  },
  metadata: { title, tags, categories: [] },
});

describe('non-Latin search tokens', () => {
  beforeEach(() => apiRequest.mockReset());

  test('Hindi, Marathi and Urdu queries produce tokens', () => {
    expect(queryTokens('पहाड़ झील')).toEqual(['पहाड़', 'झील']);
    expect(queryTokens('निसर्ग पाऊस')).toEqual(['निसर्ग', 'पाऊस']);
    expect(queryTokens('پہاڑ جھیل')).toEqual(['پہاڑ', 'جھیل']);
    // Two-letter tokens survive (short Urdu word, Latin gibberish).
    expect(queryTokens('گل')).toEqual(['گل']);
    expect(queryTokens('zz qq')).toEqual(['zz', 'qq']);
  });

  test('non-Latin query matches non-Latin metadata, drops fuzzy fallbacks', () => {
    const items = [
      item('a', 'पहाड़ पर सूर्योदय'),
      item('b', 'Concert wall'),
      item('c', 'نيسرگ', ['پہاڑ']),
    ];
    expect(
      filterRelevantSearchResults(items, 'पहाड़').map(i => i.id),
    ).toEqual(['a']);
    expect(
      filterRelevantSearchResults(items, 'پہاڑ').map(i => i.id),
    ).toEqual(['c']);
    expect(
      filterRelevantSearchResults([item('d', 'निसर्ग दृश्य')], 'निसर्ग'),
    ).toHaveLength(1);
  });

  test('non-Latin query with no matching metadata empties, not fallback', async () => {
    // Regression: [^a-z0-9] tokenisation dropped every Hindi
    // token, so the guard kept provider fuzzy fallbacks.
    apiRequest.mockResolvedValue({
      data: [item('a', 'Concert wall'), item('b', 'El Greco portrait')],
      meta: { page: 1, pageSize: 20, count: 2, hasMore: true },
    });
    const r = await searchRemoteWallpapers({ query: 'पहाड़' });
    expect(r.items).toEqual([]);
    expect(r.fetchFailed).toBe(false);
    expect(r.meta.hasMore).toBe(true);
  });

  test('gibberish zz qq empties instead of keeping fallbacks', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a', 'Concert wall')],
      meta: { page: 1, pageSize: 20, count: 1, hasMore: true },
    });
    const r = await searchRemoteWallpapers({ query: 'zz qq' });
    expect(r.items).toEqual([]);
    expect(r.fetchFailed).toBe(false);
  });

  test('no-token query is a terminal empty state, hasMore discarded', async () => {
    for (const query of ['wallpaper hd', '!!!', 'x']) {
      apiRequest.mockResolvedValue({
        data: [item('a', 'Mountain lake')],
        meta: { page: 1, pageSize: 20, count: 1, hasMore: true },
      });
      const r = await searchRemoteWallpapers({ query });
      expect(r.items).toEqual([]);
      expect(r.meta.hasMore).toBe(false);
      expect(r.fetchFailed).toBe(false);
    }
    expect(filterRelevantSearchResults([item('a', 'Lake')], 'the wallpaper')).toEqual([]);
    // Empty query text (category-only search) is not judged.
    expect(filterRelevantSearchResults([item('a', 'Lake')], '')).toHaveLength(1);
  });
});

describe('photographer partial-empty', () => {
  beforeEach(() => apiRequest.mockReset());

  test('empty partial creator page is fetch-failed, hasMore preserved', async () => {
    apiRequest.mockResolvedValue({
      data: {
        items: [],
        page: 1,
        pageSize: 20,
        hasMore: true,
        partial: true,
        providerWarnings: [{ provider: 'nasa', message: 'timed out' }],
        photographer: { provider: 'nasa', id: 'nasa', name: 'NASA' },
      },
      meta: { page: 1, pageSize: 20, hasMore: true, partial: true },
    });
    const r = await fetchPhotographerWallpapers({ provider: 'nasa', id: 'nasa' });
    expect(r.fetchFailed).toBe(true);
    expect(r.partial).toBe(true);
    expect(r.hasMore).toBe(true);
    expect(r.serviceUnavailable).toBe(false);
    expect(r.warning).toMatch(/did not respond/i);
  });
});

describe('vault replacement atomicity / invalid dimensions', () => {
  const fav = (id, url = `https://example.com/${id}.jpg`) => ({
    id,
    source: { provider: 'openverse', originalUrl: url, previewUrl: url },
    metadata: { title: id },
  });
  const entry = (id, extra = {}) => ({
    id,
    path: `/data/vault/${id}.jpg`,
    fileUri: `file:///data/vault/${id}.jpg`,
    bytes: 1000,
    width: 1080,
    height: 1920,
    downloadedAt: '2026-12-14T00:00:00.000Z',
    sourceUrl: `https://example.com/${id}.jpg`,
    ...extra,
  });
  const fakeStorage = seed => {
    const map = new Map(Object.entries(seed || {}));
    return {
      getItem: async k => map.get(k) ?? null,
      setItem: async (k, v) => map.set(k, v),
    };
  };

  test('zero on either axis (or zero bytes) is invalid', () => {
    expect(hasInvalidVaultDimensions({ width: 0, height: 1920, bytes: 10 })).toBe(true);
    expect(hasInvalidVaultDimensions({ width: 1080, height: 0, bytes: 10 })).toBe(true);
    expect(hasInvalidVaultDimensions({ width: 1080, height: 1920, bytes: 0 })).toBe(true);
    expect(hasInvalidVaultDimensions({ width: 1080, height: 1920, bytes: 10 })).toBe(false);
    // Legacy listing without dimension fields: unknown, not invalid.
    expect(hasInvalidVaultDimensions({ path: '/v/a.jpg' })).toBe(false);
    expect(isVerifiedVaultDownload({
      path: '/v/a.jpg', fileUri: 'file:///v/a.jpg', bytes: 10, width: 0, height: 1920,
    })).toBe(false);
    expect(isVerifiedVaultDownload({
      path: '/v/a.jpg', fileUri: 'file:///v/a.jpg', bytes: 10, width: 1080, height: 1920,
    })).toBe(true);
  });

  test('present-but-undecodable vault file plans as missing, re-downloads', () => {
    const plan = planVaultSync({
      favoriteWallpapers: [fav('a'), fav('b')],
      manifest: { a: entry('a'), b: entry('b') },
      nativeFiles: [
        { path: '/data/vault/a.jpg', bytes: 1000, width: 0, height: 0 },
        { path: '/data/vault/b.jpg', bytes: 1000, width: 1080, height: 1920 },
      ],
      sourceUrlFor: i => i.source.originalUrl,
    });
    expect(plan.alreadyOffline).toEqual(['b']);
    expect(plan.toDownload.map(i => i.id)).toEqual(['a']);
    expect(plan.missingIds).toEqual(['a']);
  });

  test('zero-dimension replacement fails and preserves the previous entry', async () => {
    const storage = fakeStorage({
      '@wallsync/vault_manifest_v1': JSON.stringify({ a: entry('a') }),
    });
    const service = createVaultService({
      storage,
      nativeModule: {
        listVault: async () => [
          { path: '/data/vault/a.jpg', bytes: 1000, width: 1080, height: 1920 },
        ],
        // Source changed, so a replacement download runs; native
        // reports an undecodable file (zero width).
        downloadToVault: async id => ({
          path: `/data/vault/${id}.jpg`,
          fileUri: `file:///data/vault/${id}.jpg`,
          bytes: 500,
          width: 0,
          height: 1920,
        }),
        deleteVaultEntry: async () => true,
      },
    });
    const r = await service.syncVault([fav('a', 'https://example.com/new-a.jpg')]);
    expect(r.downloaded).toBe(0);
    expect(r.failed.map(f => f.id)).toEqual(['a']);
    // Previous good entry (old source, verified dimensions) intact.
    expect(r.manifest.a.sourceUrl).toBe('https://example.com/a.jpg');
    expect(r.manifest.a.width).toBe(1080);
    expect(r.manifest.a.height).toBe(1920);
    expect(r.manifest.a.bytes).toBe(1000);
  });

  test('listing with one zero axis does not overwrite the recorded pair', async () => {
    const storage = fakeStorage({
      '@wallsync/vault_manifest_v1': JSON.stringify({ a: entry('a') }),
    });
    const service = createVaultService({
      storage,
      nativeModule: {
        listVault: async () => [
          { path: '/data/vault/a.jpg', bytes: 1000, width: 720, height: 0 },
        ],
        downloadToVault: async () => { throw new Error('HTTP 404'); },
        deleteVaultEntry: async () => true,
      },
    });
    const r = await service.syncVault([fav('a')]);
    // Undecodable file queued a re-download, which failed, so no
    // dangling entry remains.
    expect(r.failed.map(f => f.id)).toEqual(['a']);
    expect(r.manifest).toEqual({});
  });
});

describe('rotation failure-record cap (native source contract)', () => {
  // No Kotlin test harness in this repo; pin the retention cap in
  // source so it cannot silently regress to unbounded growth.
  const worker = fs.readFileSync(
    path.join(
      __dirname,
      '..',
      'android/app/src/main/java/com/wallsync/wallpaper/WallpaperRotationWorker.kt',
    ),
    'utf8',
  );
  const engine = fs.readFileSync(
    path.join(
      __dirname,
      '..',
      'android/app/src/main/java/com/wallsync/wallpaper/WallpaperEngine.kt',
    ),
    'utf8',
  );

  test('failure records capped at 7 days / 200, pruned on read and write', () => {
    expect(worker).toContain('FAILURE_RETENTION_MS = 7L * 24 * 60 * 60 * 1000');
    expect(worker).toContain('MAX_FAILURE_RECORDS = 200');
    expect(worker).toContain('pruneFailures(out, nowMs)');
    expect(worker).toContain('pruneFailures(failures, nowMs)');
  });

  test('vault replacement verifies dimensions before rename, no copy-overwrite', () => {
    expect(engine).toContain('verified.width <= 0 || verified.height <= 0');
    expect(engine).not.toContain('copyTo(target, overwrite = true)');
    expect(engine).toContain('!f.name.contains(".tmp-")');
  });
});
