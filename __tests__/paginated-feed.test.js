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

  test('clear empties items/hasMore/loading, keeps warning surface', async () => {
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
    expect(ref.feed.loading).toBe(false);
    expect(ref.feed.loadingMore).toBe(false);
    expect(ref.feed.warning).toBe('offline');
  });

  // Search clear-all-filters: the in-flight search response must
  // not repopulate the cleared feed, and loading must not stick
  // (the stale response never clears it).
  test('clear during in-flight replace drops the stale response', async () => {
    const ref = harness();
    let resolveLoad;
    const pending = new Promise(resolve => {
      resolveLoad = resolve;
    });
    let load;
    act(() => {
      load = ref.feed.loadPage({ fetchPage: () => pending });
    });
    expect(ref.feed.loading).toBe(true);
    act(() => ref.feed.clear());
    expect(ref.feed.loading).toBe(false);
    let result;
    await act(async () => {
      resolveLoad(page(['stale']));
      result = await load;
    });
    expect(result).toBeNull();
    expect(ref.feed.items).toEqual([]);
    expect(ref.feed.hasMore).toBe(false);
    expect(ref.feed.loading).toBe(false);
  });

  // Same latent pattern via PhotographerScreen's clear() calls
  // (unsupported creator / fetch-failed): an in-flight load-more
  // landing after clear() stays dropped.
  test('clear during in-flight append drops the stale response', async () => {
    const ref = harness();
    await act(async () => {
      await ref.feed.loadPage({ fetchPage: async () => page(['a']) });
    });
    let resolveLoad;
    const pending = new Promise(resolve => {
      resolveLoad = resolve;
    });
    let load;
    act(() => {
      load = ref.feed.loadPage({
        targetPage: 2,
        replace: false,
        fetchPage: () => pending,
      });
    });
    expect(ref.feed.loadingMore).toBe(true);
    act(() => ref.feed.clear());
    expect(ref.feed.items).toEqual([]);
    expect(ref.feed.loadingMore).toBe(false);
    await act(async () => {
      resolveLoad(page(['b']));
      await load;
    });
    expect(ref.feed.items).toEqual([]);
    expect(ref.feed.hasMore).toBe(false);
    expect(ref.feed.loadingMore).toBe(false);
  });

  test('clear from onResult (Photographer fetch-failed) still ends loading', async () => {
    const ref = {};
    const harnessRef = harness({
      initialLoading: true,
      onResult: () => {
        ref.feed.clear();
        return false;
      },
    });
    ref.feed = harnessRef.feed;
    await act(async () => {
      await harnessRef.feed.loadPage({
        fetchPage: async () => page([], { fetchFailed: true }),
      });
    });
    expect(harnessRef.feed.items).toEqual([]);
    expect(harnessRef.feed.loading).toBe(false);
    expect(harnessRef.feed.loadingMore).toBe(false);
  });
});

describe('failed append preservation', () => {
  test('fetchFailed append keeps items/page/hasMore and sets loadMoreError; retry same page succeeds', async () => {
    const ref = harness();
    await act(async () => { await ref.feed.loadPage({ fetchPage: async () => page(['a']) }); });
    await act(async () => {
      await ref.feed.loadPage({ targetPage: 2, replace: false, fetchPage: async () => page([], { fetchFailed: true, warning: 'down', meta: { hasMore: false } }) });
    });
    expect(ref.feed.items.map(i=>i.id)).toEqual(['a']);
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.loadMoreError).toBe('down');
    await act(async () => {
      await ref.feed.loadPage({ targetPage: ref.feed.page + 1, replace: false, fetchPage: async () => page(['b'], { meta:{hasMore:false} }) });
    });
    expect(ref.feed.items.map(i=>i.id)).toEqual(['a','b']);
    expect(ref.feed.page).toBe(2);
    expect(ref.feed.loadMoreError).toBeNull();
  });
  test('thrown append preserves state and sets loadMoreError', async () => {
    const ref = harness();
    await act(async () => { await ref.feed.loadPage({ fetchPage: async () => page(['a']) }); });
    await act(async () => {
      await expect(ref.feed.loadPage({ targetPage: 2, replace: false, fetchPage: async () => { throw new Error('offline'); } })).rejects.toThrow('offline');
    });
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.loadMoreError).toBe('offline');
    expect(ref.feed.loadingMore).toBe(false);
  });
});
