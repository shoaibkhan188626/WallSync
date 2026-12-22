/**
 * Review iteration 2, frontend parts of WS-11..WS-19.
 * T01-T15 (frontend-applicable): backend-authoritative relevance,
 * partial-empty Load More continuity, providersAttempted/
 * providersFailed array contract, vault backup recovery.
 * P0 Unsplash download tracking is untouched by design.
 */
import fs from 'fs';
import path from 'path';
import { apiRequest } from '../src/services/apiClient';
import {
  classifyPartialResponse,
  fetchDiscoverWallpapers,
  fetchPhotographerWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
import { resolveEmptyFeedState } from '../src/utils/feedState';
import {
  createVaultService,
  VAULT_MANIFEST_BACKUP_KEY,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';
import fixture from './fixtures/backend-feed-meta.json';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = (id, title) => ({
  id,
  source: { provider: 'openverse', photographer: 'Someone' },
  metadata: { title, tags: [], categories: [] },
});
const paramsOf = () =>
  new URLSearchParams(apiRequest.mock.calls.at(-1)[0].split('?')[1]);
const emptyState = r =>
  resolveEmptyFeedState({
    fetchFailed: r.fetchFailed,
    hasFilter: true,
    partial: r.partial,
    serviceUnavailable: r.serviceUnavailable,
    hasMore: r.meta?.hasMore ?? r.hasMore,
    page: r.meta?.page ?? r.page ?? 1,
    maxPage: 100,
  });

describe('WS-11 backend-authoritative relevance', () => {
  beforeEach(() => apiRequest.mockReset());

  test('T01 backend items preserved verbatim (no duplicate frontend filter)', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a', 'Concert wall'), item('b', 'El Greco portrait')],
      meta: { page: 1, pageSize: 20, count: 2, hasMore: true },
    });
    const r = await searchRemoteWallpapers({ query: 'mountain lake' });
    expect(r.items.map(i => i.id)).toEqual(['a', 'b']);
    expect(r.meta.count).toBe(2);
    expect(r.meta.hasMore).toBe(true);
  });

  test('T02 multilingual query reaches backend intact, items kept', async () => {
    for (const query of ['पहाड़ झील', 'निसर्ग पाऊस', 'پہاڑ جھیل']) {
      apiRequest.mockResolvedValue({
        data: [item('a', 'Sunrise')],
        meta: { page: 1, pageSize: 20, count: 1, hasMore: false },
      });
      const r = await searchRemoteWallpapers({ query });
      expect(paramsOf().get('q')).toBe(query);
      expect(r.items).toHaveLength(1);
    }
  });

  test('T03 category/filter search continuity: params + page preserved', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a', 'Forest')],
      meta: { page: 2, pageSize: 20, count: 1, hasMore: true },
    });
    const r = await searchRemoteWallpapers({
      query: '',
      category: 'nature',
      provider: 'nasa',
      tone: 'amoled',
      color: 'green',
      page: 2,
    });
    const params = paramsOf();
    expect(params.get('category')).toBe('nature');
    expect(params.get('provider')).toBe('nasa');
    expect(params.get('tone')).toBe('amoled');
    expect(params.get('color')).toBe('green');
    expect(params.get('page')).toBe('2');
    expect(r.items).toHaveLength(1);
    expect(r.meta.hasMore).toBe(true);
  });

  test('T04 no-token/gibberish query: backend decides, hasMore not discarded', async () => {
    for (const query of ['wallpaper hd', '!!!', 'zz qq']) {
      apiRequest.mockResolvedValue({
        data: [],
        meta: { page: 1, pageSize: 20, count: 0, hasMore: true },
      });
      const r = await searchRemoteWallpapers({ query });
      expect(r.items).toEqual([]);
      expect(r.meta.hasMore).toBe(true);
      expect(r.fetchFailed).toBe(false);
      expect(emptyState(r).showLoadMore).toBe(true);
    }
  });
});

describe('partial-empty Load More continuity', () => {
  beforeEach(() => apiRequest.mockReset());

  test('T05 partial-empty preserves hasMore and offers Load More + Retry', async () => {
    apiRequest.mockResolvedValue(fixture.arrays.someProvidersFailedArrays);
    const r = await searchRemoteWallpapers({ query: 'lake' });
    expect(r.fetchFailed).toBe(true);
    expect(r.meta.hasMore).toBe(true);
    const state = emptyState(r);
    expect(state.kind).toBe('partial-empty');
    expect(state.showRetry).toBe(true);
    expect(state.showLoadMore).toBe(true);
  });

  test('T06 partial with results is usable, warning shown, hasMore preserved', async () => {
    apiRequest.mockResolvedValue(fixture.arrays.partialWithResultsArrays);
    const r = await fetchDiscoverWallpapers({});
    expect(r.items).toHaveLength(1);
    expect(r.fetchFailed).toBe(false);
    expect(r.partial).toBe(true);
    expect(r.warning).toMatch(/incomplete/i);
    expect(r.meta.hasMore).toBe(true);
  });
});

describe('providersAttempted/providersFailed array contract', () => {
  beforeEach(() => apiRequest.mockReset());

  test('T07 arrays all failed: counts, lists, service-unavailable', async () => {
    apiRequest.mockResolvedValue(fixture.arrays.allProvidersFailedArrays);
    const r = await fetchDiscoverWallpapers({});
    expect(r.providersAttempted).toBe(2);
    expect(r.providersFailed).toBe(2);
    expect(r.providersAttemptedList).toEqual(['nasa', 'wikimedia']);
    expect(r.providersFailedList).toEqual(['nasa', 'wikimedia']);
    expect(r.allProvidersFailed).toBe(true);
    expect(r.serviceUnavailable).toBe(true);
    expect(r.meta.hasMore).toBe(true);
    expect(emptyState(r).kind).toBe('service-unavailable');
    // WS34: complete failure is not progress — backend hasMore is
    // preserved in meta, but Load More past an unanswered page is
    // not offered; Retry only.
    expect(emptyState(r).showLoadMore).toBe(false);
  });

  test('T08 arrays some failed: partial-empty, not service-unavailable', async () => {
    apiRequest.mockResolvedValue(fixture.arrays.someProvidersFailedArrays);
    const r = await fetchDiscoverWallpapers({});
    expect(r.providersAttempted).toBe(4);
    expect(r.providersFailed).toBe(1);
    expect(r.allProvidersFailed).toBe(false);
    expect(r.serviceUnavailable).toBe(false);
    expect(emptyState(r).kind).toBe('partial-empty');
  });

  test('T09 empty failed array is complete; non-empty failed implies partial', async () => {
    apiRequest.mockResolvedValue(fixture.arrays.completeArrays);
    const complete = await fetchDiscoverWallpapers({});
    expect(complete.partial).toBe(false);
    expect(complete.providersAttempted).toBe(2);
    expect(complete.providersFailed).toBe(0);
    expect(complete.fetchFailed).toBe(false);

    apiRequest.mockResolvedValue(fixture.arrays.failedArrayImpliesPartial);
    const partial = await fetchDiscoverWallpapers({});
    expect(partial.partial).toBe(true);
    expect(partial.fetchFailed).toBe(true);
    expect(partial.allProvidersFailed).toBe(false);
  });

  test('T10 numeric counts, dedupe/object entries, photographer envelope arrays', async () => {
    const numeric = classifyPartialResponse({
      data: [],
      meta: { partial: true, providersAttempted: 2, providersFailed: 2 },
    });
    expect(numeric.allProvidersFailed).toBe(true);
    expect(numeric.providersAttemptedList).toBeNull();

    const messy = classifyPartialResponse({
      data: [],
      meta: {
        providersAttempted: ['NASA', 'nasa', { provider: 'Wikimedia' }, ''],
        providersFailed: [{ provider: 'nasa' }, 'nasa', 'not-attempted'],
      },
    });
    expect(messy.providersAttempted).toBe(2);
    expect(messy.providersAttemptedList).toEqual(['nasa', 'wikimedia']);
    // Stray failed id does not prove all attempted providers failed.
    expect(messy.allProvidersFailed).toBe(false);

    apiRequest.mockResolvedValue({
      data: {
        items: [],
        page: 1,
        pageSize: 20,
        hasMore: true,
        partial: true,
        providersAttempted: ['nasa'],
        providersFailed: ['nasa'],
        photographer: { provider: 'nasa', id: 'nasa', name: 'NASA' },
      },
      meta: { page: 1, pageSize: 20, hasMore: true, partial: true },
    });
    const creator = await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
    });
    expect(creator.providersAttempted).toBe(1);
    expect(creator.providersFailedList).toEqual(['nasa']);
    expect(creator.allProvidersFailed).toBe(true);
    expect(creator.serviceUnavailable).toBe(true);
    expect(creator.hasMore).toBe(true);
  });
});

describe('vault backup recovery', () => {
  const entry = {
    id: 'a',
    path: '/data/vault/a.jpg',
    fileUri: 'file:///data/vault/a.jpg',
    bytes: 1000,
    width: 1080,
    height: 1920,
    downloadedAt: '2026-12-14T00:00:00.000Z',
    sourceUrl: 'https://example.com/a.jpg',
  };
  const fakeStorage = seed => {
    const map = new Map(Object.entries(seed || {}));
    return {
      map,
      getItem: async k => map.get(k) ?? null,
      setItem: async (k, v) => map.set(k, v),
    };
  };
  const envelope = data => JSON.stringify({ v: 1, data });

  test('T11 corrupt primary restored from backup, quarantined, primary healed', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: '{broken',
      [VAULT_MANIFEST_BACKUP_KEY]: envelope({ a: entry }),
    });
    const svc = createVaultService({ storage });
    await expect(svc.loadManifest()).resolves.toEqual({ a: entry });
    expect(storage.map.get(`${VAULT_MANIFEST_KEY}.quarantine`)).toBe('{broken');
    expect(JSON.parse(storage.map.get(VAULT_MANIFEST_KEY))).toEqual({
      v: 1,
      data: { a: entry },
    });
  });

  test('T12 missing primary restored from backup', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_BACKUP_KEY]: envelope({ a: entry }),
    });
    const svc = createVaultService({ storage });
    await expect(svc.loadManifest()).resolves.toEqual({ a: entry });
    expect(JSON.parse(storage.map.get(VAULT_MANIFEST_KEY)).data).toEqual({
      a: entry,
    });
  });

  test('T13 save writes backup; clear updates it; valid primary beats stale backup', async () => {
    const storage = fakeStorage();
    const svc = createVaultService({ storage });
    await svc.saveManifest({ a: entry });
    expect(JSON.parse(storage.map.get(VAULT_MANIFEST_BACKUP_KEY)).data).toEqual({
      a: entry,
    });
    await svc.clearVault();
    expect(JSON.parse(storage.map.get(VAULT_MANIFEST_BACKUP_KEY)).data).toEqual({});
    // Deliberately cleared primary is not resurrected from backup.
    await expect(svc.loadManifest()).resolves.toEqual({});

    const stale = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({}),
      [VAULT_MANIFEST_BACKUP_KEY]: envelope({ a: entry }),
    });
    await expect(
      createVaultService({ storage: stale }).loadManifest(),
    ).resolves.toEqual({});
  });

  test('T14 both corrupt returns empty quarantined; valid primary ignores corrupt backup', async () => {
    const both = fakeStorage({
      [VAULT_MANIFEST_KEY]: 'not-json',
      [VAULT_MANIFEST_BACKUP_KEY]: 'also-not-json',
    });
    await expect(
      createVaultService({ storage: both }).loadManifest(),
    ).resolves.toEqual({});
    expect(both.map.get(`${VAULT_MANIFEST_KEY}.quarantine`)).toBe('not-json');
    expect(both.map.get(`${VAULT_MANIFEST_BACKUP_KEY}.quarantine`)).toBe(
      'also-not-json',
    );

    const primaryOk = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry }),
      [VAULT_MANIFEST_BACKUP_KEY]: 'garbage',
    });
    await expect(
      createVaultService({ storage: primaryOk }).loadManifest(),
    ).resolves.toEqual({ a: entry });
  });
});

describe('empty-state Load More gating + screen wiring', () => {
  test('T15 showLoadMore gated on hasMore and page ceiling; screens offer it', () => {
    const base = { fetchFailed: true, partial: true, hasFilter: true };
    expect(resolveEmptyFeedState({ ...base, hasMore: true, page: 1 }).showLoadMore).toBe(true);
    expect(resolveEmptyFeedState({ ...base, hasMore: false, page: 1 }).showLoadMore).toBe(false);
    expect(
      resolveEmptyFeedState({ ...base, hasMore: true, page: 100, maxPage: 100 })
        .showLoadMore,
    ).toBe(false);
    expect(resolveEmptyFeedState({ hasFilter: true }).showLoadMore).toBe(false);

    // No component-render harness for screens; pin the wiring so
    // partial-empty cannot regress to Retry-only on any feed.
    const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const search = read('src/features/search/screens/SearchScreen.jsx');
    const discover = read('src/features/discover/screens/DiscoverScreen.jsx');
    const photographer = read(
      'src/features/photographer/screens/PhotographerScreen.jsx',
    );
    expect(search).toContain('emptyState.showLoadMore');
    expect(search).not.toContain('!fetchFailed && hasMore');
    expect(discover).toContain('emptyState.showLoadMore');
    expect(photographer).toContain("'Load more results'");
    expect(photographer).toContain('Boolean(result.hasMore || result.cursor)');
    // Duplicate frontend relevance filter stays deleted.
    expect(fs.existsSync(path.join(__dirname, '..', 'src/utils/searchRelevance.js'))).toBe(false);
    expect(read('src/services/wallpaperApi.js')).not.toContain('searchRelevance');
  });
});
