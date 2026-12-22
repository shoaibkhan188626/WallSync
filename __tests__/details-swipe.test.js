/**
 * Details swipe actions: left/right next/previous within the
 * loaded list the user came from, swipe-down close, double-tap
 * favourite. Pure gesture decisions live in utils/detailsSwipe;
 * screen tests drive the real PanResponder handlers.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { WallpaperDetailsScreen } from '../src/features/wallpaper-details/screens/WallpaperDetailsScreen';
import {
  buildDetailsListContext,
  DOUBLE_TAP_WINDOW_MS,
  normalizeDetailsListContext,
  resolveDetailsSwipe,
  resolveNeighbourIndex,
  resolveTap,
} from '../src/utils/detailsSwipe';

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

const item = id => ({
  id,
  source: {
    provider: 'unsplash',
    previewUrl: `https://example.org/${id}.jpg`,
    originalUrl: `https://example.org/${id}-full.jpg`,
    photographer: 'Jane Doe',
  },
  license: { type: 'Unsplash License', attributionRequired: false },
  metadata: {
    title: `Photo ${id}`,
    categories: ['nature'],
    tags: [],
    width: 1600,
    height: 2400,
    dominantColor: '#141824',
  },
});

const items = [item('a'), item('b'), item('c')];

describe('detailsSwipe helpers', () => {
  test('builds a windowed context and rejects unknown wallpaper', () => {
    const many = Array.from({ length: 80 }, (_, i) => item(`w${i}`));
    const ctx = buildDetailsListContext(many, many[40], 'discover');
    expect(ctx.items).toHaveLength(51);
    expect(ctx.items[ctx.index].id).toBe('w40');
    expect(ctx.source).toBe('discover');
    expect(buildDetailsListContext(items, item('zzz'))).toBeNull();
    expect(buildDetailsListContext(null, items[0])).toBeNull();
  });

  test('normalize re-finds index by id and drops absent wallpaper', () => {
    const ctx = normalizeDetailsListContext(
      { items, index: 0, source: 'search' },
      items[2],
    );
    expect(ctx.index).toBe(2);
    expect(
      normalizeDetailsListContext({ items, index: 0 }, item('zzz')),
    ).toBeNull();
    expect(normalizeDetailsListContext(null, items[0])).toBeNull();
  });

  test('swipe resolution: direction, flick, dominance, close, zoom guard', () => {
    expect(resolveDetailsSwipe({ dx: -120, dy: 10 })).toBe('next');
    expect(resolveDetailsSwipe({ dx: 120, dy: -10 })).toBe('previous');
    expect(resolveDetailsSwipe({ dx: -40, dy: 0, vx: -0.9 })).toBe('next');
    expect(resolveDetailsSwipe({ dx: -40, dy: 0, vx: -0.1 })).toBe('none');
    // Diagonal drags are not wallpaper swipes.
    expect(resolveDetailsSwipe({ dx: -120, dy: 110 })).toBe('none');
    expect(resolveDetailsSwipe({ dx: 10, dy: 140 })).toBe('close');
    expect(resolveDetailsSwipe({ dx: 0, dy: 70, vy: 1.2 })).toBe('close');
    expect(resolveDetailsSwipe({ dx: 0, dy: -140 })).toBe('none');
    // Zoomed: pan owns the drag.
    expect(resolveDetailsSwipe({ dx: -160, dy: 0, scale: 2 })).toBe('none');
    expect(resolveDetailsSwipe({ dx: 0, dy: 180, scale: 1.5 })).toBe('none');
  });

  test('neighbour bounds: no wrap-around', () => {
    expect(resolveNeighbourIndex(0, 'next', 3)).toEqual(
      expect.objectContaining({ index: 1, moved: true }),
    );
    expect(resolveNeighbourIndex(2, 'next', 3)).toEqual(
      expect.objectContaining({ index: 2, moved: false, atEnd: true }),
    );
    expect(resolveNeighbourIndex(0, 'previous', 3)).toEqual(
      expect.objectContaining({ index: 0, moved: false, atStart: true }),
    );
  });

  test('tap resolution: single, double-favourite, double-reset-zoom', () => {
    expect(resolveTap({ now: 1000, lastTapAt: 0 })).toBe('single');
    expect(resolveTap({ now: 1200, lastTapAt: 1000 })).toBe(
      'double-favourite',
    );
    expect(resolveTap({ now: 1200, lastTapAt: 1000, scale: 2.4 })).toBe(
      'double-reset-zoom',
    );
    expect(resolveTap({ now: 2000, lastTapAt: 1000 })).toBe('single');
  });
});

async function renderDetails(params, navigation) {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <WallpaperDetailsScreen
            route={{ params }}
            navigation={navigation}
          />
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  return renderer;
}

const nav = () => ({ goBack: jest.fn(), push: jest.fn(), navigate: jest.fn() });

const textValues = root =>
  root
    .findAll(node => typeof node.props?.children === 'string')
    .map(node => node.props.children);

const canvasHandlers = root =>
  root.findAll(node => typeof node.props?.onResponderRelease === 'function')[0]
    .props;

const touchEvent = (dx = 0, dy = 0) => ({
  nativeEvent: { touches: [{ pageX: 0, pageY: 0 }] },
  touchHistory: {
    touchBank: [
      {
        touchActive: true,
        startPageX: 0,
        startPageY: 0,
        currentPageX: dx,
        currentPageY: dy,
        previousPageX: 0,
        previousPageY: 0,
        startTimeStamp: 0,
        currentTimeStamp: 100,
        previousTimeStamp: 0,
      },
    ],
    numberActiveTouches: 1,
    indexOfSingleActiveTouch: 0,
    mostRecentTimeStamp: 100,
  },
});

async function gesture(root, { dx = 0, dy = 0, vx = 0, vy = 0 }) {
  const handlers = canvasHandlers(root);
  await ReactTestRenderer.act(async () => {
    handlers.onResponderGrant(touchEvent(), {});
    // PanResponder derives dx/dy/vx/vy from touchHistory travel.
    handlers.onResponderMove(touchEvent(dx, dy), {});
    handlers.onResponderRelease(touchEvent(dx, dy), {});
  });
}

async function tap(root) {
  const handlers = canvasHandlers(root);
  const event = touchEvent();
  await ReactTestRenderer.act(async () => {
    handlers.onResponderGrant(event, {});
    handlers.onResponderRelease(event, { dx: 0, dy: 0, vx: 0, vy: 0 });
  });
}

describe('Details swipe actions', () => {
  test('swipe left/right walks the list, resets HD state, stops at ends', async () => {
    const navigation = nav();
    const renderer = await renderDetails(
      {
        wallpaper: items[0],
        listContext: buildDetailsListContext(items, items[0], 'discover'),
      },
      navigation,
    );
    const root = renderer.root;
    expect(textValues(root)).toContain('Photo a');
    expect(textValues(root)).toContain('1 / 3');

    // Mark HD loaded, then swipe: the next wallpaper must start
    // from the loading badge again, not inherit loaded state.
    const images = root.findAll(
      node => node.props?.source?.uri === 'https://example.org/a-full.jpg',
    );
    await ReactTestRenderer.act(async () => {
      images[0].props.onLoad();
    });
    expect(textValues(root).some(t => t.startsWith('HD ·'))).toBe(true);

    await gesture(root, { dx: -140, dy: 8 });
    expect(textValues(root)).toContain('Photo b');
    expect(textValues(root)).toContain('2 / 3');
    expect(textValues(root).some(t => t.startsWith('HD ·'))).toBe(false);

    await gesture(root, { dx: -140, dy: 0 });
    expect(textValues(root)).toContain('Photo c');

    // End of list: honest status, no wrap to the first wallpaper.
    await gesture(root, { dx: -140, dy: 0 });
    expect(textValues(root)).toContain('Photo c');
    expect(textValues(root)).toContain('Last wallpaper in this list.');

    await gesture(root, { dx: 140, dy: 0 });
    expect(textValues(root)).toContain('Photo b');
    await gesture(root, { dx: 140, dy: 0 });
    await gesture(root, { dx: 140, dy: 0 });
    expect(textValues(root)).toContain('Photo a');
    expect(textValues(root)).toContain('First wallpaper in this list.');

    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('swipe down closes; sub-threshold drag does nothing', async () => {
    const navigation = nav();
    const renderer = await renderDetails(
      {
        wallpaper: items[1],
        listContext: buildDetailsListContext(items, items[1], 'search'),
      },
      navigation,
    );
    await gesture(renderer.root, { dx: -30, dy: 20 });
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(textValues(renderer.root)).toContain('Photo b');

    await gesture(renderer.root, { dx: 6, dy: 160 });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('without list context, horizontal swipe explains itself', async () => {
    const navigation = nav();
    const renderer = await renderDetails(
      { wallpaper: items[0] },
      navigation,
    );
    await gesture(renderer.root, { dx: -140, dy: 0 });
    expect(textValues(renderer.root)).toContain('Photo a');
    expect(textValues(renderer.root)).toContain(
      'Open from a list to swipe between wallpapers.',
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('double-tap toggles favourite with toast; single tap toggles HUD', async () => {
    // Fake timers: tap disambiguation compares Date.now() against
    // the 260ms double-tap window, so with real timers a loaded
    // CI machine could stretch the gap between the two awaited
    // taps past the window and turn the double-tap into two
    // single taps (the flake), and the HUD assertion depended on
    // a real 400ms sleep. Frozen time makes both deterministic.
    // Do not fake the scheduler primitives React's act() flushes
    // through: faking setImmediate/queueMicrotask can leave an
    // awaited act() pending forever (suite hang on loaded CI),
    // while Date/setTimeout are all this test needs frozen.
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'],
    });
    try {
      const navigation = nav();
      const renderer = await renderDetails(
        {
          wallpaper: items[0],
          listContext: buildDetailsListContext(items, items[0], 'discover'),
        },
        navigation,
      );
      const root = renderer.root;

      await tap(root);
      await tap(root);
      expect(textValues(root)).toContain('Added to favourites.');

      await tap(root);
      await tap(root);
      expect(textValues(root)).toContain('Removed from favourites.');

      // Single tap: HUD hides after the double-tap window.
      const boxNoneCount = () =>
        root.findAll(node => node.props?.pointerEvents === 'box-none').length;
      const before = boxNoneCount();
      await tap(root);
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(DOUBLE_TAP_WINDOW_MS + 50);
      });
      expect(boxNoneCount()).toBeLessThan(before);

      await ReactTestRenderer.act(async () => renderer.unmount());
    } finally {
      jest.useRealTimers();
    }
  });

  test('accessibility adjustable actions move between wallpapers', async () => {
    const navigation = nav();
    const renderer = await renderDetails(
      {
        wallpaper: items[0],
        listContext: buildDetailsListContext(items, items[0], 'favourites'),
      },
      navigation,
    );
    const root = renderer.root;
    const pill = root.findAll(
      node => node.props?.accessibilityRole === 'adjustable',
    )[0];
    expect(pill.props.accessibilityLabel).toContain('Wallpaper 1 of 3');
    expect(pill.props.accessibilityActions).toEqual([
      { name: 'increment', label: 'Next wallpaper' },
      { name: 'decrement', label: 'Previous wallpaper' },
    ]);
    await ReactTestRenderer.act(async () => {
      pill.props.onAccessibilityAction({
        nativeEvent: { actionName: 'increment' },
      });
    });
    expect(textValues(root)).toContain('Photo b');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
