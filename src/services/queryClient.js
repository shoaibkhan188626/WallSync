import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';

/**
 * App-side server-state cache (TanStack Query).
 *
 * The backend already caches feed pages in KV (discover 15 min,
 * search 10 min); this layer mirrors those windows on-device so
 * switching category/filter, going back to a search, or reopening
 * the app renders instantly instead of refetching, and identical
 * concurrent requests (e.g. Discover + automation sync) dedupe
 * into one network call.
 *
 * Only complete, non-empty feed results are kept: partial,
 * offline-fallback and failed results are evicted immediately so
 * an incomplete page can never stick for the stale window, and
 * the persister applies the same rule before writing to disk.
 * Pull-to-refresh passes forceRefresh, which invalidates the
 * exact key and refetches (the backend refresh signal is sent
 * as before).
 */

export const QUERY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const FEED_STALE_TIMES = {
  discover: 15 * 60 * 1000,
  search: 10 * 60 * 1000,
  photographer: 15 * 60 * 1000,
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: QUERY_CACHE_MAX_AGE_MS,
      retry: 1,
      // React Native has no window focus; reconnect refetch is
      // handled by the screens' own retry surfaces.
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  },
});

export const queryPersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: '@wallsync/query-cache-v1',
  throttleTime: 1000,
});

export function isCacheableFeedResult(result) {
  return Boolean(
    result &&
      Array.isArray(result.items) &&
      result.items.length > 0 &&
      !result.partial &&
      !result.fetchFailed &&
      !result.isOfflineFallback &&
      !result.serviceUnavailable,
  );
}

export function shouldPersistQuery(query) {
  return (
    query?.state?.status === 'success' &&
    isCacheableFeedResult(query.state.data)
  );
}

// Screens fetch imperatively on mount, which can race the
// persisted-cache restore. cachedFeedQuery waits for the restore
// signal from AppProviders (bounded, so a restore failure can
// never block the feed) before reading the cache.
let resolveRestore;
const restorePromise = new Promise(resolve => {
  resolveRestore = resolve;
});

export function markQueryRestoreComplete() {
  resolveRestore();
}

function waitForRestore(timeoutMs = 1500) {
  return Promise.race([
    restorePromise,
    new Promise(resolve => setTimeout(resolve, timeoutMs)),
  ]);
}

/**
 * Run a feed fetch through the query cache. queryFn returns the
 * wallpaperApi result shape and does not throw for network
 * failures (it returns the offline/partial surface), so caching
 * decisions are made on the result, not on exceptions.
 *
 * Disabled under Jest by default: the existing service tests
 * mock fetch and expect every call to hit it. Cache behaviour
 * itself is covered by app-caching tests with an explicit
 * client + enabled flag.
 */
export async function cachedFeedQuery({
  queryKey,
  queryFn,
  staleTime,
  forceRefresh = false,
  client = queryClient,
  enabled,
}) {
  const cacheEnabled =
    enabled !== undefined ? enabled : process.env.NODE_ENV !== 'test';
  if (!cacheEnabled) {
    return queryFn();
  }
  if (client === queryClient) {
    await waitForRestore();
  }
  if (forceRefresh) {
    await client.invalidateQueries({ queryKey, exact: true });
  }
  const result = await client.fetchQuery({
    queryKey,
    queryFn,
    staleTime: forceRefresh ? 0 : staleTime,
    gcTime: QUERY_CACHE_MAX_AGE_MS,
    retry: 0,
  });
  if (!isCacheableFeedResult(result)) {
    client.removeQueries({ queryKey, exact: true });
  }
  return result;
}
