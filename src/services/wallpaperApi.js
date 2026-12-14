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
  sanitizeQuery,
  seededShuffle,
} from '../utils/apiContract';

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
function errorResult({ error, page, fallbackItems }) {
  noteRateLimit(error);
  const isValidation = error?.status === 400;
  const items = isValidation ? [] : fallbackItems;
  return {
    items,
    meta: { count: items.length, page, hasMore: false },
    isOfflineFallback: !isValidation,
    warning: friendlyApiMessage(error),
    retryAfterSeconds: error?.retryAfterSeconds || null,
  };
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
  try {
    const blocked = cooldownError();
    if (blocked) throw blocked;
    const params = new URLSearchParams({
      category,
      provider,
      page: String(page),
      pageSize: String(pageSize),
    });
    // Seeded only on pull-to-refresh (and its pagination): the backend
    // offsets provider pages + shuffles deterministically per seed.
    if (seed) {
      params.set('seed', seed);
    }
    // Tone/colour are omitted when unfiltered (absent = unfiltered
    // in the backend contract); invalid values never reach here.
    if (tone !== 'all') {
      params.set('tone', tone);
    }
    if (color) {
      params.set('color', color);
    }

    const response = await apiRequest(`/v1/discover?${params.toString()}`);
    const liveItems = response.data || [];

    // Legitimate empty results stay empty; fallback is error-only.

    return {
      items: liveItems,
      meta: response.meta || {},
      isOfflineFallback: false,
    };
  } catch (error) {
    return errorResult({
      error,
      page,
      // Offline refresh should still visibly change the feed. With a
      // tone/colour filter active there is no honest mock fallback
      // (samples are not tone/colour classified), so stay empty and
      // let the warning banner explain instead of showing unfiltered
      // samples as if they matched.
      fallbackItems:
        page === 1 && tone === 'all' && !color
          ? seededShuffle(filterMockCatalog({ category, provider }), seed)
          : [],
    });
  }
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
  try {
    const blocked = cooldownError();
    if (blocked) throw blocked;
    const params = new URLSearchParams({
      q: query,
      category,
      provider,
      page: String(page),
      pageSize: String(pageSize),
    });
    if (tone !== 'all') {
      params.set('tone', tone);
    }
    if (color) {
      params.set('color', color);
    }

    const response = await apiRequest(`/v1/search?${params.toString()}`);
    const liveItems = response.data || [];

    // Legitimate empty results stay empty; fallback is error-only.

    return {
      items: liveItems,
      meta: response.meta || {},
      isOfflineFallback: false,
    };
  } catch (error) {
    return errorResult({
      error,
      page,
      // Same honesty rule as discover: no unfiltered mock samples
      // presented as tone/colour matches.
      fallbackItems:
        page === 1 && tone === 'all' && !color
          ? filterMockCatalog({ category, provider, query })
          : [],
    });
  }
}

// TODO(reserved, backend P0 point 1): download tracking is intentionally
// NOT wired. Do not send wallpaper.source.downloadUrl to the backend until
// the SSRF host-check / Unsplash product decision is made by the owner.
// This stays a no-op stub so callers can be added without that risk.
export async function trackProviderDownload(_wallpaper) {
  return null;
}
