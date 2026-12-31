import { apiRequest } from './apiClient';
import { cachedFeedQuery, FEED_STALE_TIMES } from './queryClient';
import { MOCK_WALLPAPERS } from './mockWallpapers';
import {
  clampPage,
  clampPageSize,
  friendlyApiMessage,
  normalizeCategory,
  normalizeColor,
  normalizeProvider,
  normalizeTone,
  normalizeSeed,
  resolveRequestTimeoutMs,
  sanitizeQuery,
  seededShuffle,
} from '../utils/apiContract';
import {
  normalizePhotographerInfo,
  normalizePhotographerResponse,
} from '../utils/photographer';
import {
  cursorErrorForStopReason,
  cursorErrorFromError,
  cursorErrorFromInspection,
  extractCursorResult,
  extractStopReason,
  inspectCursor,
  isPreserveCursorError,
  isRetryableStopReason,
  isTerminalStopReason,
} from '../utils/pagination';

// Respect backend 429 Retry-After: do not hammer while cooling down.
let rateLimitedUntil = 0;
function cooldownError() {
  const remaining = Math.ceil((rateLimitedUntil - Date.now()) / 1000);
  if (remaining <= 0) return null;
  const error = new Error('rate limited');
  error.status = 429;
  error.retryAfterSeconds = remaining;
  error.message = friendlyApiMessage(error);
  return error;
}
function noteRateLimit(error) {
  if (error?.status === 429) {
    const wait = Number(error.retryAfterSeconds) || 60;
    rateLimitedUntil = Date.now() + wait * 1000;
  }
}
/**
 * Partial-response classification. Backend contract (iteration 2):
 * meta carries `partial` when the page was cut short,
 * `providerWarnings: [{provider, message}]` for failed providers,
 * and `providersAttempted` / `providersFailed` as ARRAYS of provider
 * ids (e.g. attempted ['nasa','wikimedia'], failed ['nasa']).
 * Older numeric counts and an explicit allProvidersFailed are still
 * honoured so a mixed-version backend cannot break classification.
 * Counts exposed to callers are always numbers (array lengths,
 * de-duplicated) or null when genuinely unknown — never invented
 * from warnings alone. The id lists are exposed alongside as
 * providersAttemptedList / providersFailedList (null when the
 * backend sent counts/absent). The shared fixture in
 * __tests__/fixtures/backend-feed-meta.json pins every shape.
 */
function providerIdList(value) {
  if (!Array.isArray(value)) return null;
  const ids = [];
  for (const entry of value) {
    const raw =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
        ? entry.provider ?? entry.id ?? entry.name
        : null;
    const id = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function providerCount(value, list) {
  if (list) return list.length;
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export function classifyPartialResponse(response) {
  const meta = response?.meta || {};
  const data =
    response?.data && !Array.isArray(response.data) ? response.data : {};
  const providerWarnings = Array.isArray(meta.providerWarnings)
    ? meta.providerWarnings
    : Array.isArray(data.providerWarnings)
    ? data.providerWarnings
    : Array.isArray(response?.providerWarnings)
    ? response.providerWarnings
    : [];
  const attemptedRaw =
    meta.providersAttempted ??
    data.providersAttempted ??
    response?.providersAttempted ??
    meta.providerCount ??
    meta.providersTotal;
  const failedRaw =
    meta.providersFailed ?? data.providersFailed ?? response?.providersFailed;
  const providersAttemptedList = providerIdList(attemptedRaw);
  const providersFailedList = providerIdList(failedRaw);
  const providersAttempted = providerCount(
    attemptedRaw,
    providersAttemptedList,
  );
  const providersFailed =
    providerCount(failedRaw, providersFailedList) ??
    (providersAttempted !== null ? providerWarnings.length : null);
  // Warnings / a non-empty failed list mean a provider did not
  // answer, whatever a stale explicit partial flag says.
  const stopReason = extractStopReason(response);
  const extractedCursor = extractCursorResult(response);
  const cursor = isTerminalStopReason(stopReason)
    ? null
    : extractedCursor.cursor;
  // Explicit cursor states (WS27/WS33/WS40): a valid short server
  // token alongside an oversized state cursor already won in
  // extractCursorResult; a terminal cursor stopReason (too large /
  // expired) is a dead continuation that must surface and be
  // cleared, never silently restart or replay. Cursor-store
  // unavailable is not terminal: the cursor above is preserved
  // for a same-continuation retry.
  const cursorError =
    cursorErrorForStopReason(stopReason) ??
    (isTerminalStopReason(stopReason) ? null : extractedCursor.cursorError);
  // Cache/partial semantics, one normalization for every surface
  // (discover/search/photographer, meta or top-level): cachePartial
  // is a subset of cached+partial, so an explicit cachePartial flag
  // implies both even when the sibling flags were left stale/false,
  // and cached+partial implies cachePartial. A cached page that
  // was partial when stored stays partial when served — shown as
  // cached partial with retry, never upgraded to complete.
  const explicitCachePartial = Boolean(
    meta.cachePartial || data.cachePartial || response?.cachePartial,
  );
  const cached = Boolean(
    meta.cached || data.cached || response?.cached || explicitCachePartial,
  );
  const explicitAllFailed =
    meta.allProvidersFailed ??
    data.allProvidersFailed ??
    response?.allProvidersFailed;
  const explicitServiceUnavailable = Boolean(
    meta.serviceUnavailable ||
      data.serviceUnavailable ||
      response?.serviceUnavailable,
  );
  // A deadline/budget page was cut short server-side: partial by
  // definition, even if no provider warning was attached. Its
  // cursor (when present) is the continuation. Complete failure
  // (all providers / service down) is partial too, never complete.
  const partial = Boolean(
    meta.partial ||
      data.partial ||
      response?.partial ||
      explicitCachePartial ||
      explicitAllFailed === true ||
      explicitServiceUnavailable ||
      providerWarnings.length ||
      (providersFailed !== null && providersFailed > 0) ||
      isRetryableStopReason(stopReason) ||
      cursorError,
  );
  const cachePartial = cached && partial;
  // With both id lists, only failures among attempted providers
  // count toward "all failed" (a stray id must not prove it).
  const failedAmongAttempted =
    providersAttemptedList && providersFailedList
      ? providersFailedList.filter(id => providersAttemptedList.includes(id))
          .length
      : providersFailed;
  const allProvidersFailed =
    explicitAllFailed === true ||
    (partial &&
      providersAttempted !== null &&
      providersAttempted > 0 &&
      failedAmongAttempted !== null &&
      failedAmongAttempted >= providersAttempted);
  // Complete failure, however the backend spelled it. Callers
  // combine this with item count for the empty-state surface
  // (serviceUnavailable on the result = complete failure + empty),
  // while the hook uses it directly to refuse empty-append
  // "progress" past a page nobody answered.
  const serviceUnavailable = Boolean(
    explicitServiceUnavailable || allProvidersFailed,
  );
  return {
    partial,
    providerWarnings,
    providersAttempted,
    providersFailed,
    providersAttemptedList,
    providersFailedList,
    allProvidersFailed,
    serviceUnavailable,
    stopReason,
    cursor,
    cursorError,
    cached,
    cachePartial,
  };
}

function errorResult({
  error,
  page,
  fallbackItems,
  hadCursor = false,
  requestCursor = null,
}) {
  noteRateLimit(error);
  // Backend cursor codes and status-only shapes (410 expired,
  // 503 KV store on a cursor request) are explicit states, never
  // a silent restart or an offline-sample fallback. Expired /
  // invalid / too-large restart from page 1; store-unavailable
  // (503, details restart:false) preserves the request cursor +
  // hasMore so the same continuation is retried.
  if (!error.cursorError) {
    const fromError = cursorErrorFromError(error, { hadCursor });
    if (fromError) error = { ...error, cursorError: fromError };
  }
  const preserveCursor = isPreserveCursorError(error?.cursorError)
    ? requestCursor || null
    : null;
  const isValidation = error?.status === 400;
  const items = isValidation || error?.cursorError ? [] : fallbackItems;
  return {
    items,
    meta: {
      count: items.length,
      page,
      hasMore: Boolean(preserveCursor),
      cursor: preserveCursor,
      nextCursor: preserveCursor,
      cursorError: error?.cursorError || null,
      cached: false,
      cachePartial: false,
      stopReason: null,
      allProvidersFailed: false,
      serviceUnavailable: false,
    },
    // Explicit so empty-state copy can tell "fetch failed" apart
    // from a genuinely empty filtered result (see feedState.js).
    fetchFailed: true,
    partial: false,
    providerWarnings: [],
    providersAttempted: null,
    providersFailed: null,
    providersAttemptedList: null,
    providersFailedList: null,
    allProvidersFailed: false,
    serviceUnavailable: false,
    cursor: preserveCursor,
    nextCursor: preserveCursor,
    cursorError: error?.cursorError || null,
    cached: false,
    cachePartial: false,
    stopReason: null,
    isOfflineFallback: !isValidation && !error?.cursorError,
    warning: error?.cursorError
      ? error.cursorError.message
      : friendlyApiMessage(error),
    retryAfterSeconds: error?.retryAfterSeconds || null,
  };
}

/**
 * Shared filter-param builder for discover/search/photographer.
 * Absent = unfiltered in the backend contract: provider 'all',
 * tone 'all', no colour and no seed are omitted, never sent as
 * sentinel values. Param order matches the previous hand-built
 * URLSearchParams in each fetcher.
 */
function buildFilterParams({
  query,
  category,
  provider = 'all',
  tone = 'all',
  color = null,
  seed = null,
  page,
  pageSize,
  cursor = null,
  refresh = false,
}) {
  const params = new URLSearchParams();
  if (query !== undefined) {
    params.set('q', query);
  }
  if (category !== undefined) {
    params.set('category', category);
  }
  // Page is always sent: it is the fallback continuation for
  // backends that do not issue cursors, and bounds cursor walks.
  params.set('page', String(page));
  params.set('pageSize', String(pageSize));
  // Continuation cursor from the previous response for this exact
  // selection (see pagination.js). Only ever present when the
  // backend issued one, so an older backend never sees it.
  const inspected = inspectCursor(cursor);
  if (inspected.status === 'oversized' || inspected.status === 'invalid') {
    // Never silently drop an oversized cursor and restart from the
    // page parameter: fail explicitly so the caller surfaces the
    // cursor-too-large state with refresh/retry.
    const cursorError = cursorErrorFromInspection(inspected);
    const error = new Error(cursorError.message);
    error.code = cursorError.code;
    error.cursorError = cursorError;
    throw error;
  }
  if (inspected.cursor) {
    params.set('cursor', inspected.cursor);
  }
  if (provider !== 'all') {
    params.set('provider', provider);
  }
  // Refresh signal (WS43): pull-to-refresh / retry-for-complete
  // bypass the backend page-cache read (fresh page is still
  // stored). Replace-only — callers never send it on appends,
  // and fetchDiscover/search drop it when a cursor is present.
  if (refresh) {
    params.set('refresh', '1');
  }
  // Seeded only on pull-to-refresh (and its pagination): the backend
  // offsets provider pages + shuffles deterministically per seed.
  if (seed) {
    params.set('seed', seed);
  }
  if (tone !== 'all') {
    params.set('tone', tone);
  }
  if (color) {
    params.set('color', color);
  }
  return params;
}

/**
 * Shared discover/search fetch: 429 cooldown, success shape and
 * errorResult fallback. fallbackItems is a thunk so the mock
 * catalog is only filtered on the error path, as before.
 */
async function fetchFeed({
  path,
  params,
  timeoutMs,
  page,
  fallbackItems,
  requestCursor = null,
}) {
  try {
    const blocked = cooldownError();
    if (blocked) throw blocked;
    // Params may be a thunk so buildFilterParams' explicit
    // oversized-cursor error lands in this catch (errorResult with
    // cursorError) instead of escaping as an unhandled throw.
    const resolvedParams = typeof params === 'function' ? params() : params;
    const response = await apiRequest(`${path}?${resolvedParams.toString()}`, {
      timeoutMs,
    });
    // Backend relevance is authoritative (WS-11): items are shown
    // exactly as returned. A duplicate frontend token filter used
    // to empty multilingual / category / synonym matches whose
    // metadata did not literally contain the query token, and
    // discarded hasMore for no-token queries the backend can
    // still answer. No client-side relevance judgement here.
    const items = Array.isArray(response.data) ? response.data : [];
    const {
      partial,
      providerWarnings,
      providersAttempted,
      providersFailed,
      providersAttemptedList,
      providersFailedList,
      allProvidersFailed,
      serviceUnavailable: classifiedServiceUnavailable,
      stopReason,
      cursor,
      cursorError,
      cached,
      cachePartial,
    } = classifyPartialResponse(response);
    // A partial empty response is not evidence that nothing
    // matches: providers that could have answered did not, so
    // partial-empty / service-unavailable take precedence over
    // the ordinary no-matches state. Partial with results stays
    // usable, with a subtle warning.
    const partialEmpty = partial && items.length === 0;
    // Complete failure + empty = service unavailable surface;
    // complete failure with (cached) items stays partial/cached
    // partial with its warning, and allProvidersFailed still
    // travels so the hook never treats it as empty-page progress.
    const serviceUnavailable = partialEmpty && classifiedServiceUnavailable;
    return {
      items,
      // Preserve the backend's hasMore exactly, including on a
      // partial-empty page: discarding it stranded the feed at an
      // empty state with no Load More continuation.
      meta: {
        ...(response.meta || {}),
        count: items.length,
        // Normalized continuation surface: both spellings point at
        // the same stored cursor; terminal stop reasons clear it
        // so it can never be replayed.
        cursor,
        nextCursor: cursor,
        cursorError,
        cached,
        cachePartial,
        partial,
        allProvidersFailed,
        serviceUnavailable,
        stopReason,
        ...(isTerminalStopReason(stopReason) ||
        (cursorError && !isPreserveCursorError(cursorError))
          ? { hasMore: false }
          : {}),
      },
      cursor,
      nextCursor: cursor,
      cursorError,
      cached,
      cachePartial,
      stopReason,
      partial,
      providerWarnings,
      providersAttempted,
      providersFailed,
      providersAttemptedList,
      providersFailedList,
      allProvidersFailed,
      serviceUnavailable,
      fetchFailed: partialEmpty,
      isOfflineFallback: false,
      warning: cursorError
        ? cursorError.message
        : serviceUnavailable
        ? 'Wallpaper sources are temporarily unavailable — please retry.'
        : cachePartial
        ? 'You are seeing saved results from earlier because some sources did not respond, so some wallpapers may be missing. Try again to load everything.'
        : partialEmpty
        ? 'Some wallpaper sources did not respond, so this may not be an empty result — please retry.'
        : partial &&
          items.length > 0 &&
          items.length < (response.meta?.pageSize || 20)
        ? // Full page in hand: a cut/failed straggler provider
          // (Openverse anonymous 429 is permanent until keys are
          // set) is not a user-visible incompleteness. The
          // banner only earns its place on a short page.
          'Some sources are unavailable right now, so results may be incomplete.'
        : undefined,
    };
  } catch (error) {
    return errorResult({
      error,
      page,
      fallbackItems: fallbackItems(),
      hadCursor: Boolean(requestCursor),
      requestCursor,
    });
  }
}

function filterMockCatalog({ category = 'all', provider = 'all', query = '' }) {
  const normalizedQuery = query.trim().toLowerCase();

  return MOCK_WALLPAPERS.filter(item => {
    if (provider !== 'all' && item.source.provider !== provider) {
      return false;
    }
    if (category !== 'all' && !item.metadata.categories.includes(category)) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    const haystack = [
      item.metadata.title,
      item.source.photographer,
      item.source.provider,
      ...(item.metadata.tags || []),
      ...(item.metadata.categories || []),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

export async function fetchDiscoverWallpapers({
  category = 'all',
  provider = 'all',
  tone = 'all',
  color = null,
  page = 1,
  pageSize = 20,
  seed = null,
  cursor = null,
  refresh = false,
} = {}) {
  category = normalizeCategory(category);
  provider = normalizeProvider(provider);
  tone = normalizeTone(tone);
  color = normalizeColor(color);
  page = clampPage(page);
  pageSize = clampPageSize(pageSize);
  seed = normalizeSeed(seed);
  return cachedFeedQuery({
    queryKey: [
      'discover',
      { category, provider, tone, color, page, pageSize, seed, cursor },
    ],
    staleTime: FEED_STALE_TIMES.discover,
    forceRefresh: Boolean(refresh) && !cursor,
    queryFn: () =>
      fetchFeed({
        path: '/v1/discover',
        requestCursor: cursor,
        params: () =>
          buildFilterParams({
            category,
            provider,
            tone,
            color,
            seed,
            page,
            pageSize,
            cursor,
            // Replace-only: an append continuation never refreshes.
            refresh: Boolean(refresh) && !cursor,
          }),
        timeoutMs: resolveRequestTimeoutMs({ tone, color, provider }),
        page,
        // Offline refresh should still visibly change the feed. With a
        // tone/colour filter active there is no honest mock fallback
        // (samples are not tone/colour classified), so stay empty and
        // let the warning banner explain instead of showing unfiltered
        // samples as if they matched. Same for a provider filter:
        // offline samples are relabelled source.provider='mock'
        // (mockWallpapers asOfflineSample) precisely because their
        // origin is unverified, so none of them can honestly be
        // shown as a selected provider's results. Stay empty; the
        // fetch-failed empty state explains and offers retry.
        fallbackItems: () =>
          page === 1 && tone === 'all' && !color && provider === 'all'
            ? seededShuffle(filterMockCatalog({ category, provider }), seed)
            : [],
      }),
  });
}

export async function searchRemoteWallpapers({
  query = '',
  category = 'all',
  provider = 'all',
  tone = 'all',
  color = null,
  page = 1,
  pageSize = 20,
  cursor = null,
  refresh = false,
} = {}) {
  query = sanitizeQuery(query);
  category = normalizeCategory(category);
  provider = normalizeProvider(provider);
  tone = normalizeTone(tone);
  color = normalizeColor(color);
  page = clampPage(page);
  pageSize = clampPageSize(pageSize);
  return cachedFeedQuery({
    queryKey: [
      'search',
      { query, category, provider, tone, color, page, pageSize, cursor },
    ],
    staleTime: FEED_STALE_TIMES.search,
    forceRefresh: Boolean(refresh) && !cursor,
    queryFn: () =>
      fetchFeed({
        path: '/v1/search',
        requestCursor: cursor,
        params: () =>
          buildFilterParams({
            query,
            category,
            provider,
            tone,
            color,
            page,
            pageSize,
            cursor,
            refresh: Boolean(refresh) && !cursor,
          }),
        timeoutMs: resolveRequestTimeoutMs({ tone, color, provider }),
        page,
        // Same honesty rule as discover: no unfiltered mock samples
        // presented as tone/colour matches, and samples relabelled
        // provider='mock' are never shown as a provider's results.
        fallbackItems: () =>
          page === 1 && tone === 'all' && !color && provider === 'all'
            ? filterMockCatalog({ category, provider, query })
            : [],
      }),
  });
}

/**
 * One page of a photographer's wallpapers:
 *   GET /v1/photographers/:provider/:id/wallpapers?page=&pageSize=
 * Returns the feed shape { items, page, pageSize, hasMore, partial }
 * plus the normalized photographer. Unsupported creators come back
 * 200 with empty items and support 'unsupported' — that is a state,
 * not an error. Failures return fetchFailed with NO mock fallback:
 * offline samples must never pose as a creator's work. Provider/id
 * are taken as-is from photographerInfo (not the discover provider
 * allowlist) so a new backend provider works without an app update;
 * both are URI-encoded into the path.
 */
async function fetchPhotographerWallpapersUncached({
  provider,
  id,
  page = 1,
  pageSize = 20,
  photographer = null,
  cursor = null,
  refresh = false,
} = {}) {
  page = clampPage(page);
  pageSize = clampPageSize(pageSize);
  const seed = normalizePhotographerInfo(photographer || { id, provider }, {
    id,
    provider,
  });
  const providerSegment = String(provider || seed?.provider || '')
    .trim()
    .toLowerCase();
  const idSegment = String(id || seed?.id || '').trim();
  try {
    if (!providerSegment || !idSegment) {
      const error = new Error('missing photographer identity');
      error.status = 400;
      throw error;
    }
    const blocked = cooldownError();
    if (blocked) throw blocked;
    const params = buildFilterParams({
      page,
      pageSize,
      cursor,
      // WS44: manual retry/refresh bypasses cached provider
      // failure; appends (cursor present) never refresh.
      refresh: Boolean(refresh) && !cursor,
    });
    const response = await apiRequest(
      `/v1/photographers/${encodeURIComponent(
        providerSegment,
      )}/${encodeURIComponent(idSegment)}/wallpapers?${params.toString()}`,
      // Single-provider creator listing = filtered-request budget.
      { timeoutMs: resolveRequestTimeoutMs({ provider: providerSegment }) },
    );
    const feed = normalizePhotographerResponse(response, {
      ...(seed || {}),
      provider: providerSegment,
      id: idSegment,
      page,
      pageSize,
    });
    const classified = classifyPartialResponse(response);
    // Same partial-empty rule as discover/search: an empty page
    // from a provider that did not answer is a retryable failure,
    // not an empty creator profile. hasMore is preserved as sent.
    const partialEmpty = classified.partial && feed.items.length === 0;
    return {
      ...feed,
      partial: classified.partial,
      providerWarnings: classified.providerWarnings,
      providersAttempted: classified.providersAttempted,
      providersFailed: classified.providersFailed,
      providersAttemptedList: classified.providersAttemptedList,
      providersFailedList: classified.providersFailedList,
      allProvidersFailed: classified.allProvidersFailed,
      serviceUnavailable: partialEmpty && classified.serviceUnavailable,
      cursor: classified.cursor,
      nextCursor: classified.cursor,
      cursorError: classified.cursorError,
      cached: classified.cached,
      cachePartial: classified.cachePartial,
      // Cursor continuation wins over a stale hasMore=false on a
      // budget/deadline page, exactly like Discover/Search. A
      // preserve-cursor error keeps hasMore for the same-cursor
      // retry; only restart errors end the walk.
      hasMore:
        classified.cursorError && !isPreserveCursorError(classified.cursorError)
          ? false
          : Boolean(feed.hasMore || classified.cursor),
      stopReason: classified.stopReason,
      meta: {
        page: feed.page,
        pageSize: feed.pageSize,
        hasMore:
          classified.cursorError &&
          !isPreserveCursorError(classified.cursorError)
            ? false
            : Boolean(feed.hasMore || classified.cursor),
        cursor: classified.cursor,
        nextCursor: classified.cursor,
        cursorError: classified.cursorError,
        cached: classified.cached,
        cachePartial: classified.cachePartial,
        partial: classified.partial,
        allProvidersFailed: classified.allProvidersFailed,
        serviceUnavailable: partialEmpty && classified.serviceUnavailable,
        stopReason: classified.stopReason,
      },
      fetchFailed: partialEmpty,
      isOfflineFallback: false,
      // Same warning precedence as discover/search: cursor error,
      // complete failure, cached partial, partial-empty, partial.
      warning: classified.cursorError
        ? classified.cursorError.message
        : partialEmpty && classified.serviceUnavailable
        ? 'Wallpaper sources are temporarily unavailable — please retry.'
        : classified.cachePartial
        ? 'You are seeing saved results from earlier because some sources did not respond, so some wallpapers may be missing. Try again to load everything.'
        : partialEmpty
        ? 'Some wallpaper sources did not respond, so this may not be an empty result — please retry.'
        : classified.partial && feed.items.length < (feed.pageSize || 20)
        ? 'Some sources are unavailable right now, so results may be incomplete.'
        : null,
    };
  } catch (error) {
    noteRateLimit(error);
    const cursorError = cursorErrorFromError(error, {
      hadCursor: Boolean(cursor),
    });
    // Store-unavailable preserves the request cursor + hasMore
    // for a same-continuation retry, exactly like discover/search.
    const preserveCursor = isPreserveCursorError(cursorError)
      ? cursor || null
      : null;
    return {
      items: [],
      page,
      pageSize,
      hasMore: Boolean(preserveCursor),
      partial: false,
      photographer: seed,
      cursor: preserveCursor,
      nextCursor: preserveCursor,
      cursorError: cursorError || null,
      cached: false,
      cachePartial: false,
      allProvidersFailed: false,
      serviceUnavailable: false,
      stopReason: null,
      meta: {
        page,
        pageSize,
        hasMore: Boolean(preserveCursor),
        cursor: preserveCursor,
        nextCursor: preserveCursor,
        cursorError: cursorError || null,
        cached: false,
        cachePartial: false,
        partial: false,
        allProvidersFailed: false,
        serviceUnavailable: false,
        stopReason: null,
      },
      fetchFailed: true,
      isOfflineFallback: false,
      // Not friendlyApiMessage's default: that copy promises offline
      // samples, which a creator profile never shows.
      warning: cursorError
        ? cursorError.message
        : error?.status === 429 || error?.status === 400
        ? friendlyApiMessage(error)
        : 'Live catalog unavailable — check your connection and retry.',
      retryAfterSeconds: error?.retryAfterSeconds || null,
    };
  }
}

export async function fetchPhotographerWallpapers(args = {}) {
  const providerSegment = String(args.provider || '')
    .trim()
    .toLowerCase();
  const idSegment = String(args.id || '').trim();
  return cachedFeedQuery({
    queryKey: [
      'photographer',
      {
        provider: providerSegment,
        id: idSegment,
        page: clampPage(args.page || 1),
        pageSize: clampPageSize(args.pageSize || 20),
        cursor: args.cursor || null,
      },
    ],
    staleTime: FEED_STALE_TIMES.photographer,
    forceRefresh: Boolean(args.refresh) && !args.cursor,
    queryFn: () => fetchPhotographerWallpapersUncached(args),
  });
}

// TODO(reserved, backend P0 point 1): download tracking is intentionally
// NOT wired. Do not send wallpaper.source.downloadUrl to the backend until
// the SSRF host-check / Unsplash product decision is made by the owner.
// This stays a no-op stub so callers can be added without that risk.
export async function trackProviderDownload(_wallpaper) {
  return null;
}
