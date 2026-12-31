/**
 * Long-press wallpaper action sheet: shared by Discover, Search,
 * Favourites/collections and the photographer grid via WallpaperCard
 * onLongPress + useWallpaperActions.
 */
import React from 'react';
import { FlatList } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import { WallpaperActionSheet } from '../src/features/wallpaper-actions/components/WallpaperActionSheet';
import { PhotographerScreen } from '../src/features/photographer/screens/PhotographerScreen';
import {
  applyWallpaperFromUri,
  saveWallpaperToGallery,
} from '../src/services/wallpaperService';
import { shareWallpaper } from '../src/services/shareService';
import { recordApply } from '../src/services/historyService';
import { fetchPhotographerWallpapers } from '../src/services/wallpaperApi';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../src/services/wallpaperService', () => ({
  WALLPAPER_TARGETS: { HOME: 'home', LOCK: 'lock', BOTH: 'both' },
  applyWallpaperFromUri: jest.fn(async () => {}),
  saveWallpaperToGallery: jest.fn(async () => {}),
}));

jest.mock('../src/services/shareService', () => ({
  shareWallpaper: jest.fn(async () => {}),
  getPendingImport: jest.fn(async () => null),
  discardImport: jest.fn(async () => {}),
}));

jest.mock('../src/services/historyService', () => ({
  recordApply: jest.fn(async () => {}),
  loadHistory: jest.fn(async () => []),
  syncRotationHistory: jest.fn(async () => []),
}));

jest.mock('../src/services/wallpaperApi', () => ({
  fetchDiscoverWallpapers: jest.fn(async () => ({ items: [], meta: {} })),
  searchRemoteWallpapers: jest.fn(async () => ({ items: [], meta: {} })),
  fetchPhotographerWallpapers: jest.fn(),
}));

const wallpaper = (withPhotographer = true) => ({
  id: 'unsplash_1',
  source: {
    provider: 'unsplash',
    previewUrl: 'https://example.org/preview.jpg',
    originalUrl: 'https://example.org/original.jpg',
    photographer: 'Jane Doe',
    ...(withPhotographer
      ? {
          photographerInfo: {
            id: 'jane-doe',
            name: 'Jane Doe',
            profileUrl: 'https://unsplash.com/@janedoe',
            avatarUrl: null,
            support: 'api',
          },
        }
      : {}),
  },
  license: { type: 'Unsplash License', attributionRequired: false },
  metadata: {
    title: 'Mountain light',
    categories: ['nature'],
    tags: ['mountain'],
    dominantColor: '#141824',
  },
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
    await node.props.onPress();
  });
};

async function renderSheet(props = {}) {
  const navigation = props.navigation || {
    push: jest.fn(),
    navigate: jest.fn(),
    goBack: jest.fn(),
  };
  const onClose = props.onClose || jest.fn();
  const onToggleFavorite = props.onToggleFavorite || jest.fn();
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <WallpaperActionSheet
            wallpaper={props.wallpaper || wallpaper()}
            visible
            onClose={onClose}
            navigation={navigation}
            isFavorite={Boolean(props.isFavorite)}
            onToggleFavorite={onToggleFavorite}
          />
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  return { renderer, navigation, onClose, onToggleFavorite };
}

beforeEach(() => {
  jest.clearAllMocks();
  applyWallpaperFromUri.mockResolvedValue(undefined);
  saveWallpaperToGallery.mockResolvedValue(undefined);
  shareWallpaper.mockResolvedValue(undefined);
  recordApply.mockResolvedValue(undefined);
});

describe('WallpaperCard long-press', () => {
  test('long-press and accessibility action dispatch; tap unchanged', async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <WallpaperCard
            wallpaper={wallpaper()}
            onPress={onPress}
            onLongPress={onLongPress}
          />
        </ThemeProvider>,
      );
    });
    const card = renderer.root
      .findAllByProps({
        accessibilityLabel: 'Mountain light by Jane Doe, unsplash',
      })
      .find(node => node.props.onLongPress);
    expect(card).toBeTruthy();
    expect(card.props.delayLongPress).toBe(350);
    expect(card.props.accessibilityActions).toEqual([
      { name: 'longpress', label: 'Wallpaper options' },
    ]);
    await ReactTestRenderer.act(async () => card.props.onLongPress());
    expect(onLongPress).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'unsplash_1' }),
    );
    await ReactTestRenderer.act(async () =>
      card.props.onAccessibilityAction({
        nativeEvent: { actionName: 'longpress' },
      }),
    );
    expect(onLongPress).toHaveBeenCalledTimes(2);
    await ReactTestRenderer.act(async () => card.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('no onLongPress = no long-press affordance (similar rail)', async () => {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <WallpaperCard wallpaper={wallpaper()} onPress={() => {}} />
        </ThemeProvider>,
      );
    });
    const card = renderer.root
      .findAllByProps({
        accessibilityLabel: 'Mountain light by Jane Doe, unsplash',
      })
      .find(node => node.props.onPress);
    expect(card.props.onLongPress).toBeUndefined();
    expect(card.props.accessibilityActions).toBeUndefined();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('WallpaperActionSheet', () => {
  test('renders header and full action set', async () => {
    const { renderer } = await renderSheet();
    const texts = textValues(renderer.root);
    expect(texts).toContain('Mountain light');
    expect(texts).toContain('Unsplash · Jane Doe');
    for (const label of [
      'Apply',
      'Download',
      'Add to favourites',
      'Add to collection',
      'Share',
      'Info',
      'More by photographer',
      'Similar wallpapers',
    ]) {
      expect(texts).toContain(label);
    }
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('favourite label is state-aware and toggle dispatches', async () => {
    const first = await renderSheet({ isFavorite: false });
    await pressByLabel(first.renderer.root, 'Add to favourites');
    expect(first.onToggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'unsplash_1' }),
    );
    expect(textValues(first.renderer.root)).toContain('Added to favourites.');
    await ReactTestRenderer.act(async () => first.renderer.unmount());

    const second = await renderSheet({ isFavorite: true });
    expect(textValues(second.renderer.root)).toContain(
      'Remove from favourites',
    );
    await pressByLabel(second.renderer.root, 'Remove from favourites');
    expect(textValues(second.renderer.root)).toContain(
      'Removed from favourites.',
    );
    await ReactTestRenderer.act(async () => second.renderer.unmount());
  });

  test('apply asks target, then applies + records history', async () => {
    const { renderer } = await renderSheet();
    await pressByLabel(renderer.root, 'Apply');
    expect(textValues(renderer.root)).toContain('SET WALLPAPER AS');
    await pressByLabel(renderer.root, 'Home & Lock Screens');
    expect(applyWallpaperFromUri).toHaveBeenCalledWith(
      'https://example.org/original.jpg',
      'both',
      undefined,
      undefined,
      'scroll',
    );
    expect(recordApply).toHaveBeenCalledWith(
      expect.objectContaining({ target: 'both', origin: 'manual' }),
    );
    expect(textValues(renderer.root)).toContain(
      'Applied to Home & Lock Screens.',
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('download and share dispatch to existing services', async () => {
    const { renderer, onClose } = await renderSheet();
    await pressByLabel(renderer.root, 'Download');
    expect(saveWallpaperToGallery).toHaveBeenCalledWith(
      'https://example.org/original.jpg',
      { title: 'Mountain light', provider: 'unsplash' },
    );
    expect(textValues(renderer.root)).toContain('Saved to Pictures/WallSync.');
    await ReactTestRenderer.act(async () => renderer.unmount());

    const second = await renderSheet();
    await pressByLabel(second.renderer.root, 'Share');
    expect(shareWallpaper).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'unsplash_1' }),
    );
    expect(second.onClose).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => second.renderer.unmount());
  });

  test('apply failure stays open with error status', async () => {
    applyWallpaperFromUri.mockRejectedValueOnce(new Error('Native boom'));
    const { renderer, onClose } = await renderSheet();
    await pressByLabel(renderer.root, 'Apply');
    await pressByLabel(renderer.root, 'Home Screen');
    expect(textValues(renderer.root)).toContain('Native boom');
    expect(onClose).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('add to collection swaps to the existing picker', async () => {
    const { renderer } = await renderSheet();
    await pressByLabel(renderer.root, 'Add to collection');
    expect(textValues(renderer.root)).toContain('Save to Collection');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('info routes to Details with info pre-opened; similar routes to Details rail', async () => {
    const first = await renderSheet();
    await pressByLabel(first.renderer.root, 'Info');
    expect(first.navigation.push).toHaveBeenCalledWith('WallpaperDetails', {
      wallpaper: expect.objectContaining({ id: 'unsplash_1' }),
      openInfo: true,
    });
    expect(first.onClose).toHaveBeenCalled();
    await ReactTestRenderer.act(async () => first.renderer.unmount());

    const second = await renderSheet();
    await pressByLabel(second.renderer.root, 'Similar wallpapers');
    expect(second.navigation.push).toHaveBeenCalledWith('WallpaperDetails', {
      wallpaper: expect.objectContaining({ id: 'unsplash_1' }),
    });
    await ReactTestRenderer.act(async () => second.renderer.unmount());
  });

  test('more by photographer pushes profile; hidden for legacy items', async () => {
    const first = await renderSheet();
    await pressByLabel(first.renderer.root, 'More by photographer');
    expect(first.navigation.push).toHaveBeenCalledWith('Photographer', {
      photographer: expect.objectContaining({
        provider: 'unsplash',
        id: 'jane-doe',
      }),
    });
    await ReactTestRenderer.act(async () => first.renderer.unmount());

    const legacy = await renderSheet({ wallpaper: wallpaper(false) });
    expect(textValues(legacy.renderer.root)).not.toContain(
      'More by photographer',
    );
    await ReactTestRenderer.act(async () => legacy.renderer.unmount());
  });

  test('tab navigation (no push) falls back to navigate', async () => {
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    const { renderer } = await renderSheet({ navigation });
    await pressByLabel(renderer.root, 'More by photographer');
    expect(navigation.navigate).toHaveBeenCalledWith(
      'Photographer',
      expect.objectContaining({
        photographer: expect.objectContaining({ id: 'jane-doe' }),
      }),
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('photographer grid long-press wiring', () => {
  test('grid cards receive onLongPress', async () => {
    fetchPhotographerWallpapers.mockResolvedValue({
      items: [wallpaper()],
      page: 1,
      pageSize: 20,
      hasMore: false,
      partial: false,
      photographer: {
        provider: 'unsplash',
        id: 'jane-doe',
        name: 'Jane Doe',
        support: 'api',
      },
      fetchFailed: false,
      warning: null,
    });
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <FavoritesProvider>
            <PhotographerScreen
              route={{
                params: {
                  photographer: {
                    provider: 'unsplash',
                    id: 'jane-doe',
                    name: 'Jane Doe',
                    support: 'api',
                  },
                },
              }}
              navigation={{ push: jest.fn(), goBack: jest.fn() }}
            />
          </FavoritesProvider>
        </ThemeProvider>,
      );
    });
    const list = renderer.root.findByType(FlatList);
    const card = list.props
      .renderItem({ item: list.props.data[0] })
      .props.children.flatMap(column => column.props.children)[0];
    expect(typeof card.props.onLongPress).toBe('function');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
