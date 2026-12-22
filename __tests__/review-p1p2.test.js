/**
 * ChatGPT/Claude review P1/P2 fixes: vault replacement atomicity
 * and zero-dimension handling, rotation failure-record cap.
 * Search relevance is backend-authoritative since iteration 2
 * (WS-11, see review-iteration2.test.js); partial/contract cases
 * live in partial-response.test.js against the shared fixture.
 */
import fs from 'fs';
import path from 'path';
import { apiRequest } from '../src/services/apiClient';
import {
  fetchPhotographerWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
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

describe('backend-authoritative search (WS-11)', () => {
  beforeEach(() => apiRequest.mockReset());

  test('multilingual query is sent to backend and its items kept verbatim', async () => {
    for (const query of ['पहाड़ झील', 'निसर्ग पाऊस', 'پہاڑ جھیل', 'گل', 'zz qq']) {
      apiRequest.mockResolvedValue({
        data: [item('a', 'Concert wall')],
        meta: { page: 1, pageSize: 20, count: 1, hasMore: true },
      });
      const r = await searchRemoteWallpapers({ query });
      expect(r.items.map(i => i.id)).toEqual(['a']);
      expect(r.meta.hasMore).toBe(true);
      const url = apiRequest.mock.calls.at(-1)[0];
      expect(new URLSearchParams(url.split('?')[1]).get('q')).toBe(query);
    }
  });

  test('no-token query no longer discards backend items or hasMore', async () => {
    for (const query of ['wallpaper hd', '!!!', 'x', '']) {
      apiRequest.mockResolvedValue({
        data: [item('a', 'Mountain lake')],
        meta: { page: 1, pageSize: 20, count: 1, hasMore: true },
      });
      const r = await searchRemoteWallpapers({ query, category: 'nature' });
      expect(r.items.map(i => i.id)).toEqual(['a']);
      expect(r.meta.hasMore).toBe(true);
      expect(r.fetchFailed).toBe(false);
    }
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
