/**
 * Compact Details sheet + photographer profile screen.
 * Contract: source.photographerInfo {id,name,profileUrl,avatarUrl,
 * support} additive; GET /v1/photographers/:provider/:id/wallpapers.
 */
import React from 'react';
import { FlatList, Linking } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { WallpaperDetailsScreen } from '../src/features/wallpaper-details/screens/WallpaperDetailsScreen';
import { PhotographerScreen } from '../src/features/photographer/screens/PhotographerScreen';
import { AppButton } from '../src/components/ui/AppButton';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import {
  fetchPhotographerWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
import {
  normalizePhotographerInfo,
  normalizePhotographerResponse,
  photographerFromWallpaper,
  photographerInitials,
  photographerSupportLabel,
} from '../src/utils/photographer';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../src/services/wallpaperApi', () => ({
  fetchDiscoverWallpapers: jest.fn(async () => ({
    items: [],
    meta: { hasMore: false },
    isOfflineFallback: false,
    fetchFailed: false,
    warning: null,
  })),
  searchRemoteWallpapers: jest.fn(async () => ({
    items: [],
    meta: { hasMore: false },
    isOfflineFallback: false,
    fetchFailed: false,
    warning: null,
  })),
  fetchPhotographerWallpapers: jest.fn(),
}));

const photographerInfo = {
  id: 'jane-doe',
  name: 'Jane Doe',
  profileUrl: 'https://unsplash.com/@janedoe',
  avatarUrl: 'https://images.example.org/jane.jpg',
  support: 'api',
};

const wallpaper = (overrides = {}) => ({
  id: 'unsplash_1',
  source: {
    provider: 'unsplash',
    externalId: 'abc',
    previewUrl: 'https://example.org/preview.jpg',
    originalUrl: 'https://example.org/original.jpg',
    photographer: 'Jane Doe',
    photographerInfo,
    attributionUrl: 'https://unsplash.com/photos/abc',
  },
  license: {
    type: 'Unsplash License',
    url: 'https://unsplash.com/license',
    attributionRequired: false,
  },
  metadata: {
    title: 'A very long wallpaper title that would previously wrap over many lines in the sheet',
    categories: ['nature'],
    tags: ['mountain'],
    width: 2160,
    height: 3840,
    dominantColor: '#141824',
  },
  ...overrides,
});

const gridItem = id => ({
  id,
  source: {
    provider: 'unsplash',
    previewUrl: `https://example.org/${id}.jpg`,
    originalUrl: `https://example.org/${id}-full.jpg`,
    photographer: 'Jane Doe',
    photographerInfo,
  },
  license: { type: 'Unsplash License', attributionRequired: false },
  metadata: { title: `Photo ${id}`, categories: ['nature'], tags: [] },
});

const textValues = root =>
  root
    .findAll(node => typeof node.props?.children === 'string')
    .map(node => node.props.children);

const pressByLabel = async (root, label) => {
  const node = root
    .findAllByProps({ accessibilityLabel: label })
    .find(candidate => candidate.props.onPress);
  expect(node).toBeTruthy();
  await ReactTestRenderer.act(async () => {
    node.props.onPress();
  });
  return node;
};

async function renderDetails(wp, navigation) {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <WallpaperDetailsScreen
            route={{ params: { wallpaper: wp } }}
            navigation={navigation}
          />
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  return renderer;
}

async function renderProfile(photographer, navigation) {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <PhotographerScreen
            route={{ params: { photographer } }}
            navigation={navigation}
          />
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  return renderer;
}

const profileNav = () => ({
  goBack: jest.fn(),
  push: jest.fn(),
  navigate: jest.fn(),
});

const feedResult = (overrides = {}) => ({
  items: [gridItem('p1'), gridItem('p2')],
  page: 1,
  pageSize: 20,
  hasMore: false,
  partial: false,
  photographer: { ...photographerInfo, provider: 'unsplash' },
  fetchFailed: false,
  warning: null,
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  searchRemoteWallpapers.mockResolvedValue({
    items: [],
    meta: { hasMore: false },
    isOfflineFallback: false,
    fetchFailed: false,
    warning: null,
  });
});

describe('photographer contract normalization', () => {
  test('legacy item without photographerInfo is not tappable', () => {
    const legacy = wallpaper();
    delete legacy.source.photographerInfo;
    expect(photographerFromWallpaper(legacy)).toBeNull();
    expect(normalizePhotographerInfo(undefined)).toBeNull();
    expect(normalizePhotographerInfo({ name: 'Jane Doe' })).toBeNull();
    expect(normalizePhotographerInfo({ id: '  ' })).toBeNull();
  });

  test('provider scopes the identity; name falls back to photographer string', () => {
    const wp = wallpaper();
    wp.source.photographerInfo = { id: 42, support: 'search' };
    expect(photographerFromWallpaper(wp)).toEqual({
      id: '42',
      name: 'Jane Doe',
      profileUrl: null,
      avatarUrl: null,
      support: 'search',
      provider: 'unsplash',
    });
  });

  test('non-http urls dropped; unknown support stays unknown, not guessed api', () => {
    const info = normalizePhotographerInfo({
      id: 'x',
      name: 'X',
      profileUrl: 'javascript:alert(1)',
      avatarUrl: 'file:///etc/passwd',
      support: 'full',
    });
    expect(info.profileUrl).toBeNull();
    expect(info.avatarUrl).toBeNull();
    expect(info.support).toBeNull();
    expect(photographerSupportLabel(info.support, 'X')).toBe('Wallpapers');
  });

  test('support labels are honest', () => {
    expect(photographerSupportLabel('api', 'Jane Doe')).toBe(
      'All work by Jane Doe',
    );
    expect(photographerSupportLabel('search', 'Jane Doe')).toBe(
      'Results matching this creator',
    );
    expect(photographerInitials('Jane Doe')).toBe('JD');
    expect(photographerInitials('NASA / JPL')).toBe('NJ');
    expect(photographerInitials('')).toBe('?');
  });

  test('response normalization tolerates envelope placement', () => {
    const requested = { provider: 'unsplash', id: 'jane-doe', page: 1, pageSize: 20 };
    const a = normalizePhotographerResponse(
      {
        data: [gridItem('a')],
        meta: { page: 1, pageSize: 20, hasMore: true },
        photographer: { ...photographerInfo, provider: 'unsplash' },
      },
      requested,
    );
    expect(a.items).toHaveLength(1);
    expect(a.hasMore).toBe(true);
    expect(a.photographer.name).toBe('Jane Doe');

    const b = normalizePhotographerResponse(
      {
        items: [],
        page: 2,
        pageSize: 20,
        hasMore: false,
        partial: true,
        photographer: {
          provider: 'nasa',
          id: 'nasa',
          name: 'NASA',
          support: 'unsupported',
        },
      },
      requested,
    );
    expect(b.page).toBe(2);
    expect(b.partial).toBe(true);
    expect(b.photographer.support).toBe('unsupported');

    const c = normalizePhotographerResponse(
      { data: { items: [gridItem('c')], hasMore: false } },
      { ...requested, name: 'Jane Doe', support: 'api' },
    );
    expect(c.items).toHaveLength(1);
    expect(c.photographer).toMatchObject({ id: 'jane-doe', name: 'Jane Doe' });
  });
});

describe('fetchPhotographerWallpapers service', () => {
  const actual = jest.requireActual('../src/services/wallpaperApi');

  test('encodes provider/id, sends paging, normalizes feed + photographer', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        ok: true,
        data: [gridItem('a')],
        meta: { page: 2, pageSize: 20, hasMore: true },
        photographer: { ...photographerInfo, provider: 'unsplash' },
      }),
    }));
    const result = await actual.fetchPhotographerWallpapers({
      provider: 'Unsplash',
      id: 'jane doe/x',
      page: 2,
      pageSize: 20,
    });
    const url = global.fetch.mock.calls[0][0];
    expect(url).toContain(
      '/v1/photographers/unsplash/jane%20doe%2Fx/wallpapers?page=2&pageSize=20',
    );
    expect(result.fetchFailed).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.photographer.name).toBe('Jane Doe');
  });

  test('failure returns fetchFailed with no mock fallback and honest copy', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      json: async () => ({ ok: false, error: { code: 'INTERNAL' } }),
    }));
    const result = await actual.fetchPhotographerWallpapers({
      provider: 'unsplash',
      id: 'jane-doe',
    });
    expect(result.fetchFailed).toBe(true);
    expect(result.items).toEqual([]);
    expect(result.warning).not.toMatch(/offline samples/i);
  });
});

describe('compact Details sheet', () => {
  test('title capped at 2 lines, small actions, one-line licence, rail integrated', async () => {
    searchRemoteWallpapers.mockResolvedValue({
      items: [gridItem('sim1'), gridItem('sim2')],
      meta: { hasMore: false },
      isOfflineFallback: false,
      fetchFailed: false,
      warning: null,
    });
    const renderer = await renderDetails(wallpaper(), profileNav());
    // Flush the similar-rail fetch.
    await ReactTestRenderer.act(async () => {});
    const root = renderer.root;

    const title = root.findByProps({ testID: 'details-title' });
    expect(title.props.numberOfLines).toBe(2);
    expect(title.props.ellipsizeMode).toBe('tail');
    expect(title.props.variant).toBe('heading');

    const sheet = root.findByProps({ testID: 'details-sheet' });
    expect(sheet.props.padding).toBe(14);

    const buttons = root.findAllByType(AppButton);
    const byTitle = Object.fromEntries(buttons.map(b => [b.props.title, b]));
    expect(byTitle.Apply.props.size).toBe('sm');
    expect(byTitle.Download.props.size).toBe('sm');
    expect(byTitle.Customize.props.size).toBe('sm');

    const licence = root
      .findAll(node => node.props?.children === 'Unsplash License · Attribution')
      .find(node => node.props.numberOfLines === 1);
    expect(licence).toBeTruthy();
    expect(textValues(root)).toContain('Portrait • High-Res');

    // Similar rail: embedded section, small cards, favourite +
    // provider label preserved via the shared card.
    expect(root.findByProps({ testID: 'similar-wallpapers-rail' })).toBeTruthy();
    // findAllByType does not match the memoized card; its compact
    // aspectRatio prop identifies rail cards.
    const railCards = root.findAllByProps({ aspectRatio: 0.66 });
    expect(railCards).toHaveLength(2);
    expect(railCards[0].props.aspectRatio).toBe(0.66);
    expect(railCards[0].props.onToggleFavorite).toBeTruthy();
    expect(textValues(root)).toContain('UNSPLASH');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('photographer name in sheet pushes Photographer with scoped identity', async () => {
    const navigation = profileNav();
    const renderer = await renderDetails(wallpaper(), navigation);
    await pressByLabel(
      renderer.root,
      'View wallpapers by Jane Doe on Unsplash',
    );
    expect(navigation.push).toHaveBeenCalledWith('Photographer', {
      photographer: expect.objectContaining({
        provider: 'unsplash',
        id: 'jane-doe',
        name: 'Jane Doe',
        support: 'api',
      }),
    });
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('photographer name in info sheet is tappable too', async () => {
    const navigation = profileNav();
    const renderer = await renderDetails(wallpaper(), navigation);
    await pressByLabel(renderer.root, 'Wallpaper info and your history');
    const links = renderer.root
      .findAllByProps({
        accessibilityLabel: 'View wallpapers by Jane Doe on Unsplash',
      })
      .filter(node => node.props.onPress);
    expect(links.length).toBeGreaterThanOrEqual(2);
    await ReactTestRenderer.act(async () => {
      links[links.length - 1].props.onPress();
    });
    expect(navigation.push).toHaveBeenCalledWith(
      'Photographer',
      expect.objectContaining({
        photographer: expect.objectContaining({ id: 'jane-doe' }),
      }),
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('legacy item: name shown plain, no tappable link anywhere', async () => {
    const legacy = wallpaper();
    delete legacy.source.photographerInfo;
    const navigation = profileNav();
    const renderer = await renderDetails(legacy, navigation);
    expect(textValues(renderer.root)).toContain('Jane Doe');
    expect(
      renderer.root.findAllByProps({
        accessibilityLabel: 'View wallpapers by Jane Doe on Unsplash',
      }),
    ).toHaveLength(0);
    await pressByLabel(renderer.root, 'Wallpaper info and your history');
    expect(
      renderer.root
        .findAllByProps({
          accessibilityLabel: 'View wallpapers by Jane Doe on Unsplash',
        })
        .filter(node => node.props.onPress),
    ).toHaveLength(0);
    expect(navigation.push).not.toHaveBeenCalledWith(
      'Photographer',
      expect.anything(),
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('Photographer profile screen', () => {
  const seed = { ...photographerInfo, provider: 'unsplash' };

  test('loading state, then api grid with provider label and avatar', async () => {
    let resolveFetch;
    fetchPhotographerWallpapers.mockImplementation(
      () => new Promise(resolve => { resolveFetch = resolve; }),
    );
    const renderer = await renderProfile(seed, profileNav());
    expect(
      renderer.root.findAllByProps({
        accessibilityLabel: 'Loading wallpapers by Jane Doe',
      }).length,
    ).toBeGreaterThan(0);

    await ReactTestRenderer.act(async () => {
      resolveFetch(feedResult());
    });
    const texts = textValues(renderer.root);
    expect(texts).toContain('Jane Doe');
    expect(texts).toContain('Unsplash creator');
    expect(texts).toContain('All work by Jane Doe');
    const list = renderer.root.findByType(FlatList);
    // Masonry: FlatList data is segments; flatten column entries.
    const segmentIds = list.props.data.flatMap(segment =>
      segment.columns.flatMap(column => column.map(entry => entry.item.id)),
    );
    expect(segmentIds.sort()).toEqual(['p1', 'p2']);
    const segmentElement = list.props.renderItem({
      item: list.props.data[0],
    });
    expect(
      segmentElement.props.children.flatMap(
        column => column.props.children,
      ),
    ).toHaveLength(2);
    expect(
      renderer.root.findAllByProps({ accessibilityLabel: 'Avatar of Jane Doe' })
        .length,
    ).toBeGreaterThan(0);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('search support is labelled as matching results, initials placeholder without avatar', async () => {
    fetchPhotographerWallpapers.mockResolvedValue(
      feedResult({
        photographer: {
          provider: 'wikimedia',
          id: 'jane',
          name: 'Jane Doe',
          profileUrl: null,
          avatarUrl: null,
          support: 'search',
        },
      }),
    );
    const renderer = await renderProfile(
      { provider: 'wikimedia', id: 'jane', name: 'Jane Doe', support: 'search' },
      profileNav(),
    );
    const texts = textValues(renderer.root);
    expect(texts).toContain('Results matching this creator');
    expect(texts).not.toContain('All work by Jane Doe');
    expect(texts).toContain('Wikimedia Commons creator');
    expect(texts).toContain('JD');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('external profile link opens profileUrl', async () => {
    fetchPhotographerWallpapers.mockResolvedValue(feedResult());
    const openURL = jest
      .spyOn(Linking, 'openURL')
      .mockResolvedValue(undefined);
    const renderer = await renderProfile(seed, profileNav());
    await pressByLabel(
      renderer.root,
      'View Jane Doe on Unsplash (opens browser)',
    );
    expect(openURL).toHaveBeenCalledWith('https://unsplash.com/@janedoe');
    openURL.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('error state with retry that recovers', async () => {
    fetchPhotographerWallpapers
      .mockResolvedValueOnce(
        feedResult({
          items: [],
          fetchFailed: true,
          warning: 'Live catalog unavailable — check your connection and retry.',
        }),
      )
      .mockResolvedValueOnce(feedResult());
    const renderer = await renderProfile(seed, profileNav());
    expect(textValues(renderer.root)).toContain('Could not load this creator');
    const retry = renderer.root
      .findAllByType(AppButton)
      .find(button => button.props.title === 'Retry');
    expect(retry).toBeTruthy();
    await ReactTestRenderer.act(async () => {
      retry.props.onPress();
    });
    expect(fetchPhotographerWallpapers).toHaveBeenCalledTimes(2);
    expect(
      renderer.root
        .findByType(FlatList)
        .props.data.flatMap(segment =>
          segment.columns.flatMap(column =>
            column.map(entry => entry.item.id),
          ),
        )
        .sort(),
    ).toEqual(['p1', 'p2']);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('empty state is honest, no fake grid', async () => {
    fetchPhotographerWallpapers.mockResolvedValue(feedResult({ items: [] }));
    const renderer = await renderProfile(seed, profileNav());
    expect(textValues(renderer.root)).toContain('No wallpapers found');
    expect(renderer.root.findAllByType(WallpaperCard)).toHaveLength(0);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('unsupported: no fetch, external-link state, no grid', async () => {
    const renderer = await renderProfile(
      {
        provider: 'nasa',
        id: 'nasa-jpl',
        name: 'NASA / JPL',
        profileUrl: 'https://images.nasa.gov/',
        avatarUrl: null,
        support: 'unsupported',
      },
      profileNav(),
    );
    expect(fetchPhotographerWallpapers).not.toHaveBeenCalled();
    const texts = textValues(renderer.root);
    expect(texts).toContain('No in-app listing on NASA');
    expect(texts).toContain('NASA creator');
    expect(renderer.root.findAllByType(WallpaperCard)).toHaveLength(0);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('pagination appends deduped page 2; card tap pushes Details', async () => {
    fetchPhotographerWallpapers
      .mockResolvedValueOnce(feedResult({ hasMore: true }))
      .mockResolvedValueOnce(
        feedResult({
          items: [gridItem('p2'), gridItem('p3')],
          page: 2,
          hasMore: false,
        }),
      );
    const navigation = profileNav();
    const renderer = await renderProfile(seed, navigation);
    const list = renderer.root.findByType(FlatList);
    await ReactTestRenderer.act(async () => {
      list.props.onEndReached();
    });
    expect(fetchPhotographerWallpapers).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: 'unsplash', id: 'jane-doe', page: 2 }),
    );
    expect(
      list.props.data
        .flatMap(segment =>
          segment.columns.flatMap(column =>
            column.map(entry => entry.item.id),
          ),
        )
        .sort(),
    ).toEqual(['p1', 'p2', 'p3']);

    const card = list.props
      .renderItem({ item: list.props.data[0] })
      .props.children.flatMap(column => column.props.children)
      .find(node => node.props.wallpaper.id === 'p1');
    await ReactTestRenderer.act(async () => {
      card.props.onPress(card.props.wallpaper);
    });
    expect(navigation.push).toHaveBeenCalledWith('WallpaperDetails', {
      wallpaper: expect.objectContaining({ id: 'p1' }),
      // Swipe neighbours: the loaded profile list travels with it.
      listContext: expect.objectContaining({
        index: 0,
        source: 'photographer',
        items: expect.arrayContaining([
          expect.objectContaining({ id: 'p1' }),
          expect.objectContaining({ id: 'p3' }),
        ]),
      }),
    });
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('back-to-top appears after scroll and scrolls to offset 0', async () => {
    fetchPhotographerWallpapers.mockResolvedValue(feedResult());
    const renderer = await renderProfile(seed, profileNav());
    const list = renderer.root.findByType(FlatList);
    const scrollToOffset = jest.fn();
    list.instance.scrollToOffset = scrollToOffset;
    await ReactTestRenderer.act(async () => {
      list.props.onScroll({ nativeEvent: { contentOffset: { y: 900 } } });
    });
    await pressByLabel(renderer.root, 'Scroll to top');
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
