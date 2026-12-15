import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { usePaginatedFeed } from '../src/hooks/usePaginatedFeed';

const item = id => ({ id });
const page = (ids, extra = {}) => ({
  items: ids.map(item),
  meta: { hasMore: true },
  fetchFailed: false,
  isOfflineFallback: false,
  ...extra,
});

function harness(options) {
  const ref = {};
  function Probe() {
    ref.feed = usePaginatedFeed(options);
    return null;
  }
  act(() => {
    TestRenderer.create(<Probe />);
  });
  return ref;
}

describe('usePaginatedFeed', () => {
  test('replace then append dedupes by id and tracks page/hasMore', async () => {
    const ref = harness();
    const feed = () => ref.feed;
    await act(async () => {
      await feed().loadPage({ fetchPage: async () => page(['a', 'b']) });
    });
    expect(feed().items.map(i => i.id)).toEqual(['a', 'b']);
    expect(feed().hasMore).toBe(true);
    expect(feed().loading).toBe(false);

    await act(async () => {
      await feed().loadPage({
        targetPage: 2,
        replace: false,
        fetchPage: async () =>
          page(['b', 'c'], { meta: { hasMore: false } }),
      });
    });
    expect(feed().items.map(i => i.id)).toEqual(['a', 'b', 'c']);
    expect(feed().page).toBe(2);
    expect(feed().hasMore).toBe(false);
    expect(feed().loadingMore).toBe(false);
  });

  test('stale response is dropped and does not clear loading', async () => {
    const ref = harness();
    let resolveFirst;
    const first = new Promise(resolve => {
      resolveFirst = resolve;
    });
    let firstLoad;
    act(() => {
      firstLoad = ref.feed.loadPage({ fetchPage: () => first });
    });
    await act(async () => {
      await ref.feed.loadPage({ fetchPage: async () => page(['new']) });
    });
    await act(async () => {
      resolveFirst(page(['old']));
      await firstLoad;
    });
    expect(ref.feed.items.map(i => i.id)).toEqual(['new']);
    expect(ref.feed.loading).toBe(false);
  });

  test('isStale caller check drops the result (Discover filters)', async () => {
    const ref = harness({ initialHasMore: true });
    await act(async () => {
      const result = await ref.feed.loadPage({
        fetchPage: async () => page(['x']),
        isStale: () => true,
        manageLoading: false,
      });
      expect(result).toBeNull();
    });
    expect(ref.feed.items).toEqual([]);
    expect(ref.feed.hasMore).toBe(true);
  });

  test('onResult returning false skips default update (Photographer error)', async () => {
    const onResult = jest.fn(() => false);
    const ref = harness({ initialLoading: true, onResult });
    await act(async () => {
      await ref.feed.loadPage({
        fetchPage: async () => page([], { fetchFailed: true }),
      });
    });
    expect(onResult).toHaveBeenCalled();
    expect(ref.feed.items).toEqual([]);
    expect(ref.feed.fetchFailed).toBe(false);
    expect(ref.feed.loading).toBe(false);
  });

  test('clear empties items and hasMore only', async () => {
    const ref = harness();
    await act(async () => {
      await ref.feed.loadPage({
        fetchPage: async () =>
          page(['a'], { warning: 'offline', isOfflineFallback: true }),
      });
    });
    act(() => ref.feed.clear());
    expect(ref.feed.items).toEqual([]);
    expect(ref.feed.hasMore).toBe(false);
    expect(ref.feed.warning).toBe('offline');
  });
});
