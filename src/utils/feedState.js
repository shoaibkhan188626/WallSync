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
 */
export function resolveEmptyFeedState({
  fetchFailed = false,
  hasFilter = false,
  partial = false,
  serviceUnavailable = false,
  hasMore = false,
  page = 1,
  maxPage = 100,
} = {}) {
  // Partial-empty (and any empty page) with backend hasMore must
  // offer Load More alongside Retry: retrying page 1 forever is
  // not a continuation, and an empty list may never fire
  // onEndReached. Gated on the same page ceiling as pagination.
  const showLoadMore = Boolean(hasMore) && Number(page) < Number(maxPage);
  if (serviceUnavailable) {
    return {
      kind: 'service-unavailable',
      title: 'Wallpaper sources unavailable',
      body: 'All wallpaper sources failed to respond. This is a temporary service problem, not an empty result — please retry.',
      showRetry: true,
      showLoadMore,
    };
  }
  if (partial && fetchFailed) {
    return {
      kind: 'partial-empty',
      title: "Couldn't load complete results",
      body: 'Some wallpaper sources did not respond, so WallSync cannot say nothing matches. Please retry.',
      showRetry: true,
      showLoadMore,
    };
  }
  if (fetchFailed) {
    return {
      kind: 'fetch-failed',
      title: "Couldn't load wallpapers",
      body: 'The live catalog did not respond, so this is not an empty result. No offline samples can be shown for this selection — check the connection and retry.',
      showRetry: true,
      showLoadMore,
    };
  }
  if (hasFilter) {
    return {
      kind: 'no-matches',
      title: 'No wallpapers match these filters',
      body: 'Try a different search term, source, tone or colour, or clear the filters above.',
      showRetry: false,
      showLoadMore,
    };
  }
  return {
    kind: 'empty',
    title: 'No wallpapers found',
    body: 'Try another category or pull to refresh.',
    showRetry: false,
    showLoadMore,
  };
}
