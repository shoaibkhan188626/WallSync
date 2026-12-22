import { apiRequest } from './apiClient';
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
import { filterRelevantSearchResults } from '../utils/searchRelevance';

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
export function classifyPartialResponse(response) {
  const meta = response?.meta || {};
  const providerWarnings = Array.isArray(meta.providerWarnings)
    ? meta.providerWarnings
    : Array.isArray(response?.providerWarnings)
      ? response.providerWarnings
      : [];
  const partial = Boolean(meta.partial ?? response?.partial ?? providerWarnings.length);
  const attempted = Number(
    meta.providersAttempted ?? meta.providerCount ?? meta.providersTotal,
  );
  const failed = Number(meta.providersFailed ?? providerWarnings.length);
  const allProvidersFailed = Boolean(
    meta.allProvidersFailed ??
      response?.allProvidersFailed ??
      (partial && attempted > 0 && failed >= attempted),
  );
  return { partial, providerWarnings, allProvidersFailed };
}

function errorResult({ error, page, fallbackItems }) {
  noteRateLimit(error);
  const isValidation = error?.status === 400;
  const items = isValidation ? [] : fallbackItems;
  return {
    items,
    meta: { count: items.length, page, hasMore: false },
    // Explicit so empty-state copy can tell "fetch failed" apart
    // from a genuinely empty filtered result (see feedState.js).
    fetchFailed: true,
    partial: false,
    providerWarnings: [],
    allProvidersFailed: false,
    serviceUnavailable: false,
    isOfflineFallback: !isValidation,
    warning: friendlyApiMessage(error),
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
}) {
  const params = new URLSearchParams();
  if (query !== undefined) {
    params.set('q', query);
  }
  if (category !== undefined) {
    params.set('category', category);
  }
  params.set('page', String(page));
  params.set('pageSize', String(pageSize));
  if (provider !== 'all') {
    params.set('provider', provider);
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
  relevanceQuery = null,
}) {
  try {
    const blocked = cooldownError();
    if (blocked) throw blocked;
    const response = await apiRequest(`${path}?${params.toString()}`, {
      timeoutMs,
    });
    // Search only: drop provider fuzzy-match fallbacks with zero
    // token overlap so a nonsense query reaches the empty state.
    const items = relevanceQuery
      ? filterRelevantSearchResults(response.data || [], relevanceQuery)
      : response.data || [];
    const relevanceEmptied =
      relevanceQuery && items.length === 0 && (response.data || []).length > 0;
    const { partial, providerWarnings, allProvidersFailed } =
      classifyPartialResponse(response);
    const partialEmpty = partial && items.length === 0 && !relevanceEmptied;
    // A partial empty response is not evidence that nothing matches:
    // providers that could have answered did not. Surface it through
    // the existing fetch-failed/retry empty state, centrally, rather
    // than letting Discover/Search render "no matches". Partial with
    // results stays usable, with a subtle warning.
    return {
      items,
      meta: relevanceEmptied
        ? { ...(response.meta || {}), count: 0, hasMore: false }
        : response.meta || {},
      partial,
      providerWarnings,
      allProvidersFailed,
      serviceUnavailable: partialEmpty && allProvidersFailed,
      fetchFailed: partialEmpty,
      isOfflineFallback: false,
      warning: allProvidersFailed && partialEmpty
        ? 'Wallpaper sources are temporarily unavailable — please retry.'
        : partialEmpty
          ? 'Some wallpaper sources did not respond, so this may not be an empty result — please retry.'
          : partial
            ? 'Some sources are unavailable right now, so results may be incomplete.'
            : undefined,
    };
  } catch (error) {
    return errorResult({ error, page, fallbackItems: fallbackItems() });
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
} = {}) {
  category = normalizeCategory(category);
  provider = normalizeProvider(provider);
  tone = normalizeTone(tone);
  color = normalizeColor(color);
  page = clampPage(page);
  pageSize = clampPageSize(pageSize);
  seed = normalizeSeed(seed);
  return fetchFeed({
    path: '/v1/discover',
    params: buildFilterParams({
      category,
      provider,
      tone,
      color,
      seed,
      page,
      pageSize,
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
} = {}) {
  query = sanitizeQuery(query);
  category = normalizeCategory(category);
  provider = normalizeProvider(provider);
  tone = normalizeTone(tone);
  color = normalizeColor(color);
  page = clampPage(page);
  pageSize = clampPageSize(pageSize);
  return fetchFeed({
    path: '/v1/search',
    params: buildFilterParams({
      query,
      category,
      provider,
      tone,
      color,
      page,
      pageSize,
    }),
    timeoutMs: resolveRequestTimeoutMs({ tone, color, provider }),
    page,
    relevanceQuery: query,
    // Same honesty rule as discover: no unfiltered mock samples
    // presented as tone/colour matches, and samples relabelled
    // provider='mock' are never shown as a provider's results.
    fallbackItems: () =>
      page === 1 && tone === 'all' && !color && provider === 'all'
        ? filterMockCatalog({ category, provider, query })
        : [],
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
export async function fetchPhotographerWallpapers({
  provider,
  id,
  page = 1,
  pageSize = 20,
  photographer = null,
} = {}) {
  page = clampPage(page);
  pageSize = clampPageSize(pageSize);
  const seed = normalizePhotographerInfo(
    photographer || { id, provider },
    { id, provider },
  );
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
    const params = buildFilterParams({ page, pageSize });
    const response = await apiRequest(
      `/v1/photographers/${encodeURIComponent(providerSegment)}/${encodeURIComponent(idSegment)}/wallpapers?${params.toString()}`,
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
    return {
      ...feed,
      meta: { page: feed.page, pageSize: feed.pageSize, hasMore: feed.hasMore },
      fetchFailed: false,
      isOfflineFallback: false,
      warning: null,
    };
  } catch (error) {
    noteRateLimit(error);
    return {
      items: [],
      page,
      pageSize,
      hasMore: false,
      partial: false,
      photographer: seed,
      meta: { page, pageSize, hasMore: false },
      fetchFailed: true,
      isOfflineFallback: false,
      // Not friendlyApiMessage's default: that copy promises offline
      // samples, which a creator profile never shows.
      warning:
        error?.status === 429 || error?.status === 400
          ? friendlyApiMessage(error)
          : 'Live catalog unavailable — check your connection and retry.',
      retryAfterSeconds: error?.retryAfterSeconds || null,
    };
  }
}

// TODO(reserved, backend P0 point 1): download tracking is intentionally
// NOT wired. Do not send wallpaper.source.downloadUrl to the backend until
// the SSRF host-check / Unsplash product decision is made by the owner.
// This stays a no-op stub so callers can be added without that risk.
export async function trackProviderDownload(_wallpaper) {
  return null;
}
