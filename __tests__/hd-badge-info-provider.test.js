/**
 * Batch 2026-12-15: image quality props, persistent HD badge, Search
 * back-to-top, rotation provider selector, Details info sheet.
 */
import React from 'react';
import { FlatList } from 'react-native';
import FastImage from 'react-native-fast-image';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import { shouldShowScrollTop } from '../src/components/ui/ScrollTopFab';
import { SearchScreen } from '../src/features/search/screens/SearchScreen';
import { WallpaperDetailsScreen } from '../src/features/wallpaper-details/screens/WallpaperDetailsScreen';
import { AutomationPanel } from '../src/features/automation/components/AutomationPanel';
import { resolveHdBadge } from '../src/utils/hdBadge';
import { buildWallpaperInfo } from '../src/utils/wallpaperInfo';
import { IMAGE_HEADERS } from '../src/utils/constants';
import {
  buildAutomationPayload,
  buildSnapshotItems,
  normalizeAutomation,
  rotationSourceSignature,
  validateAutomation,
} from '../src/utils/automation';
import { fetchDiscoverWallpapers } from '../src/services/wallpaperApi';
import { syncAutomation } from '../src/services/automationService';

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
}));

jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => ({
    enabled: false,
    target: 'both',
    intervalHours: 24,
    sourceType: 'favourites',
    collectionId: null,
    category: 'nature',
    wifiOnly: false,
    chargingOnly: false,
    mode: 'sequential',
    timeAware: false,
    nightStartHour: 22,
    nightEndHour: 6,
    pauseOnBatterySaver: false,
    provider: 'all',
  })),
  syncAutomation: jest.fn(async config => ({
    config,
    payload: { snapshotUrls: [], snapshotItems: [] },
    validation: { valid: true, errors: [], warnings: [] },
    synced: true,
  })),
  rotateNow: jest.fn(async () => ({})),
  getAutomationStatus: jest.fn(async () => null),
  saveAutomation: jest.fn(async config => config),
  cancelAutomation: jest.fn(async () => ({ cancelled: true })),
  loadAutomationPendingCancellation: jest.fn(async () => null),
  saveAutomationPendingCancellation: jest.fn(async () => {}),
}));

const wallpaper = (overrides = {}) => ({
  id: 'nasa_1',
  source: {
    provider: 'nasa',
    externalId: 'PIA12345',
    previewUrl: 'https://example.org/preview.jpg',
    originalUrl: 'https://example.org/original.jpg',
    photographer: 'NASA / JPL',
    attributionUrl: 'https://images.nasa.gov/details/PIA12345',
  },
  license: {
    type: 'Public Domain (NASA)',
    url: 'https://www.nasa.gov/multimedia/guidelines/index.html',
    attributionRequired: false,
  },
  metadata: {
    title: 'Nebula',
    categories: ['space'],
    tags: ['nebula', 'stars'],
    width: 2160,
    height: 3840,
    dominantColor: '#141824',
  },
  ...overrides,
});

describe('HD badge states', () => {
  const wp = wallpaper();

  test('spinner only while a distinct original is loading', () => {
    const badge = resolveHdBadge({ source: wp.source, metadata: wp.metadata });
    expect(badge).toMatchObject({
      state: 'loading',
      label: 'HD',
      showSpinner: true,
    });
  });

  test('loaded = filled HD + check + known resolution', () => {
    const badge = resolveHdBadge({
      source: wp.source,
      metadata: wp.metadata,
      fullLoaded: true,
    });
    expect(badge.state).toBe('loaded');
    expect(badge.showCheck).toBe(true);
    expect(badge.showSpinner).toBe(false);
    expect(badge.label).toBe('HD · 2160 × 3840');
  });

  test('loaded without known dimensions shows HD only, nothing invented', () => {
    const badge = resolveHdBadge({
      source: wp.source,
      metadata: { width: null, height: null },
      fullLoaded: true,
    });
    expect(badge.label).toBe('HD');
  });

  test('failed original = honest Preview, no spinner, no dimensions', () => {
    const badge = resolveHdBadge({
      source: wp.source,
      metadata: wp.metadata,
      fullFailed: true,
    });
    expect(badge).toMatchObject({
      state: 'preview',
      label: 'Preview',
      showSpinner: false,
    });
  });

  test('same-as-preview never spins and never claims HD', () => {
    const source = {
      previewUrl: 'https://x/a.jpg',
      originalUrl: 'https://x/a.jpg',
    };
    const badge = resolveHdBadge({ source, metadata: wp.metadata });
    expect(badge).toMatchObject({
      state: 'preview',
      label: 'Preview',
      showSpinner: false,
    });
  });
});

describe('wallpaper info + your history', () => {
  test('rows carry only known data, with provider label and swatch colour', () => {
    const info = buildWallpaperInfo(wallpaper(), {});
    const rows = Object.fromEntries(info.rows.map(r => [r.label, r.value]));
    expect(rows.Title).toBe('Nebula');
    expect(rows.Provider).toBe('NASA');
    expect(rows.Creator).toBe('NASA / JPL');
    expect(rows.Licence).toBe('Public Domain (NASA)');
    expect(rows.Dimensions).toBe('2160 × 3840');
    expect(rows.Categories).toBe('space');
    expect(rows.Tags).toBe('nebula, stars');
    expect(rows['External ID']).toBe('PIA12345');
    expect(info.dominantColor).toBe('#141824');
    expect(info.attribution.attributionUrl).toContain('images.nasa.gov');
    expect(info.attribution.licenceUrl).toContain('nasa.gov');
  });

  test('unknown dimensions/colour are omitted, not fabricated', () => {
    const wp = wallpaper({
      metadata: {
        title: 'Mystery',
        width: null,
        height: 0,
        dominantColor: null,
      },
    });
    const info = buildWallpaperInfo(wp, {});
    const labels = info.rows.map(r => r.label);
    expect(labels).not.toContain('Dimensions');
    expect(labels).not.toContain('Dominant colour');
    expect(info.dominantColor).toBeNull();
  });

  test('empty history state is honest', () => {
    const info = buildWallpaperInfo(wallpaper(), {});
    expect(info.history.hasAnyHistory).toBe(false);
    expect(info.history.applies).toEqual([]);
    expect(info.history.emptyMessage).toBe(
      "You haven't applied this wallpaper yet",
    );
  });

  test('history matches by id and by rotation URL; favourites/collections/vault surface', () => {
    const wp = wallpaper();
    const info = buildWallpaperInfo(wp, {
      favoriteIds: ['nasa_1'],
      collections: [
        { id: 'c1', name: 'Space', wallpaperIds: ['nasa_1'] },
        { id: 'c2', name: 'Other', wallpaperIds: ['nope'] },
      ],
      vaultManifest: {
        nasa_1: {
          id: 'nasa_1',
          path: '/vault/nasa_1.jpg',
          fileUri: 'file:///vault/nasa_1.jpg',
          bytes: 2048,
          downloadedAt: '2026-12-14T00:00:00Z',
          sourceUrl: wp.source.originalUrl,
        },
      },
      historyEntries: [
        {
          wallpaperId: 'nasa_1',
          url: wp.source.originalUrl,
          target: 'home',
          appliedAt: 1765000000000,
          origin: 'manual',
        },
        // Native rotation entry: URL only, no wallpaper id.
        {
          url: wp.source.previewUrl,
          target: 'both',
          appliedAt: 1764000000000,
          origin: 'rotation',
        },
        {
          wallpaperId: 'other',
          url: 'https://example.org/other.jpg',
          target: 'lock',
          appliedAt: 1763000000000,
          origin: 'manual',
        },
      ],
    });
    expect(info.history.isFavorite).toBe(true);
    expect(info.history.collectionNames).toEqual(['Space']);
    expect(info.history.vault.bytes).toBe(2048);
    expect(info.history.applies).toHaveLength(2);
    expect(info.history.applies[0].targetLabel).toBe('Home Screen');
    expect(info.history.applies[1].origin).toBe('rotation');
    expect(info.history.emptyMessage).toBeNull();
    expect(info.history.hasAnyHistory).toBe(true);
  });

  test('imported wallpaper: origin note + import time, no fake external id', () => {
    const wp = {
      id: 'imported_1765000000000',
      source: {
        provider: 'imported',
        externalId: '1765000000000',
        previewUrl: 'file:///imports/a.jpg',
        originalUrl: 'file:///imports/a.jpg',
        photographer: 'Imported by you',
        attributionUrl: null,
      },
      license: { type: 'Imported — licence unknown', url: null },
      metadata: {
        title: 'Imported wallpaper',
        categories: ['all'],
        tags: [],
        width: null,
        height: null,
        dominantColor: null,
      },
    };
    const info = buildWallpaperInfo(wp, {});
    const labels = info.rows.map(r => r.label);
    expect(labels).toContain('Imported');
    expect(labels).not.toContain('External ID');
    expect(labels).not.toContain('Categories');
    expect(info.history.importedNote).toContain(
      'original source and licence unknown',
    );
    expect(info.attribution.attributionUrl).toBeNull();
  });
});

describe('rotation provider selector (JS)', () => {
  const fav = (id, provider) => ({
    id,
    source: {
      provider,
      previewUrl: `https://x/${id}-p.jpg`,
      originalUrl: `https://x/${id}.jpg`,
    },
    metadata: { title: id, dominantColor: '#101010' },
  });
  const favourites = [
    fav('n1', 'nasa'),
    fav('u1', 'unsplash'),
    fav('i1', 'imported'),
  ];

  test('normalize: default all, case-insensitive, unknown -> all', () => {
    expect(normalizeAutomation({}).provider).toBe('all');
    expect(normalizeAutomation({ provider: 'NASA' }).provider).toBe('nasa');
    expect(normalizeAutomation({ provider: 'bogus' }).provider).toBe('all');
    expect(normalizeAutomation({ provider: null }).provider).toBe('all');
  });

  test('payload carries provider; snapshot filters favourites and captures provider', () => {
    const payload = buildAutomationPayload(
      { sourceType: 'favourites', provider: 'nasa' },
      { favoriteWallpapers: favourites, apiBaseUrl: 'https://api.example.org' },
    );
    expect(payload.provider).toBe('nasa');
    expect(payload.snapshotUrls).toEqual(['https://x/n1.jpg']);
    expect(payload.snapshotItems).toEqual([
      {
        url: 'https://x/n1.jpg',
        luminance: expect.any(Number),
        provider: 'nasa',
        wallpaperId: 'n1',
        title: 'n1',
        previewUrl: 'https://x/n1-p.jpg',
      },
    ]);
  });

  test('all sources keeps imported favourites; specific provider excludes them', () => {
    const all = buildSnapshotItems(
      { sourceType: 'favourites', provider: 'all' },
      { favoriteWallpapers: favourites },
    );
    expect(all.map(i => i.provider)).toEqual(['nasa', 'unsplash', 'imported']);
  });

  test('collection snapshot filters by provider', () => {
    const items = buildSnapshotItems(
      { sourceType: 'collection', collectionId: 'c1', provider: 'unsplash' },
      {
        collections: [{ id: 'c1', name: 'Mix', wallpaperIds: ['n1', 'u1'] }],
        savedWallpapersMap: { n1: favourites[0], u1: favourites[1] },
      },
    );
    expect(items.map(i => i.url)).toEqual(['https://x/u1.jpg']);
  });

  test('category snapshot items are re-filtered by provider', () => {
    const items = buildSnapshotItems(
      { sourceType: 'category', category: 'space', provider: 'nasa' },
      { categoryWallpapers: favourites },
    );
    expect(items.map(i => i.url)).toEqual(['https://x/n1.jpg']);
  });

  test('filtered-empty favourites/collection give honest validation', () => {
    const favPayload = buildAutomationPayload(
      { sourceType: 'favourites', provider: 'wikimedia' },
      { favoriteWallpapers: favourites },
    );
    const favResult = validateAutomation(
      { sourceType: 'favourites', provider: 'wikimedia' },
      favPayload,
    );
    expect(favResult.valid).toBe(false);
    expect(favResult.errors[0]).toContain('No favourites from Wikimedia');

    const colPayload = buildAutomationPayload(
      { sourceType: 'collection', collectionId: 'c1', provider: 'wikimedia' },
      {
        collections: [{ id: 'c1', name: 'Mix', wallpaperIds: ['n1'] }],
        savedWallpapersMap: { n1: favourites[0] },
      },
    );
    const colResult = validateAutomation(
      { sourceType: 'collection', collectionId: 'c1', provider: 'wikimedia' },
      colPayload,
    );
    expect(colResult.valid).toBe(false);
    expect(colResult.errors[0]).toContain('no Wikimedia wallpapers');
  });

  test('signature rescopes by provider, all keeps the legacy signature', () => {
    expect(rotationSourceSignature({ sourceType: 'favourites' })).toBe(
      'favourites|',
    );
    expect(
      rotationSourceSignature({ sourceType: 'favourites', provider: 'nasa' }),
    ).toBe('favourites||nasa');
    expect(
      rotationSourceSignature({
        sourceType: 'category',
        category: 'space',
        provider: 'nasa',
      }),
    ).toBe('category|space|nasa');
    expect(
      rotationSourceSignature({ sourceType: 'category', category: 'space' }),
    ).toBe('category|space');
  });
});

describe('grid card image quality props', () => {
  test('cached image, immutable cache, shared headers', async () => {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <WallpaperCard wallpaper={wallpaper()} onPress={() => {}} />
        </ThemeProvider>,
      );
    });
    const image = renderer.root.findByType(FastImage);
    expect(image.props.resizeMode).toBe('cover');
    expect(image.props.source.cache).toBe('immutable');
    expect(image.props.source.headers).toEqual(IMAGE_HEADERS);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('Search back-to-top (same as Discover)', () => {
  test('threshold matches Discover behaviour', () => {
    expect(shouldShowScrollTop(0)).toBe(false);
    expect(shouldShowScrollTop(450)).toBe(false);
    expect(shouldShowScrollTop(451)).toBe(true);
  });

  test('scrolling reveals Top; pressing scrolls to offset 0', async () => {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <FavoritesProvider>
            <SearchScreen navigation={{ navigate: jest.fn() }} />
          </FavoritesProvider>
        </ThemeProvider>,
      );
    });
    const list = renderer.root.findByType(FlatList);
    const fabWrapper = () =>
      renderer.root
        .findAllByProps({ accessibilityLabel: 'Scroll to top' })
        .find(node => node.props.onPress);
    expect(fabWrapper()).toBeTruthy();

    const scrollToOffset = jest.fn();
    list.instance.scrollToOffset = scrollToOffset;

    await ReactTestRenderer.act(async () => {
      list.props.onScroll({ nativeEvent: { contentOffset: { y: 900 } } });
    });
    await ReactTestRenderer.act(async () => {
      fabWrapper().props.onPress();
    });
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('Details HD badge + info sheet', () => {
  async function renderDetails(wp = wallpaper()) {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <FavoritesProvider>
            <WallpaperDetailsScreen
              route={{ params: { wallpaper: wp } }}
              navigation={{
                goBack: jest.fn(),
                push: jest.fn(),
                navigate: jest.fn(),
              }}
            />
          </FavoritesProvider>
        </ThemeProvider>,
      );
    });
    return renderer;
  }

  const textValues = root =>
    root
      .findAll(node => typeof node.props?.children === 'string')
      .map(node => node.props.children);

  test('badge persists: loading spinner, then filled HD after original loads', async () => {
    const renderer = await renderDetails();
    expect(textValues(renderer.root)).toContain('HD');
    expect(
      renderer.root.findAllByProps({
        accessibilityLabel: 'Loading full-resolution image',
      }).length,
    ).toBeGreaterThan(0);

    const original = renderer.root
      .findAllByType(FastImage)
      .find(img => img.props.source.uri.endsWith('original.jpg'));
    expect(original.props.resizeMode).toBe('cover');
    expect(original.props.source.cache).toBe('immutable');
    expect(original.props.source.headers).toEqual(IMAGE_HEADERS);

    await ReactTestRenderer.act(async () => {
      original.props.onLoad();
    });
    expect(textValues(renderer.root)).toContain('HD · 2160 × 3840');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('info button opens sheet with about rows and honest empty history', async () => {
    const renderer = await renderDetails();
    const infoButton = renderer.root
      .findAllByProps({ accessibilityLabel: 'Wallpaper info and your history' })
      .find(node => node.props.onPress);
    expect(infoButton).toBeTruthy();
    await ReactTestRenderer.act(async () => {
      infoButton.props.onPress();
    });
    const texts = textValues(renderer.root);
    expect(texts).toContain('About this wallpaper');
    expect(texts).toContain('YOUR HISTORY');
    expect(texts).toContain("You haven't applied this wallpaper yet");
    expect(texts).toContain('PIA12345');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('AutomationPanel provider row', () => {
  test('provider chips persist via sync; category fetch passes provider', async () => {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <FavoritesProvider>
            <AutomationPanel />
          </FavoritesProvider>
        </ThemeProvider>,
      );
    });
    const press = async label => {
      const chip = renderer.root
        .findAllByProps({ accessibilityLabel: label })
        .find(node => node.props.onPress);
      expect(chip).toBeTruthy();
      await ReactTestRenderer.act(async () => {
        await chip.props.onPress();
      });
    };

    await press('NASA');
    expect(syncAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'nasa' }),
      expect.anything(),
    );

    fetchDiscoverWallpapers.mockClear();
    await press('Live category');
    expect(fetchDiscoverWallpapers).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'nature', provider: 'nasa' }),
    );

    await press('Unsplash, Recommended');
    expect(fetchDiscoverWallpapers).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'nature', provider: 'unsplash' }),
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
