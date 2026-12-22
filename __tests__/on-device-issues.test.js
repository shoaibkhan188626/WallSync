import { apiRequest } from '../src/services/apiClient';
import { searchRemoteWallpapers } from '../src/services/wallpaperApi';
import { resolveHasMore } from '../src/utils/pagination';
import { filterRelevantSearchResults } from '../src/utils/searchRelevance';
import { vaultOriginalUrl, normalizeVaultManifest } from '../src/utils/vault';
import { createVaultService } from '../src/services/vaultService';
import { appendHistory } from '../src/utils/history';
import { buildSnapshotItems } from '../src/utils/automation';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = (id, title, tags = []) => ({
  id,
  source: { provider: 'openverse', photographer: 'Someone', previewUrl: 'https://x/p.jpg', originalUrl: 'https://x/o.jpg' },
  metadata: { title, tags, categories: [] },
});

describe('on-device issues', () => {
  beforeEach(() => apiRequest.mockReset());

  test('gibberish search returns empty, not unrelated fallback', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a', 'Concert wall'), item('b', 'El Greco portrait')],
      meta: { hasMore: true },
    });
    const r = await searchRemoteWallpapers({ query: 'zzqxwkj nonexistent subject 12345' });
    expect(r.items).toEqual([]);
    // Backend hasMore is preserved through the relevance guard:
    // a later page may hold relevant items.
    expect(r.meta.hasMore).toBe(true);
    expect(r.fetchFailed).toBe(false);
  });

  test('relevant search results survive the guard', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a', 'Mountain lake at dawn'), item('b', 'Concert wall')],
      meta: { hasMore: false },
    });
    const r = await searchRemoteWallpapers({ query: 'mountain lake' });
    expect(r.items.map(i => i.id)).toEqual(['a']);
    expect(filterRelevantSearchResults([item('c', 'x', ['lake'])], 'lake')).toHaveLength(1);
    // Regression: substring "subject" in ARTIC tag "Christian subjects"
    expect(filterRelevantSearchResults([item('d', 'Assumption', ['Christian subjects'])], 'zzqxwkj nonexistent subject 12345')).toHaveLength(0);
  });

  test('partial short page still hasMore so feed can continue', () => {
    expect(resolveHasMore({ meta: { hasMore: false }, items: [1,2,3,4,5,6,7,8], pageSize: 20, page: 1, partial: true })).toBe(true);
    expect(resolveHasMore({ meta: { hasMore: false }, items: [1], pageSize: 20, page: 1, partial: false })).toBe(false);
    expect(resolveHasMore({ meta: { hasMore: false }, items: [], pageSize: 20, page: 1, partial: true })).toBe(false);
  });

  test('vault never stores a preview thumbnail as original', async () => {
    expect(vaultOriginalUrl({ source: { previewUrl: 'https://x/thumb.jpg' } })).toBeNull();
    const map = new Map();
    const service = createVaultService({
      storage: { getItem: async k => map.get(k) ?? null, setItem: async (k, v) => map.set(k, v) },
      nativeModule: {
        downloadToVault: async () => { throw new Error('should not be called'); },
        listVault: async () => [],
        deleteVaultEntry: async () => true,
      },
    });
    const r = await service.syncVault([
      { id: 'thumb-only', source: { previewUrl: 'https://x/thumb.jpg' }, metadata: {} },
    ]);
    expect(r.downloaded).toBe(0);
    expect(r.failed.map(f => f.id)).toEqual(['thumb-only']);
  });

  test('vault manifest records verified dimensions', async () => {
    const map = new Map();
    const service = createVaultService({
      storage: { getItem: async k => map.get(k) ?? null, setItem: async (k, v) => map.set(k, v) },
      nativeModule: {
        downloadToVault: async id => ({ path: `/v/${id}.jpg`, fileUri: `file:///v/${id}.jpg`, bytes: 570000, width: 1600, height: 2400 }),
        listVault: async () => [],
        deleteVaultEntry: async () => true,
      },
    });
    const r = await service.syncVault([item('a', 'A')]);
    expect(r.manifest.a.width).toBe(1600);
    expect(r.manifest.a.height).toBe(2400);
    expect(normalizeVaultManifest(r.manifest).a.width).toBe(1600);
  });

  test('undo reapply inherits title/provider from prior entry', () => {
    const titled = appendHistory([], {
      url: 'https://x/o.jpg', title: 'Misty Fjord', provider: 'unsplash',
      wallpaperId: 'unsplash_1', target: 'both', appliedAt: 1000, origin: 'rotation',
    });
    const manual = appendHistory(titled, {
      url: 'https://x/other.jpg', title: 'Other', target: 'home', appliedAt: 2000,
    });
    const undone = appendHistory(manual, {
      url: 'https://x/o.jpg', target: 'both', appliedAt: 3000, origin: 'rotation',
    });
    expect(undone[0].title).toBe('Misty Fjord');
    expect(undone[0].provider).toBe('unsplash');
    expect(undone[0].wallpaperId).toBe('unsplash_1');
  });

  test('automation snapshot carries title identity for native history', () => {
    const items = buildSnapshotItems(
      { sourceType: 'favourites' },
      { favoriteWallpapers: [item('a', 'Misty Fjord')] },
    );
    expect(items[0].title).toBe('Misty Fjord');
    expect(items[0].wallpaperId).toBe('a');
    expect(items[0].previewUrl).toBe('https://x/p.jpg');
  });
});
