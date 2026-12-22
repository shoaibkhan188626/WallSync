import { useCallback, useRef, useState } from 'react';
import { resolveHasMore } from '../utils/pagination';

export const FEED_PAGE_SIZE = 20;
export const FEED_MAX_PAGE = 100;

/**
 * Shared paginated-feed state machine for Discover / Search /
 * Photographer. Owns items/page/hasMore/loading flags, the
 * offline-fallback + warning surface, id-deduped appends and
 * stale-response dropping (request sequence + optional caller
 * isStale check, e.g. Discover's category/filter refs).
 *
 * Screen-specific behaviour stays in the screens via callbacks:
 * - fetchPage(targetPage) per loadPage call (captures the exact
 *   selection the load was started for),
 * - onStart({ targetPage, replace }) before the fetch,
 * - onResult(result, { targetPage, replace }) after a non-stale
 *   result; return false to skip the default items/page/hasMore
 *   update (Photographer's fetch-failed handling),
 * - resolveHasMoreFor / pageFor for feeds whose result shape
 *   differs from discover/search meta (Photographer).
 *
 * Loading flags: loadPage manages loading (replace) / loadingMore
 * (append) unless manageLoading is false (Discover drives its own
 * initial/switching/refreshing flags). A stale response never
 * clears the flags — the newer request that superseded it will.
 */
export function usePaginatedFeed({
  initialHasMore = false,
  initialLoading = false,
  pageSize = FEED_PAGE_SIZE,
  onStart,
  onResult,
  resolveHasMoreFor,
  pageFor,
} = {}) {
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loading, setLoading] = useState(initialLoading);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [warning, setWarning] = useState(null);
  const requestSeqRef = useRef(0);

  // Latest callbacks without changing loadPage identity, so screen
  // effects keyed on their own selection don't refire per render.
  const optionsRef = useRef({});
  optionsRef.current = { onStart, onResult, resolveHasMoreFor, pageFor };

  const loadPage = useCallback(
    async ({
      fetchPage,
      isStale,
      targetPage = 1,
      replace = true,
      manageLoading = true,
    }) => {
      const seq = ++requestSeqRef.current;
      optionsRef.current.onStart?.({ targetPage, replace });
      if (manageLoading) {
        if (replace) {
          setLoading(true);
        } else {
          setLoadingMore(true);
        }
      }

      let result;
      try {
        result = await fetchPage(targetPage);
      } catch (error) {
        if (manageLoading && seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
          setFetchFailed(true);
        }
        throw error;
      }

      if (seq !== requestSeqRef.current || isStale?.()) {
        return null;
      }

      const applyDefault = optionsRef.current.onResult?.(result, {
        targetPage,
        replace,
      });
      if (applyDefault !== false) {
        setIsOfflineFallback(Boolean(result.isOfflineFallback));
        setFetchFailed(Boolean(result.fetchFailed));
        setWarning(result.warning || null);
        setItems(prev => {
          if (replace) {
            return result.items;
          }
          const existingIds = new Set(prev.map(item => item.id));
          return [
            ...prev,
            ...result.items.filter(item => !existingIds.has(item.id)),
          ];
        });
        setPage(
          optionsRef.current.pageFor
            ? optionsRef.current.pageFor(result, targetPage)
            : targetPage,
        );
        setHasMore(
          optionsRef.current.resolveHasMoreFor
            ? optionsRef.current.resolveHasMoreFor(result, targetPage)
            : resolveHasMore({
                meta: result.meta,
                items: result.items,
                pageSize,
                isOfflineFallback: result.isOfflineFallback,
                page: targetPage,
              }),
        );
      }

      if (manageLoading) {
        setLoading(false);
        setLoadingMore(false);
      }
      return result;
    },
    [pageSize],
  );

  // Empty the feed (Search with every filter cleared, unsupported
  // photographer). Bumping the request sequence is essential: a
  // load already in flight must land as stale, otherwise its
  // response repopulates the just-cleared feed. Loading flags are
  // reset here too, because that stale response will (correctly)
  // never clear them. The warning/offline surface is left alone.
  // Safe to call from onResult (Photographer fetch-failed): the
  // sequence check for the current load already passed, and
  // loadPage still clears the loading flags after onResult returns.
  const clear = useCallback(() => {
    requestSeqRef.current += 1;
    setItems([]);
    setHasMore(false);
    setLoading(false);
    setLoadingMore(false);
  }, []);

  return {
    items,
    setItems,
    page,
    setPage,
    hasMore,
    setHasMore,
    loading,
    setLoading,
    loadingMore,
    setLoadingMore,
    isOfflineFallback,
    fetchFailed,
    warning,
    loadPage,
    clear,
  };
}
