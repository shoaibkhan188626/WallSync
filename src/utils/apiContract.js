import { WALLPAPER_CATEGORIES, WALLPAPER_PROVIDERS } from './constants';

// Backend contract (wallsync_backend validation.js): keep in sync.
export const MAX_QUERY_LENGTH = 100;
export const MAX_PAGE = 100;
export const MIN_PAGE_SIZE = 6;
export const MAX_PAGE_SIZE = 40;

const CATEGORY_IDS = new Set(WALLPAPER_CATEGORIES.map(c => c.id));
const PROVIDER_IDS = new Set(WALLPAPER_PROVIDERS.map(p => p.id));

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
