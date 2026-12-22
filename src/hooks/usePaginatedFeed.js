import { useCallback, useRef, useState } from 'react';
import {
  cursorErrorFromError,
  extractCursor,
  extractCursorError,
  extractStopReason,
  isContinuableStopReason,
  isPreserveCursorError,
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
// Empty budget/deadline appends advance via their cursor, but an
// unchanged list can re-fire onEndReached immediately: cap
// consecutive empty advances, then pause with an explicit manual
// retry instead of auto-looping through the whole page range.
export const MAX_EMPTY_APPEND_ADVANCES = 3;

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
  const [allProvidersFailed, setAllProvidersFailed] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(null);
  const [cursor, setCursorState] = useState(null);
  const [stopReason, setStopReason] = useState(null);
  const [cursorError, setCursorError] = useState(null);
  const [cached, setCached] = useState(false);
  const [cachePartial, setCachePartial] = useState(false);
  const emptyAppendStreakRef = useRef(0);
  const emptyAppendPausedRef = useRef(false);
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
        // A new append attempt supersedes the previous cursor
        // state; a fresh failure re-sets it below.
        setCursorError(null);
        if (emptyAppendPausedRef.current) {
          // Screens block onEndReached while the pause error shows,
          // so this append is the manual retry: fresh empty budget.
          emptyAppendPausedRef.current = false;
          emptyAppendStreakRef.current = 0;
        }
      } else {
        emptyAppendStreakRef.current = 0;
        emptyAppendPausedRef.current = false;
        setCursorError(null);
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
        result = await fetchPage(targetPage, {
          cursor: requestCursor,
          replace,
        });
      } catch (error) {
        if (seq === requestSeqRef.current && !isStale?.()) {
          if (manageLoading) {
            setLoading(false);
            setLoadingMore(false);
          }
          // Expired/invalid cursor (code or 410): the stored
          // token is dead — clear it and end the walk explicitly,
          // footer offers refresh/restart. Cursor-store
          // unavailable (503, restart:false) is transient: the
          // stored cursor + hasMore are preserved untouched so
          // the footer retries the SAME continuation.
          const thrownCursorError = cursorErrorFromError(error, {
            hadCursor: Boolean(requestCursor),
          });
          if (thrownCursorError) {
            if (!isPreserveCursorError(thrownCursorError)) {
              setCursor(null);
              setHasMore(false);
            }
            setCursorError(thrownCursorError);
            setWarning(thrownCursorError.message);
            if (!replace) setLoadMoreError(thrownCursorError.message);
          }
          if (replace) {
            setFetchFailed(true);
          } else if (!thrownCursorError) {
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
        // Photographer results carry hasMore top-level; honour it
        // when meta omits it (a live cursor still wins over false).
        meta:
          result.meta?.hasMore === undefined &&
          typeof result.hasMore === 'boolean'
            ? { ...(result.meta || {}), hasMore: result.hasMore }
            : result.meta,
        items: result.items,
        pageSize,
        isOfflineFallback: result.isOfflineFallback,
        page: targetPage,
        partial: result.partial,
        cursor: extractCursor(result),
        stopReason: extractStopReason(result),
        cursorError: result.cursorError ?? extractCursorError(result),
        allProvidersFailed: Boolean(
          result.allProvidersFailed ?? result.meta?.allProvidersFailed,
        ),
        serviceUnavailable: Boolean(
          result.serviceUnavailable ?? result.meta?.serviceUnavailable,
        ),
      });
      const resultItems = Array.isArray(result.items) ? result.items : [];
      // Empty budget/deadline append (WS29): an empty page carrying
      // a continuation cursor / retryable stopReason is progress,
      // not a failed append. It must advance (new cursor + page)
      // instead of preserving the old cursor and retrying the same
      // empty page forever. Same cursor back = no progress: pause
      // explicitly rather than loop.
      // Complete failure (all providers failed / service down) is
      // never empty-page progress, even with a cursor/hasMore: the
      // append fails in place and the footer retries the same
      // page+cursor instead of advancing past an unanswered page.
      const completeFailure = Boolean(
        result.allProvidersFailed ||
          result.meta?.allProvidersFailed ||
          result.serviceUnavailable ||
          result.meta?.serviceUnavailable,
      );
      const continuableEmptyAppend =
        !replace &&
        resultItems.length === 0 &&
        !completeFailure &&
        !continuation.cursorError &&
        !continuation.terminal &&
        Boolean(
          continuation.cursor ||
            isContinuableStopReason(continuation.stopReason) ||
            (result.partial && (result.meta?.hasMore || result.hasMore)),
        );
      const emptyAppendNoProgress =
        continuableEmptyAppend &&
        Boolean(continuation.cursor) &&
        continuation.cursor === requestCursor;
      const failedAppend =
        !replace && Boolean(result.fetchFailed) && !continuableEmptyAppend;
      const applyDefault = optionsRef.current.onResult?.(result, {
        targetPage,
        replace,
        continuation,
        continuableEmptyAppend,
        completeFailure,
        cursorError: continuation.cursorError,
        cachePartial: Boolean(result.cachePartial),
      });
      const preserveCursorError = isPreserveCursorError(
        continuation.cursorError,
      );
      if (continuation.cursorError && !preserveCursorError) {
        // Dead cursor (too large / expired / invalid): end the
        // walk explicitly regardless of onResult skipping the
        // default update (Photographer fetch-failed appends return
        // false — without this the footer kept offering Load More
        // and replayed the dead token forever). Grid/page stay;
        // screens offer refresh/restart from the cursorError state.
        setCursor(null);
        setStopReason(continuation.stopReason);
        setCursorError(continuation.cursorError);
        setHasMore(false);
        if (!replace) {
          setWarning(continuation.cursorError.message);
          setLoadMoreError(continuation.cursorError.message);
        }
      } else if (continuation.cursorError && preserveCursorError) {
        // Cursor store unavailable (503): preserve the stored
        // cursor + hasMore for a same-continuation retry — never
        // clear into a restart. Runs regardless of onResult
        // skipping the default update, exactly like the restart
        // branch. The API echoes the request cursor; fall back to
        // the stored one for results that do not.
        setCursor(
          continuation.cursor || requestCursor || cursorRef.current,
        );
        setStopReason(continuation.stopReason);
        setCursorError(continuation.cursorError);
        if (!replace) {
          if (continuation.cursor || requestCursor || cursorRef.current) {
            setHasMore(true);
          }
          setWarning(continuation.cursorError.message);
          if (result.fetchFailed) {
            setLoadMoreError(continuation.cursorError.message);
          }
        }
      } else if (!failedAppend) {
        // Store the fresh continuation (null when exhausted /
        // depth-limited / offline / no cursor issued). Runs even
        // when onResult skipped the default update, so a
        // partial-empty replace (Photographer) still keeps its
        // Load More cursor after its clear(). A failed append
        // preserves the previous cursor for the footer retry.
        const customHasMore = optionsRef.current.resolveHasMoreFor
          ? optionsRef.current.resolveHasMoreFor(result, targetPage)
          : null;
        // A live cursor is a continuation even if a screen's
        // hasMore resolver read a stale hasMore=false (the
        // Photographer budget-page bug): never null the cursor
        // while it can still continue the feed.
        setCursor(
          customHasMore === false && !continuation.cursor
            ? null
            : continuation.cursor,
        );
        setStopReason(continuation.stopReason);
        setCursorError(continuation.cursorError);
      }
      if (applyDefault !== false) {
        if (!failedAppend) {
          // Cache/partial flags describe the whole loaded feed, not
          // just the last page: a partial/cached-partial first page
          // followed by a complete append is still an incomplete
          // feed, so appends OR the flags in (replace resets them).
          // A failed append preserves the loaded feed's flags exactly
          // (handled by skipping this block) instead of letting the
          // failed page rewrite them. Explicit cachePartial implies
          // cached+partial, whichever surface spelled it.
          const resultCachePartial = Boolean(
            result.cachePartial || result.meta?.cachePartial,
          );
          const resultPartial = Boolean(
            result.partial || result.meta?.partial || resultCachePartial,
          );
          const resultCached = Boolean(
            result.cached || result.meta?.cached || resultCachePartial,
          );
          const resultAllFailed = Boolean(
            result.allProvidersFailed || result.meta?.allProvidersFailed,
          );
          const resultServiceUnavailable = Boolean(
            result.serviceUnavailable || result.meta?.serviceUnavailable,
          );
          if (replace) {
            setPartial(resultPartial);
            setCached(resultCached);
            setCachePartial(
              resultCachePartial || (resultCached && resultPartial),
            );
            setProviderWarnings(result.providerWarnings || []);
            setServiceUnavailable(resultServiceUnavailable);
            setAllProvidersFailed(resultAllFailed);
          } else {
            setPartial(prev => prev || resultPartial);
            setCached(prev => prev || resultCached);
            setCachePartial(
              prev =>
                prev || resultCachePartial || (resultCached && resultPartial),
            );
            setProviderWarnings(prev => {
              const merged = [...prev];
              for (const providerWarning of result.providerWarnings || []) {
                if (
                  !merged.some(
                    w =>
                      w?.provider === providerWarning?.provider &&
                      w?.message === providerWarning?.message,
                  )
                ) {
                  merged.push(providerWarning);
                }
              }
              return merged;
            });
            setServiceUnavailable(
              prev =>
                resultServiceUnavailable || (prev && resultItems.length === 0),
            );
            setAllProvidersFailed(prev => prev || resultAllFailed);
          }
        }
        if (continuableEmptyAppend && !emptyAppendNoProgress) {
          // Advance: keep the loaded grid, move page + cursor to
          // the new continuation, stay continuable. Pause after a
          // streak of empty advances so onEndReached cannot
          // auto-loop; the footer retry resumes manually.
          emptyAppendStreakRef.current += 1;
          const paused =
            emptyAppendStreakRef.current >= MAX_EMPTY_APPEND_ADVANCES &&
            continuation.hasMore;
          emptyAppendPausedRef.current = paused;
          setFetchFailed(false);
          setWarning(result.warning || null);
          setIsOfflineFallback(Boolean(result.isOfflineFallback));
          setPage(
            optionsRef.current.pageFor
              ? optionsRef.current.pageFor(result, targetPage)
              : targetPage,
          );
          setHasMore(continuation.hasMore);
          setLoadMoreError(
            paused
              ? 'Wallpaper sources returned several empty pages in a row, so loading paused. Tap retry to continue.'
              : null,
          );
        } else if (emptyAppendNoProgress) {
          setFetchFailed(false);
          setWarning(result.warning || null);
          setHasMore(true);
          setLoadMoreError(
            'Wallpaper sources returned no new results for this page. Tap retry to try continuing again.',
          );
        } else if (
          !replace &&
          continuation.cursorError &&
          !preserveCursorError
        ) {
          // Oversized/expired cursor on append: keep grid/page,
          // end the walk explicitly; screens offer refresh, not a
          // restart disguised as Load More.
          setCursor(null);
          setCursorError(continuation.cursorError);
          setFetchFailed(false);
          setWarning(continuation.cursorError.message);
          setHasMore(false);
          setLoadMoreError(continuation.cursorError.message);
        } else if (!replace && result.fetchFailed) {
          // Failed append (including partial-empty and cursor-store
          // unavailable): keep the loaded grid and last successful
          // page/hasMore/cursor exactly as they were, and expose
          // an inline footer retry for the same targetPage+cursor.
          setLoadMoreError(result.warning || 'Could not load more wallpapers.');
          setFetchFailed(false);
          setWarning(
            preserveCursorError ? continuation.cursorError.message : null,
          );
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
              ...dedupeById(result.items, new Set(prev.map(item => item.id))),
            ];
          });
          setPage(
            optionsRef.current.pageFor
              ? optionsRef.current.pageFor(result, targetPage)
              : targetPage,
          );
          const customHasMore = optionsRef.current.resolveHasMoreFor
            ? optionsRef.current.resolveHasMoreFor(result, targetPage)
            : null;
          setHasMore(
            continuation.cursorError && !preserveCursorError
              ? false
              : customHasMore === null
              ? continuation.hasMore
              : // Live cursor wins over stale hasMore=false.
                customHasMore || Boolean(continuation.cursor),
          );
          if (resultItems.length > 0 || replace) {
            emptyAppendStreakRef.current = 0;
            emptyAppendPausedRef.current = false;
          }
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
    setAllProvidersFailed(false);
    setCursor(null);
    setStopReason(null);
    setCursorError(null);
    setCached(false);
    setCachePartial(false);
    emptyAppendStreakRef.current = 0;
    emptyAppendPausedRef.current = false;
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
    setServiceUnavailable,
    allProvidersFailed,
    setAllProvidersFailed,
    loadMoreError,
    setLoadMoreError,
    cursor,
    setCursor,
    stopReason,
    setStopReason,
    cursorError,
    setCursorError,
    cached,
    setCached,
    cachePartial,
    setCachePartial,
    loadPage,
    clear,
  };
}
