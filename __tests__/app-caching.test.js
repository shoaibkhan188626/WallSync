import { QueryClient } from '@tanstack/react-query';
import FastImage from 'react-native-fast-image';
import {
  cachedFeedQuery,
  isCacheableFeedResult,
  shouldPersistQuery,
} from '../src/services/queryClient';
import {
  cachedImageSource,
  prefetchImageUrls,
  prefetchWallpaperImages,
} from '../src/services/imageCache';

const clients = [];
function freshClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  return client;
}

afterEach(() => {
  clients.splice(0).forEach(client => client.clear());
});

const completePage = {
  items: [{ id: 'a' }, { id: 'b' }],
  partial: false,
  fetchFailed: false,
  isOfflineFallback: false,
};

describe('cachedFeedQuery', () => {
  it('serves the second identical call from cache', async () => {
    const client = freshClient();
    const queryFn = jest.fn(async () => completePage);
    const options = {
      queryKey: ['discover', { category: 'nature', page: 1 }],
      queryFn,
      staleTime: 60 * 1000,
      client,
      enabled: true,
    };
    const first = await cachedFeedQuery(options);
    const second = await cachedFeedQuery(options);
    expect(first).toBe(completePage);
    expect(second).toBe(completePage);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('dedupes concurrent identical calls', async () => {
    const client = freshClient();
    let release;
    const queryFn = jest.fn(
      () =>
        new Promise(resolve => {
          release = () => resolve(completePage);
        }),
    );
    const options = {
      queryKey: ['search', { query: 'lake', page: 1 }],
      queryFn,
      staleTime: 60 * 1000,
      client,
      enabled: true,
    };
    const a = cachedFeedQuery(options);
    const b = cachedFeedQuery(options);
    release();
    await Promise.all([a, b]);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('forceRefresh bypasses and replaces the cached page', async () => {
    const client = freshClient();
    const refreshed = { ...completePage, items: [{ id: 'c' }] };
    const queryFn = jest
      .fn()
      .mockResolvedValueOnce(completePage)
      .mockResolvedValueOnce(refreshed);
    const base = {
      queryKey: ['discover', { category: 'all', page: 1 }],
      queryFn,
      staleTime: 60 * 1000,
      client,
      enabled: true,
    };
    await cachedFeedQuery(base);
    const result = await cachedFeedQuery({ ...base, forceRefresh: true });
    expect(result).toBe(refreshed);
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('never keeps partial, failed, offline or empty results', async () => {
    const client = freshClient();
    const badResults = [
      { ...completePage, partial: true },
      { ...completePage, fetchFailed: true },
      { ...completePage, isOfflineFallback: true },
      { ...completePage, items: [] },
    ];
    for (const [index, bad] of badResults.entries()) {
      const queryFn = jest.fn(async () => bad);
      const options = {
        queryKey: ['discover', { category: `bad-${index}`, page: 1 }],
        queryFn,
        staleTime: 60 * 1000,
        client,
        enabled: true,
      };
      await cachedFeedQuery(options);
      await cachedFeedQuery(options);
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(isCacheableFeedResult(bad)).toBe(false);
    }
  });

  it('persists only successful complete pages', () => {
    expect(
      shouldPersistQuery({
        state: { status: 'success', data: completePage },
      }),
    ).toBe(true);
    expect(
      shouldPersistQuery({
        state: {
          status: 'success',
          data: { ...completePage, partial: true },
        },
      }),
    ).toBe(false);
    expect(
      shouldPersistQuery({ state: { status: 'error', data: undefined } }),
    ).toBe(false);
  });
});

describe('image cache', () => {
  beforeEach(() => {
    FastImage.preload.mockClear();
  });

  it('builds immutable sources with shared headers', () => {
    const source = cachedImageSource('https://example.com/a.jpg', 'high');
    expect(source.uri).toBe('https://example.com/a.jpg');
    expect(source.cache).toBe('immutable');
    expect(source.priority).toBe('high');
    expect(source.headers['User-Agent']).toContain('WallSync');
  });

  it('prefetches each URL once per session', () => {
    const urls = [
      'https://example.com/1.jpg',
      'https://example.com/2.jpg',
      'https://example.com/1.jpg',
      null,
      '',
    ];
    expect(prefetchImageUrls(urls)).toBe(2);
    expect(prefetchImageUrls(urls)).toBe(0);
    expect(FastImage.preload).toHaveBeenCalledTimes(1);
    expect(FastImage.preload.mock.calls[0][0]).toHaveLength(2);
  });

  it('prefetches previews by default and originals on request', () => {
    const items = [
      {
        id: 'x',
        source: {
          previewUrl: 'https://example.com/x-preview.jpg',
          originalUrl: 'https://example.com/x-original.jpg',
        },
      },
    ];
    expect(prefetchWallpaperImages(items)).toBe(1);
    expect(prefetchWallpaperImages(items, { original: true })).toBe(1);
    const preloaded = FastImage.preload.mock.calls.flatMap(call => call[0]);
    expect(preloaded.map(s => s.uri)).toEqual([
      'https://example.com/x-preview.jpg',
      'https://example.com/x-original.jpg',
    ]);
  });
});
