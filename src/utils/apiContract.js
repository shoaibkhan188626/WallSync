import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_COLORS,
  WALLPAPER_PROVIDERS,
  WALLPAPER_TONES,
} from './constants';

// Backend contract (wallsync_backend validation.js): keep in sync.
export const MAX_QUERY_LENGTH = 100;
export const MAX_PAGE = 100;
export const MIN_PAGE_SIZE = 6;
export const MAX_PAGE_SIZE = 40;
export const MAX_SEED_LENGTH = 32;
const SEED_PATTERN = /^[A-Za-z0-9_-]+$/;

// Request timeouts, aligned with the backend budget: provider
// aggregation is capped at ~6s server-side (no retry-on-timeout),
// plus a bounded dominant-colour extraction pass and serialization.
// The old flat 12s client timeout fired while slow-but-healthy
// backend responses were still in flight (observed 16.5s/29s local
// responses before the backend cap), so the client budget must sit
// comfortably above the server cap plus mobile network/TLS overhead
// rather than racing it. Filtered requests (tone/colour/provider)
// do extra server work — extraction over more candidates, deeper
// single-provider pages — so they get a longer budget; the loading
// skeleton covers the wait either way.
export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
export const FILTERED_REQUEST_TIMEOUT_MS = 20000;

/**
 * Timeout for a discover/search request given its (already
 * normalized) filters. Any active tone, colour or provider filter
 * selects the longer budget.
 */
export function resolveRequestTimeoutMs({
  tone = 'all',
  color = null,
  provider = 'all',
} = {}) {
  const filtered = tone !== 'all' || Boolean(color) || provider !== 'all';
  return filtered
    ? FILTERED_REQUEST_TIMEOUT_MS
    : DEFAULT_REQUEST_TIMEOUT_MS;
}

const CATEGORY_IDS = new Set(WALLPAPER_CATEGORIES.map(c => c.id));
const PROVIDER_IDS = new Set(WALLPAPER_PROVIDERS.map(p => p.id));
const TONE_IDS = new Set(WALLPAPER_TONES.map(t => t.id));
const COLOR_IDS = new Set(WALLPAPER_COLORS.map(c => c.id));

export function clampPage(page) {
  const value = Number(page);
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_PAGE, Math.max(1, Math.floor(value)));
}

export function clampPageSize(pageSize) {
  const value = Number(pageSize);
  if (!Number.isFinite(value)) return 20;
  return Math.min(MAX_PAGE_SIZE, Math.max(MIN_PAGE_SIZE, Math.floor(value)));
}

export function sanitizeQuery(query) {
  return String(query || '').trim().slice(0, MAX_QUERY_LENGTH);
}

export function normalizeCategory(category) {
  const id = String(category || 'all').toLowerCase();
  return CATEGORY_IDS.has(id) ? id : 'all';
}

export function normalizeProvider(provider) {
  const id = String(provider || 'all').toLowerCase();
  return PROVIDER_IDS.has(id) ? id : 'all';
}

/**
 * Phase B tone filter (backend contract): 'all' | 'dark' | 'amoled'.
 * Anything else collapses to 'all', which callers omit from the
 * request — an invalid tone is never sent.
 */
export function normalizeTone(tone) {
  const id = String(tone || 'all').toLowerCase();
  return TONE_IDS.has(id) ? id : 'all';
}

/**
 * Phase B colour filter (backend contract): one of the nine colour
 * ids, or null for unfiltered. 'all', empty and invalid values all
 * collapse to null, which callers omit — never sent.
 */
export function normalizeColor(color) {
  if (typeof color !== 'string') return null;
  const id = color.trim().toLowerCase();
  return COLOR_IDS.has(id) ? id : null;
}

/**
 * Discover refresh seed (backend parseSeed contract): a short opaque
 * token, or null. Invalid seeds are omitted rather than sent, so the
 * backend never 400s a refresh the app generated.
 */
export function normalizeSeed(seed) {
  if (typeof seed !== 'string') return null;
  if (
    seed.length === 0 ||
    seed.length > MAX_SEED_LENGTH ||
    !SEED_PATTERN.test(seed)
  ) {
    return null;
  }
  return seed;
}

/** Deterministic shuffle for the offline mock fallback on refresh. */
/* eslint-disable no-bitwise -- FNV-1a hash + mulberry32 PRNG */
export function seededShuffle(items, seed) {
  const shuffled = [...items];
  const normalized = normalizeSeed(seed);
  if (!normalized || shuffled.length < 2) return shuffled;
  let state = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    state ^= normalized.charCodeAt(i);
    state = Math.imul(state, 0x01000193);
  }
  state >>>= 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/* eslint-enable no-bitwise */

/** User-facing message; never surface raw provider/server detail. */
export function friendlyApiMessage(error) {
  if (error?.status === 429) {
    const wait = Number(error.retryAfterSeconds);
    return Number.isFinite(wait) && wait > 0
      ? `Too many requests — please retry in ${Math.ceil(wait)}s.`
      : 'Too many requests — please wait a moment and retry.';
  }
  if (error?.status === 400) {
    return 'That search could not be processed. Try a shorter query or different filters.';
  }
  return 'Live catalog unavailable — showing offline samples.';
}
