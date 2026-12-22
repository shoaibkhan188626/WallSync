import {
  STOP_REASONS,
  isPreserveCursorError,
  isRetryableStopReason,
  isTerminalStopReason,
  normalizeStopReason,
} from './pagination';

/**
 * Empty-feed copy selection (Discover/Search).
 *
 * A failed fetch (network error, timeout, rate limit, server error)
 * must never read as "no wallpapers match these filters" — that
 * claims the catalog was searched and came back empty when it was
 * never reached. Live testing hit exactly that: AMOLED selected,
 * backend too slow, app showed the offline banner AND "No
 * wallpapers match these filters" over an empty grid.
 *
 * `fetchFailed` comes from wallpaperApi's result (true on any
 * error path, including when offline samples are shown instead);
 * `hasFilter` says whether the user narrowed the feed. Returns the
 * kind plus title/body so screens render copy without re-deriving
 * the distinction, and whether a retry affordance makes sense.
 *
 * Backend stopReason (iteration 3) refines retry/continuation:
 *   exhausted   — genuinely drained: no Load More, and an empty
 *                 filtered feed really is "no matches".
 *   depth-limit — per-request probing bound: continuable via
 *                 cursor/Load More like deadline/budget; only a
 *                 depth-limit page with no continuation at all
 *                 reads as the browsing limit.
 *   cursor-too-large / cursor-expired — explicit cursorError
 *                 state, refresh (restart) only; the dead cursor
 *                 is cleared, never replayed.
 *   cursor-unavailable — store temporarily unavailable (503):
 *                 cursor + hasMore preserved, same-continuation
 *                 retry (Load More), never a restart.
 *   service-unavailable / allProvidersFailed — complete failure:
 *                 Retry only, never Load More (that would present
 *                 skipping an unanswered page as progress).
 *   deadline /
 *   budget      — page cut short server-side: Retry AND, when a
 *                 continuation exists (hasMore/cursor), Load More.
 */
export function resolveEmptyFeedState({
  fetchFailed = false,
  hasFilter = false,
  partial = false,
  serviceUnavailable = false,
  allProvidersFailed = false,
  hasMore = false,
  page = 1,
  maxPage = 100,
  stopReason = null,
  cursor = null,
  cursorError = null,
  cached = false,
  cachePartial = false,
} = {}) {
  const reason = normalizeStopReason(stopReason);
  const terminal = isTerminalStopReason(reason);
  const retryableStop =
    isRetryableStopReason(reason) ||
    (reason === STOP_REASONS.DEPTH_LIMIT && Boolean(cursor || hasMore));
  // Partial-empty (and any empty page) with backend hasMore must
  // offer Load More alongside Retry: retrying page 1 forever is
  // not a continuation, and an empty list may never fire
  // onEndReached. Gated on the same page ceiling as pagination.
  // A terminal stopReason suppresses Load More even if a stale
  // hasMore/cursor is still around; a stored cursor counts as a
  // continuation for deadline/budget pages.
  // Complete failure is never progress, whatever stale
  // hasMore/cursor the failed page carried.
  const completeFailure = Boolean(serviceUnavailable || allProvidersFailed);
  const preserveCursor = isPreserveCursorError(cursorError);
  const showLoadMore =
    !terminal &&
    (!cursorError || preserveCursor) &&
    !completeFailure &&
    (Boolean(hasMore) || (retryableStop && Boolean(cursor))) &&
    Number(page) < Number(maxPage);
  const base = {
    showLoadMore,
    stopReason: reason,
    cursorError: cursorError || null,
    cached: Boolean(cached || cachePartial),
    // cachePartial is a subset of partial+cached everywhere:
    // an explicit flag implies both, cached+partial implies it.
    cachePartial: Boolean(cachePartial || (cached && partial)),
    completeFailure,
  };
  if (cursorError) {
    const kindByCode = {
      CURSOR_TOO_LARGE: 'cursor-too-large',
      CURSOR_EXPIRED: 'cursor-expired',
      CURSOR_UNAVAILABLE: 'cursor-unavailable',
      CURSOR_INVALID: 'cursor-invalid',
    };
    if (preserveCursor) {
      // Store temporarily unavailable: the cursor is kept, so
      // Retry / Load More re-request the SAME continuation.
      // Restarting page 1 would duplicate the loaded feed.
      return {
        ...base,
        kind: kindByCode[cursorError.code] || 'cursor-unavailable',
        title: "Couldn't continue this feed",
        body:
          cursorError.message ||
          'The continuation service is temporarily unavailable. Your place is kept — retry to continue from the same point.',
        showRetry: true,
        showRestart: false,
      };
    }
    // Dead continuation token (too large / expired / invalid):
    // explicit state, refresh/restart only — Load More would
    // replay a token that cannot continue, and silently
    // restarting page 1 would duplicate results.
    return {
      ...base,
      showLoadMore: false,
      kind: kindByCode[cursorError.code] || 'cursor-too-large',
      title: "Couldn't continue this feed",
      body:
        cursorError.message ||
        'The continuation token was too large. Refresh to start a fresh set.',
      showRetry: true,
      showRestart: true,
    };
  }
  if (base.cachePartial && !completeFailure) {
    // A cached partial page is partial, never a complete/empty
    // result: retry (and Load More when a continuation exists).
    return {
      ...base,
      kind: 'cached-partial-empty',
      title: "Couldn't load complete results",
      body: 'Showing cached partial results — some wallpaper sources did not respond, so WallSync cannot say nothing matches. Please retry.',
      showRetry: true,
    };
  }
  if (completeFailure) {
    return {
      ...base,
      kind: 'service-unavailable',
      title: 'Wallpaper sources unavailable',
      body: 'All wallpaper sources failed to respond. This is a temporary service problem, not an empty result — please retry.',
      showRetry: true,
    };
  }
  if (
    reason === STOP_REASONS.DEPTH_LIMIT &&
    !fetchFailed &&
    !cursor &&
    !hasMore
  ) {
    return {
      ...base,
      kind: 'depth-limit',
      title: 'Reached the browsing limit',
      body: 'WallSync cannot page any deeper into this selection. Try a narrower search or filter, or pull to refresh for a fresh set.',
      showRetry: false,
    };
  }
  if (partial && fetchFailed) {
    return {
      ...base,
      kind: 'partial-empty',
      title: "Couldn't load complete results",
      body: 'Some wallpaper sources did not respond, so WallSync cannot say nothing matches. Please retry.',
      showRetry: true,
    };
  }
  if (fetchFailed) {
    return {
      ...base,
      kind: 'fetch-failed',
      title: "Couldn't load wallpapers",
      body: 'The live catalog did not respond, so this is not an empty result. No offline samples can be shown for this selection — check the connection and retry.',
      showRetry: true,
    };
  }
  if (retryableStop) {
    // Deadline/budget empty page that was not classified as a
    // fetch failure: still not evidence of no matches.
    return {
      ...base,
      kind: 'incomplete',
      title: "Couldn't load complete results",
      body: 'The wallpaper sources ran out of time for this page, so WallSync cannot say nothing matches. Please retry or load more.',
      showRetry: true,
    };
  }
  if (hasFilter) {
    return {
      ...base,
      kind: 'no-matches',
      title: 'No wallpapers match these filters',
      body: 'Try a different search term, source, tone or colour, or clear the filters above.',
      showRetry: false,
    };
  }
  return {
    ...base,
    kind: 'empty',
    title: 'No wallpapers found',
    body: 'Try another category or pull to refresh.',
    showRetry: false,
  };
}
