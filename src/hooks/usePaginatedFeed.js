import { useCallback, useRef, useState } from 'react';
import {
  extractCursor,
  extractStopReason,
  resolveFeedContinuation,
} from '../utils/pagination';

// Cursor pages can overlap the previous page (provider offsets
// shift between calls), so appends dedupe by id — including
// duplicates inside the incoming page itself.
function dedupeById(incoming, existingIds = new Set()) {
  const seen = new Set(existingIds);
  const out = [];
  for (const item of incoming || []) {
    const id = item?.id;
    if (id != null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(item);
  }
  return out;
}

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
 * - fetchPage(targetPage, { cursor, replace }) per loadPage call
 *   (captures the exact selection the load was started for; cursor
 *   is the stored backend continuation for appends, null on
 *   replace — query/filter/category changes therefore never
 *   replay a stale cursor, and a missing cursor falls back to
 *   the page parameter),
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
  const [partial, setPartial] = useState(false);
  const [providerWarnings, setProviderWarnings] = useState([]);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(null);
  const [cursor, setCursorState] = useState(null);
  const [stopReason, setStopReason] = useState(null);
  const cursorRef = useRef(null);
  const setCursor = useCallback(next => {
    cursorRef.current = next || null;
    setCursorState(next || null);
  }, []);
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
      if (!replace) {
        setLoadMoreError(null);
      } else {
        // New selection / refresh / retry-from-page-1: the stored
        // cursor belongs to the previous selection and must never
        // be sent again. The response may issue a fresh one.
        setCursor(null);
        setStopReason(null);
      }
      const requestCursor = replace ? null : cursorRef.current;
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
        result = await fetchPage(targetPage, { cursor: requestCursor, replace });
      } catch (error) {
        if (seq === requestSeqRef.current && !isStale?.()) {
          if (manageLoading) {
            setLoading(false);
            setLoadingMore(false);
          }
          if (replace) {
            setFetchFailed(true);
          } else {
            // Preserve items/page/hasMore/cursor: retry must
            // request this same failed continuation, not skip it.
            setLoadMoreError(
              error?.message || 'Could not load more wallpapers.',
            );
          }
        }
        throw error;
      }

      if (seq !== requestSeqRef.current || isStale?.()) {
        return null;
      }

      const continuation = resolveFeedContinuation({
        meta: result.meta,
        items: result.items,
        pageSize,
        isOfflineFallback: result.isOfflineFallback,
        page: targetPage,
        partial: result.partial,
        cursor: extractCursor(result),
        stopReason: extractStopReason(result),
      });
      const failedAppend = !replace && Boolean(result.fetchFailed);
      const applyDefault = optionsRef.current.onResult?.(result, {
        targetPage,
        replace,
      });
      if (!failedAppend) {
        // Store the fresh continuation (null when exhausted /
        // depth-limited / offline / no cursor issued). Runs even
        // when onResult skipped the default update, so a
        // partial-empty replace (Photographer) still keeps its
        // Load More cursor after its clear(). A failed append
        // preserves the previous cursor for the footer retry.
        const customHasMore = optionsRef.current.resolveHasMoreFor
          ? optionsRef.current.resolveHasMoreFor(result, targetPage)
          : null;
        setCursor(
          customHasMore === false ? null : continuation.cursor,
        );
        setStopReason(continuation.stopReason);
      }
      if (applyDefault !== false) {
        setPartial(Boolean(result.partial));
        setProviderWarnings(result.providerWarnings || []);
        setServiceUnavailable(Boolean(result.serviceUnavailable));
        if (!replace && result.fetchFailed) {
          // Failed append (including partial-empty): keep the loaded
          // grid and last successful page/hasMore exactly as they
          // were, and expose an inline footer retry for targetPage.
          setLoadMoreError(
            result.warning || 'Could not load more wallpapers.',
          );
          setFetchFailed(false);
          setWarning(null);
        } else {
        setLoadMoreError(null);
        setIsOfflineFallback(Boolean(result.isOfflineFallback));
        setFetchFailed(Boolean(result.fetchFailed));
        setWarning(result.warning || null);
        setItems(prev => {
          if (replace) {
            return dedupeById(result.items);
          }
          return [
            ...prev,
            ...dedupeById(
              result.items,
              new Set(prev.map(item => item.id)),
            ),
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
            : continuation.hasMore,
        );
        }
      }

      if (manageLoading) {
        setLoading(false);
        setLoadingMore(false);
      }
      return result;
    },
    [pageSize, setCursor],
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
    setLoadMoreError(null);
    setPartial(false);
    setProviderWarnings([]);
    setServiceUnavailable(false);
    setCursor(null);
    setStopReason(null);
  }, [setCursor]);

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
    partial,
    providerWarnings,
    serviceUnavailable,
    loadMoreError,
    setLoadMoreError,
    cursor,
    setCursor,
    stopReason,
    setStopReason,
    loadPage,
    clear,
  };
}
