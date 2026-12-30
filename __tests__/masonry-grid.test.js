/**
 * Masonry staggered grid: height assignment, column balance,
 * segment stability and listContext index correctness.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { FlatList } from 'react-native';
import {
  masonryAspectRatio,
  distributeMasonryColumns,
  buildMasonrySegments,
  MASONRY_MIN_ASPECT,
  MASONRY_MAX_ASPECT,
  MASONRY_SEGMENT_SIZE,
} from '../src/utils/masonry';
import { buildDetailsListContext } from '../src/utils/detailsSwipe';
import { MasonryWallpaperGrid } from '../src/components/ui/MasonryWallpaperGrid';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';

const wallpaper = (id, width = 1080, height = 1920) => ({
  id,
  source: {
    provider: 'unsplash',
    previewUrl: `https://example.com/${id}.jpg`,
    originalUrl: `https://example.com/${id}-full.jpg`,
    photographer: 'Jane Doe',
  },
  metadata: { title: `Wall ${id}`, width, height, dominantColor: null },
});

const items = count =>
  Array.from({ length: count }, (_, i) => wallpaper(`w${i}`));

describe('masonryAspectRatio', () => {
  test('known dimensions: bounded, stable, varied across ids', () => {
    const aspects = items(20).map(masonryAspectRatio);
    aspects.forEach(aspect => {
      expect(aspect).toBeGreaterThanOrEqual(MASONRY_MIN_ASPECT);
      expect(aspect).toBeLessThanOrEqual(MASONRY_MAX_ASPECT);
    });
    // Same input, same height — no layout jumping between renders.
    expect(masonryAspectRatio(wallpaper('w3'))).toBe(
      masonryAspectRatio(wallpaper('w3')),
    );
    // Identical portrait ratios still stagger.
    expect(new Set(aspects.map(a => a.toFixed(3))).size).toBeGreaterThan(5);
  });

  test('extreme dimensions are clamped, never extreme crops', () => {
    expect(masonryAspectRatio(wallpaper('wide', 4000, 1000))).toBe(
      MASONRY_MAX_ASPECT,
    );
    expect(masonryAspectRatio(wallpaper('tall', 500, 4000))).toBe(
      MASONRY_MIN_ASPECT,
    );
  });

  test('unknown dimensions: deterministic bounded pick', () => {
    const unknown = wallpaper('nasa_1', null, null);
    const aspect = masonryAspectRatio(unknown);
    expect(aspect).toBe(masonryAspectRatio(wallpaper('nasa_1', null, null)));
    expect(aspect).toBeGreaterThanOrEqual(MASONRY_MIN_ASPECT);
    expect(aspect).toBeLessThanOrEqual(MASONRY_MAX_ASPECT);
  });
});

describe('distributeMasonryColumns', () => {
  test('balances columns and preserves order within each', () => {
    const list = items(12);
    const { columns, heights } = distributeMasonryColumns(list);
    expect(columns).toHaveLength(2);
    const placed = columns.flat();
    expect(placed).toHaveLength(12);
    // Optimal partition: segment ends near-flush, no
    // card-height blank gap under the shorter column.
    expect(Math.abs(heights[0] - heights[1])).toBeLessThan(0.35);
    expect(columns[0][0].index).toBe(0);
    columns.forEach(column => {
      const indices = column.map(entry => entry.index);
      expect(indices).toEqual([...indices].sort((a, b) => a - b));
    });
    // First two items seed left and right columns.
    expect(columns[0][0].index).toBe(0);
    expect(columns[1][0].index).toBe(1);
  });

  test('entries carry original index for listContext correctness', () => {
    const list = items(30);
    const segments = buildMasonrySegments(list);
    const entries = segments.flatMap(segment => segment.columns.flat());
    expect(entries).toHaveLength(30);
    entries.forEach(entry => {
      expect(list[entry.index].id).toBe(entry.item.id);
      const context = buildDetailsListContext(list, entry.item, 'discover');
      expect(context.items[context.index].id).toBe(entry.item.id);
    });
  });
});

describe('buildMasonrySegments', () => {
  test('segments are index-based and stable when appending pages', () => {
    const first = buildMasonrySegments(items(20));
    const appended = buildMasonrySegments(items(40));
    expect(first[0].key).toBe('masonry-0');
    expect(first[1].key).toBe(`masonry-${MASONRY_SEGMENT_SIZE}`);
    // Appending never reshuffles the first segment's placement.
    expect(
      appended[0].columns.map(column => column.map(e => e.item.id)),
    ).toEqual(first[0].columns.map(column => column.map(e => e.item.id)));
  });

  test('empty and single-item lists', () => {
    expect(buildMasonrySegments([])).toEqual([]);
    expect(buildMasonrySegments(null)).toEqual([]);
    const single = buildMasonrySegments(items(1));
    expect(single).toHaveLength(1);
    expect(single[0].columns[0]).toHaveLength(1);
    expect(single[0].columns[1]).toHaveLength(0);
  });
});

describe('MasonryWallpaperGrid', () => {
  test('renders cards with varied aspect ratios and passes taps through', async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <MasonryWallpaperGrid
            items={items(6)}
            isFavorite={id => id === 'w1'}
            onToggleFavorite={() => {}}
            onPress={onPress}
            onLongPress={onLongPress}
          />
        </ThemeProvider>,
      );
    });
    const list = renderer.root.findByType(FlatList);
    expect(list.props.numColumns).toBeUndefined();
    expect(list.props.data).toHaveLength(1); // one virtualized segment
    // FlatList does not render cells without layout in the test
    // renderer; inspect the segment element tree directly.
    const segmentElement = list.props.renderItem({
      item: list.props.data[0],
    });
    const cards = segmentElement.props.children.flatMap(
      column => column.props.children,
    );
    expect(cards).toHaveLength(6);
    expect(cards[0].type).toBe(WallpaperCard);
    const aspects = cards.map(card => card.props.aspectRatio);
    expect(new Set(aspects.map(a => a.toFixed(3))).size).toBeGreaterThan(1);
    expect(
      cards.find(card => card.props.wallpaper.id === 'w1').props.isFavorite,
    ).toBe(true);
    await ReactTestRenderer.act(async () => {
      cards[0].props.onPress(cards[0].props.wallpaper);
      cards[0].props.onLongPress(cards[0].props.wallpaper);
    });
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
