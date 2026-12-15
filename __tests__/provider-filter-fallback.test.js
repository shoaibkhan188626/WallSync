/**
 * Live-testing fixes (2026-12-15): Discover provider selector
 * plumbing, request-timeout selection, and fetch-failed vs
 * genuinely-empty distinction.
 */
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  FILTERED_REQUEST_TIMEOUT_MS,
  resolveRequestTimeoutMs,
} from '../src/utils/apiContract';
import { resolveEmptyFeedState } from '../src/utils/feedState';
import { apiRequest } from '../src/services/apiClient';
import {
  fetchDiscoverWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';

jest.mock('../src/services/apiClient', () => ({
  apiRequest: jest.fn(),
}));

function lastCall() {
  const calls = apiRequest.mock.calls;
  return calls[calls.length - 1];
}

describe('provider param plumbing', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ data: [], meta: { hasMore: false } });
  });

  test('discover sends provider only when a source is selected', async () => {
    await fetchDiscoverWallpapers({ provider: 'nasa' });
    expect(lastCall()[0]).toContain('/v1/discover?');
    expect(lastCall()[0]).toContain('provider=nasa');

    await fetchDiscoverWallpapers({ provider: 'all' });
    expect(lastCall()[0]).not.toContain('provider=');

    await fetchDiscoverWallpapers({});
    expect(lastCall()[0]).not.toContain('provider=');

    // Invalid provider collapses to all and is omitted, never sent.
    await fetchDiscoverWallpapers({ provider: 'bogus' });
    expect(lastCall()[0]).not.toContain('provider=');
  });

  test('provider composes with category, tone, colour and seed', async () => {
    await fetchDiscoverWallpapers({
      category: 'space',
      provider: 'wikimedia',
      tone: 'amoled',
      color: 'blue',
      page: 2,
      seed: 'abc-123',
    });
    const url = lastCall()[0];
    expect(url).toContain('category=space');
    expect(url).toContain('provider=wikimedia');
    expect(url).toContain('tone=amoled');
    expect(url).toContain('color=blue');
    expect(url).toContain('page=2');
    expect(url).toContain('seed=abc-123');
  });

  test('search omits provider for All Sources too', async () => {
    await searchRemoteWallpapers({ query: 'mist', provider: 'artic' });
    expect(lastCall()[0]).toContain('provider=artic');

    await searchRemoteWallpapers({ query: 'mist', provider: 'all' });
    expect(lastCall()[0]).not.toContain('provider=');
  });
});

describe('request timeout selection', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ data: [], meta: { hasMore: false } });
  });

  test('unfiltered gets the default, any filter the longer budget', () => {
    expect(resolveRequestTimeoutMs({})).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(
      resolveRequestTimeoutMs({ tone: 'all', color: null, provider: 'all' }),
    ).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(resolveRequestTimeoutMs({ tone: 'amoled' })).toBe(
      FILTERED_REQUEST_TIMEOUT_MS,
    );
    expect(resolveRequestTimeoutMs({ color: 'blue' })).toBe(
      FILTERED_REQUEST_TIMEOUT_MS,
    );
    expect(resolveRequestTimeoutMs({ provider: 'nasa' })).toBe(
      FILTERED_REQUEST_TIMEOUT_MS,
    );
    // Both budgets sit above the old flat 12s that fired mid-flight.
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBeGreaterThan(12000);
    expect(FILTERED_REQUEST_TIMEOUT_MS).toBeGreaterThan(
      DEFAULT_REQUEST_TIMEOUT_MS,
    );
  });

  test('discover/search pass the selected timeout to apiRequest', async () => {
    await fetchDiscoverWallpapers({});
    expect(lastCall()[1]).toEqual({
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    });

    await fetchDiscoverWallpapers({ tone: 'amoled' });
    expect(lastCall()[1]).toEqual({
      timeoutMs: FILTERED_REQUEST_TIMEOUT_MS,
    });

    await searchRemoteWallpapers({ query: 'mist', provider: 'nasa' });
    expect(lastCall()[1]).toEqual({
      timeoutMs: FILTERED_REQUEST_TIMEOUT_MS,
    });
  });
});

describe('offline fallback honesty with a provider filter', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockRejectedValue(
      Object.assign(new Error('down'), { status: 500 }),
    );
  });

  // Offline samples are relabelled source.provider='mock' (origin
  // unverified), so no sample can honestly be shown as a selected
  // provider's results — provider-filtered failure stays empty.
  test('provider filter gets no mock samples presented as its results', async () => {
    for (const provider of ['nasa', 'artic', 'unsplash']) {
      const result = await fetchDiscoverWallpapers({ provider });
      expect(result.fetchFailed).toBe(true);
      expect(result.isOfflineFallback).toBe(true);
      expect(result.items).toEqual([]);
    }
  });

  test('unfiltered failure still falls back to labelled mock samples', async () => {
    const result = await fetchDiscoverWallpapers({});
    expect(result.fetchFailed).toBe(true);
    expect(result.items.length).toBeGreaterThan(0);
    expect(
      result.items.every(item => item.source.provider === 'mock'),
    ).toBe(true);
  });

  test('successful empty result is not marked fetch-failed', async () => {
    apiRequest.mockResolvedValue({ data: [], meta: { hasMore: false } });
    const result = await fetchDiscoverWallpapers({
      provider: 'nasa',
      tone: 'amoled',
    });
    expect(result.items).toEqual([]);
    expect(result.fetchFailed).toBe(false);
    expect(result.isOfflineFallback).toBe(false);
  });
});

describe('empty-state distinction', () => {
  test('fetch failure never reads as no-matches, even filtered', () => {
    const state = resolveEmptyFeedState({
      fetchFailed: true,
      hasFilter: true,
    });
    expect(state.kind).toBe('fetch-failed');
    expect(state.title).not.toMatch(/match these filters/i);
    expect(state.showRetry).toBe(true);
  });

  test('genuinely empty filtered result reads as no-matches', () => {
    const state = resolveEmptyFeedState({
      fetchFailed: false,
      hasFilter: true,
    });
    expect(state.kind).toBe('no-matches');
    expect(state.title).toBe('No wallpapers match these filters');
    expect(state.showRetry).toBe(false);
  });

  test('unfiltered empty and unfiltered failure stay distinct', () => {
    expect(
      resolveEmptyFeedState({ fetchFailed: false, hasFilter: false }).kind,
    ).toBe('empty');
    expect(
      resolveEmptyFeedState({ fetchFailed: true, hasFilter: false }).kind,
    ).toBe('fetch-failed');
  });
});
