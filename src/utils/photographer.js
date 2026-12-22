// Photographer profile contract (backend, additive):
//   source.photographerInfo = {
//     id, name, profileUrl, avatarUrl,
//     support: 'api' | 'search' | 'unsupported',
//   }
// source.photographer (plain display string) is unchanged and stays
// the fallback name. Items cached/favourited before this contract
// have no photographerInfo at all — those creators are NOT tappable;
// there is no honest id to open a profile with, so nothing is faked.
//
// support meanings, kept honest in the UI copy:
//   'api'         the provider API lists this creator's own work
//   'search'      no creator endpoint; results are a name search
//   'unsupported' no in-app listing; external profile only (if any)
import {
  cursorErrorForStopReason,
  extractCursorResult,
  extractStopReason,
  isRetryableStopReason,
  isTerminalStopReason,
} from './pagination';

export const PHOTOGRAPHER_SUPPORT = {
  API: 'api',
  SEARCH: 'search',
  UNSUPPORTED: 'unsupported',
};

const SUPPORT_VALUES = new Set(Object.values(PHOTOGRAPHER_SUPPORT));

function cleanString(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function httpUrl(value) {
  const url = cleanString(value);
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/**
 * Normalize a raw photographerInfo (or the photographer object from
 * the profile endpoint). Returns null when there is no usable id —
 * callers must treat that as "not tappable", never invent one.
 * `fallback` supplies { provider, name } from the wallpaper itself.
 * An unrecognized/missing support stays null (unknown) rather than
 * being guessed as 'api'; the profile screen labels it neutrally.
 */
export function normalizePhotographerInfo(raw, fallback = {}) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const id = cleanString(raw.id);
  if (!id) {
    return null;
  }
  const support = cleanString(raw.support)?.toLowerCase();
  return {
    id,
    name:
      cleanString(raw.name) || cleanString(fallback.name) || 'Unknown creator',
    profileUrl: httpUrl(raw.profileUrl),
    avatarUrl: httpUrl(raw.avatarUrl),
    support: SUPPORT_VALUES.has(support) ? support : null,
    provider:
      cleanString(raw.provider)?.toLowerCase() ||
      cleanString(fallback.provider)?.toLowerCase() ||
      null,
  };
}

/**
 * The tappable photographer for a wallpaper, or null for legacy
 * items without photographerInfo (or without a provider to scope
 * the id to — the same name/id on another provider is a different
 * profile, so provider is part of the identity).
 */
export function photographerFromWallpaper(wallpaper) {
  const source = wallpaper?.source || {};
  const info = normalizePhotographerInfo(source.photographerInfo, {
    provider: source.provider,
    name: source.photographer,
  });
  if (!info || !info.provider) {
    return null;
  }
  return info;
}

/** Section heading for the profile grid, honest about support. */
export function photographerSupportLabel(support, name) {
  switch (support) {
    case PHOTOGRAPHER_SUPPORT.API:
      return name ? `All work by ${name}` : 'All work by this creator';
    case PHOTOGRAPHER_SUPPORT.SEARCH:
      return 'Results matching this creator';
    case PHOTOGRAPHER_SUPPORT.UNSUPPORTED:
      return 'Creator profile';
    default:
      return 'Wallpapers';
  }
}

/** Generic initials placeholder when the provider sends no avatar. */
export function photographerInitials(name) {
  const words = String(name || '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) {
    return '?';
  }
  return words
    .slice(0, 2)
    .map(word => word[0].toUpperCase())
    .join('');
}

/**
 * Normalize the profile endpoint payload into the feed shape the
 * screen consumes. Tolerant of envelope placement: items may arrive
 * as payload.data (array, discover/search style), payload.data.items
 * or payload.items; paging fields may sit in meta or alongside items;
 * photographer may sit at the top level, in data or in meta. The
 * requested photographer is the fallback identity so the header
 * never blanks out on a sparse response.
 */
export function normalizePhotographerResponse(payload, requested = {}) {
  const data = payload?.data;
  const meta = payload?.meta || {};
  const feed =
    data && !Array.isArray(data) && typeof data === 'object'
      ? data
      : payload && typeof payload === 'object'
      ? payload
      : {};
  const items = Array.isArray(data)
    ? data
    : Array.isArray(feed.items)
    ? feed.items
    : [];
  const page = Number(feed.page ?? meta.page ?? requested.page) || 1;
  const pageSize =
    Number(feed.pageSize ?? meta.pageSize ?? requested.pageSize) ||
    items.length ||
    20;
  const hasMoreRaw = feed.hasMore ?? meta.hasMore;
  const stopReason = extractStopReason(payload);
  const extracted = extractCursorResult(payload);
  const cursor = isTerminalStopReason(stopReason) ? null : extracted.cursor;
  const cursorError =
    cursorErrorForStopReason(stopReason) ??
    (isTerminalStopReason(stopReason) ? null : extracted.cursorError);
  // Same cache/partial normalization as classifyPartialResponse:
  // explicit cachePartial implies cached+partial; complete failure
  // is partial, never complete.
  const explicitCachePartial = Boolean(
    meta.cachePartial || feed.cachePartial || payload?.cachePartial,
  );
  const cached = Boolean(
    meta.cached || feed.cached || payload?.cached || explicitCachePartial,
  );
  const allProvidersFailed = Boolean(
    meta.allProvidersFailed ||
      feed.allProvidersFailed ||
      payload?.allProvidersFailed,
  );
  const serviceUnavailable = Boolean(
    meta.serviceUnavailable ||
      feed.serviceUnavailable ||
      payload?.serviceUnavailable ||
      allProvidersFailed,
  );
  const partial = Boolean(
    feed.partial ||
      meta.partial ||
      payload?.partial ||
      explicitCachePartial ||
      allProvidersFailed ||
      serviceUnavailable ||
      (Array.isArray(meta.providerWarnings) && meta.providerWarnings.length) ||
      isRetryableStopReason(stopReason) ||
      cursorError,
  );
  const photographer =
    normalizePhotographerInfo(
      payload?.photographer || feed.photographer || meta.photographer,
      requested,
    ) ||
    normalizePhotographerInfo(requested, requested) ||
    null;
  return {
    items,
    page,
    pageSize,
    // Terminal stop reasons end the walk; a live cursor continues
    // it even on a short deadline/budget page.
    // Continuable via cursor exactly like Discover: a live cursor
    // (incl. short server token) continues a short/empty budget or
    // deadline page even when hasMore was left false; an oversized
    // cursor with no token fallback is an explicit cursorError.
    hasMore:
      isTerminalStopReason(stopReason) || cursorError
        ? false
        : cursor
        ? true
        : typeof hasMoreRaw === 'boolean'
        ? hasMoreRaw
        : items.length >= pageSize,
    cursor,
    nextCursor: cursor,
    cursorError,
    cached,
    stopReason,
    partial,
    cachePartial: cached && partial,
    allProvidersFailed,
    serviceUnavailable,
    photographer,
  };
}
