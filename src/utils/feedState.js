import {
  STOP_REASONS,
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
 *   depth-limit — browsing ceiling: no Load More and no Retry
 *                 (retrying the same selection hits the same
 *                 ceiling); narrowing filters / refreshing is
 *                 the way out.
 *   deadline /
 *   budget      — page cut short server-side: Retry AND, when a
 *                 continuation exists (hasMore/cursor), Load More.
 */
export function resolveEmptyFeedState({
  fetchFailed = false,
  hasFilter = false,
  partial = false,
  serviceUnavailable = false,
  hasMore = false,
  page = 1,
  maxPage = 100,
  stopReason = null,
  cursor = null,
} = {}) {
  const reason = normalizeStopReason(stopReason);
  const terminal = isTerminalStopReason(reason);
  const retryableStop = isRetryableStopReason(reason);
  // Partial-empty (and any empty page) with backend hasMore must
  // offer Load More alongside Retry: retrying page 1 forever is
  // not a continuation, and an empty list may never fire
  // onEndReached. Gated on the same page ceiling as pagination.
  // A terminal stopReason suppresses Load More even if a stale
  // hasMore/cursor is still around; a stored cursor counts as a
  // continuation for deadline/budget pages.
  const showLoadMore =
    !terminal &&
    (Boolean(hasMore) || (retryableStop && Boolean(cursor))) &&
    Number(page) < Number(maxPage);
  const base = { showLoadMore, stopReason: reason };
  if (serviceUnavailable) {
    return {
      ...base,
      kind: 'service-unavailable',
      title: 'Wallpaper sources unavailable',
      body: 'All wallpaper sources failed to respond. This is a temporary service problem, not an empty result — please retry.',
      showRetry: true,
    };
  }
  if (reason === STOP_REASONS.DEPTH_LIMIT && !fetchFailed) {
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
