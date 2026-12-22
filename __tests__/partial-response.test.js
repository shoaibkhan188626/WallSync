import { apiRequest } from '../src/services/apiClient';
import {
  classifyPartialResponse,
  fetchDiscoverWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
import { resolveEmptyFeedState } from '../src/utils/feedState';
import fixture from './fixtures/backend-feed-meta.json';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = (id, title) => ({
  id,
  source: { provider: 'openverse', photographer: 'Someone' },
  metadata: { title, tags: [], categories: [] },
});

const emptyKind = r =>
  resolveEmptyFeedState({
    fetchFailed: r.fetchFailed,
    hasFilter: true,
    partial: r.partial,
    serviceUnavailable: r.serviceUnavailable,
  }).kind;

describe('partial API responses (shared backend meta fixture)', () => {
  beforeEach(() => apiRequest.mockReset());

  test('current contract: complete empty is ordinary no-matches', async () => {
    apiRequest.mockResolvedValue(fixture.current.completeEmptyNoMatches);
    const r = await fetchDiscoverWallpapers({ provider: 'nasa' });
    expect(r.fetchFailed).toBe(false);
    expect(r.partial).toBe(false);
    expect(r.allProvidersFailed).toBe(false);
    expect(r.providersAttempted).toBeNull();
    expect(r.providersFailed).toBeNull();
    expect(emptyKind(r)).toBe('no-matches');
  });

  test('current contract: partial with results usable, hasMore preserved, counts unknown', async () => {
    apiRequest.mockResolvedValue(fixture.current.partialWithResults);
    const r = await fetchDiscoverWallpapers({});
    expect(r.fetchFailed).toBe(false);
    expect(r.partial).toBe(true);
    expect(r.warning).toMatch(/incomplete/i);
    expect(r.items).toHaveLength(1);
    expect(r.meta.hasMore).toBe(true);
    // Backend sends no counts today: unknown, never invented.
    expect(r.providersAttempted).toBeNull();
    expect(r.providersFailed).toBeNull();
    expect(r.allProvidersFailed).toBe(false);
  });

  test('current contract: partial empty is partial-empty retry, hasMore preserved', async () => {
    apiRequest.mockResolvedValue(fixture.current.partialEmpty);
    const r = await fetchDiscoverWallpapers({ provider: 'nasa' });
    expect(r.fetchFailed).toBe(true);
    expect(r.serviceUnavailable).toBe(false);
    expect(r.meta.hasMore).toBe(true);
    expect(emptyKind(r)).toBe('partial-empty');
  });

  test('current contract: many warnings alone never prove all providers failed', async () => {
    // Regression: the old test mocked providersAttempted, a field
    // the backend never sends, so service-unavailable could only
    // trigger against the mock. Warnings without counts stay
    // partial-empty however many there are.
    apiRequest.mockResolvedValue(fixture.current.partialEmptyManyWarnings);
    const r = await fetchDiscoverWallpapers({});
    expect(r.allProvidersFailed).toBe(false);
    expect(r.serviceUnavailable).toBe(false);
    expect(r.fetchFailed).toBe(true);
    expect(emptyKind(r)).toBe('partial-empty');
  });

  test('future contract: attempted == failed counts mean service unavailable', async () => {
    apiRequest.mockResolvedValue(fixture.future.allProvidersFailedCounts);
    const r = await fetchDiscoverWallpapers({});
    expect(r.providersAttempted).toBe(2);
    expect(r.providersFailed).toBe(2);
    expect(r.allProvidersFailed).toBe(true);
    expect(r.serviceUnavailable).toBe(true);
    expect(r.meta.hasMore).toBe(true);
    expect(emptyKind(r)).toBe('service-unavailable');
  });

  test('future contract: some failed of many attempted stays partial-empty', async () => {
    apiRequest.mockResolvedValue(fixture.future.someProvidersFailedCounts);
    const r = await fetchDiscoverWallpapers({});
    expect(r.providersAttempted).toBe(4);
    expect(r.providersFailed).toBe(1);
    expect(r.allProvidersFailed).toBe(false);
    expect(r.serviceUnavailable).toBe(false);
    expect(r.fetchFailed).toBe(true);
    expect(emptyKind(r)).toBe('partial-empty');
  });

  test('future contract: explicit allProvidersFailed is honoured', async () => {
    apiRequest.mockResolvedValue(fixture.future.allProvidersFailedExplicit);
    const r = await fetchDiscoverWallpapers({});
    expect(r.allProvidersFailed).toBe(true);
    expect(r.serviceUnavailable).toBe(true);
    expect(emptyKind(r)).toBe('service-unavailable');
  });

  test('classify: warnings imply partial even if the flag is absent/stale', () => {
    const c = classifyPartialResponse({
      data: [],
      meta: {
        partial: false,
        providerWarnings: [{ provider: 'nasa', message: 'failed' }],
      },
    });
    expect(c.partial).toBe(true);
    expect(c.allProvidersFailed).toBe(false);
    expect(c.providersAttempted).toBeNull();
  });

  test('partial search emptied by relevance guard is partial-empty, hasMore preserved', async () => {
    // Regression: relevance-emptied partial pages used to discard
    // hasMore and render the ordinary empty state, although the
    // providers that never answered might hold the matches.
    apiRequest.mockResolvedValue({
      data: [item('a', 'Concert wall'), item('b', 'El Greco portrait')],
      meta: {
        page: 1,
        pageSize: 20,
        count: 2,
        hasMore: true,
        partial: true,
        providerWarnings: [{ provider: 'nasa', message: 'timed out' }],
      },
    });
    const r = await searchRemoteWallpapers({ query: 'mountain lake' });
    expect(r.items).toEqual([]);
    expect(r.meta.hasMore).toBe(true);
    expect(r.meta.count).toBe(0);
    expect(r.fetchFailed).toBe(true);
    expect(r.serviceUnavailable).toBe(false);
    expect(emptyKind(r)).toBe('partial-empty');
  });

  test('complete search emptied by relevance guard is no-matches, hasMore preserved', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a', 'Concert wall')],
      meta: { page: 1, pageSize: 20, count: 1, hasMore: true },
    });
    const r = await searchRemoteWallpapers({ query: 'mountain lake' });
    expect(r.items).toEqual([]);
    expect(r.meta.hasMore).toBe(true);
    expect(r.fetchFailed).toBe(false);
    expect(emptyKind(r)).toBe('no-matches');
  });
});
