import {
  normalizeColor,
  normalizeTone,
  MAX_QUERY_LENGTH,
} from '../src/utils/apiContract';
import { buildSimilarQuery, filterSimilarItems } from '../src/utils/similar';
import { apiRequest } from '../src/services/apiClient';
import {
  fetchDiscoverWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';

jest.mock('../src/services/apiClient', () => ({
  apiRequest: jest.fn(),
}));

test('tone allowlist: invalid collapses to all, never sent', () => {
  expect(normalizeTone('dark')).toBe('dark');
  expect(normalizeTone('AMOLED')).toBe('amoled');
  expect(normalizeTone('all')).toBe('all');
  expect(normalizeTone('bogus')).toBe('all');
  expect(normalizeTone(null)).toBe('all');
  expect(normalizeTone(undefined)).toBe('all');
  expect(normalizeTone(123)).toBe('all');
});

test('colour allowlist: invalid/all collapses to null, never sent', () => {
  for (const color of [
    'black', 'white', 'red', 'orange', 'yellow',
    'green', 'blue', 'purple', 'pink',
  ]) {
    expect(normalizeColor(color)).toBe(color);
  }
  expect(normalizeColor('Blue')).toBe('blue');
  expect(normalizeColor(' pink ')).toBe('pink');
  expect(normalizeColor('all')).toBeNull();
  expect(normalizeColor('teal')).toBeNull();
  expect(normalizeColor('')).toBeNull();
  expect(normalizeColor(null)).toBeNull();
  expect(normalizeColor(123)).toBeNull();
});

const wp = (id, previewUrl, extra = {}) => ({
  id,
  source: { previewUrl, originalUrl: previewUrl },
  metadata: { title: id, tags: [], categories: [] },
  ...extra,
});

test('similar query: meaningful tags first, generic/short dropped', () => {
  const wallpaper = {
    id: 'a',
    metadata: {
      tags: ['wallpaper', '4k', 'mountains', 'hd', 'mist', 'mountains', 'dawn'],
      categories: ['nature'],
    },
  };
  expect(buildSimilarQuery(wallpaper)).toEqual({
    query: 'mountains mist dawn',
    category: 'all',
  });
});

test('similar query: category fallback, then null', () => {
  expect(
    buildSimilarQuery({
      id: 'a',
      metadata: { tags: ['wallpaper', 'nature'], categories: ['all', 'space'] },
    }),
  ).toEqual({ query: 'space', category: 'all' });
  expect(
    buildSimilarQuery({ id: 'a', metadata: { tags: [], categories: ['all'] } }),
  ).toBeNull();
  expect(buildSimilarQuery({ id: 'a' })).toBeNull();
  expect(buildSimilarQuery(null)).toBeNull();
});

test('similar query: capped to the apiContract query limit', () => {
  const long = 'x'.repeat(60);
  const result = buildSimilarQuery({
    id: 'a',
    metadata: { tags: [long, 'y'.repeat(60), 'z'.repeat(60)], categories: [] },
  });
  expect(result.query.length).toBeLessThanOrEqual(MAX_QUERY_LENGTH);
  expect(result.query).toBe(long);
});

test('similar items: exclude current, dedupe id and image URL', () => {
  const current = wp('a', 'https://img/a.jpg');
  const items = [
    wp('a', 'https://img/other.jpg'),
    wp('b', 'https://img/a.jpg'),
    wp('c', 'https://img/c.jpg'),
    wp('c', 'https://img/c2.jpg'),
    wp('d', 'https://img/c.jpg'),
    wp('e', null),
    { source: { previewUrl: 'https://img/f.jpg' } },
    wp('g', 'https://img/g.jpg'),
  ];
  expect(filterSimilarItems(items, current).map(i => i.id)).toEqual(['c', 'g']);
  expect(filterSimilarItems(items, current, 1)).toHaveLength(1);
  expect(filterSimilarItems(null, current)).toEqual([]);
});

function lastUrl() {
  const calls = apiRequest.mock.calls;
  return calls[calls.length - 1][0];
}

describe('tone/colour param plumbing', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ data: [], meta: { hasMore: false } });
  });

  test('discover sends tone/color only when filtered', async () => {
    await fetchDiscoverWallpapers({ tone: 'amoled', color: 'blue' });
    expect(lastUrl()).toContain('tone=amoled');
    expect(lastUrl()).toContain('color=blue');

    await fetchDiscoverWallpapers({});
    expect(lastUrl()).not.toContain('tone=');
    expect(lastUrl()).not.toContain('color=');

    await fetchDiscoverWallpapers({ tone: 'bogus', color: 'teal' });
    expect(lastUrl()).not.toContain('tone=');
    expect(lastUrl()).not.toContain('color=');
  });

  test('search sends tone/color only when filtered', async () => {
    await searchRemoteWallpapers({ query: 'mist', tone: 'dark', color: 'pink' });
    expect(lastUrl()).toContain('/v1/search?');
    expect(lastUrl()).toContain('tone=dark');
    expect(lastUrl()).toContain('color=pink');

    await searchRemoteWallpapers({ query: 'mist', tone: 'all', color: null });
    expect(lastUrl()).not.toContain('tone=');
    expect(lastUrl()).not.toContain('color=');
  });

  test('legit empty filtered result stays empty, no offline copy', async () => {
    const result = await fetchDiscoverWallpapers({ tone: 'dark', color: 'red' });
    expect(result.items).toEqual([]);
    expect(result.isOfflineFallback).toBe(false);
    expect(result.warning).toBeUndefined();
  });

  test('error with filter: no unfiltered mock samples as matches', async () => {
    apiRequest.mockRejectedValue(Object.assign(new Error('down'), { status: 500 }));
    const filtered = await fetchDiscoverWallpapers({ tone: 'dark' });
    expect(filtered.items).toEqual([]);
    expect(filtered.isOfflineFallback).toBe(true);
    expect(filtered.warning).toBeTruthy();

    const unfiltered = await fetchDiscoverWallpapers({});
    expect(unfiltered.items.length).toBeGreaterThan(0);
    expect(unfiltered.isOfflineFallback).toBe(true);
  });

  // Last: arms the shared 429 cooldown for this module instance.
  test('429 cooldown blocks the next request without hitting the API', async () => {
    apiRequest.mockRejectedValue(
      Object.assign(new Error('slow down'), { status: 429, retryAfterSeconds: 30 }),
    );
    const first = await searchRemoteWallpapers({ query: 'mist' });
    expect(first.warning).toMatch(/retry in 30s/);
    const callsAfterFirst = apiRequest.mock.calls.length;

    const second = await searchRemoteWallpapers({ query: 'mist' });
    expect(apiRequest.mock.calls.length).toBe(callsAfterFirst);
    expect(second.isOfflineFallback).toBe(true);
    expect(second.warning).toMatch(/Too many requests/);
  });
});
