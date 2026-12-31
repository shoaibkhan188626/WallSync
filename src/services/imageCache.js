import FastImage from 'react-native-fast-image';
import { IMAGE_HEADERS } from '../utils/constants';

/**
 * Disk+memory image cache via FastImage (Glide on Android,
 * SDWebImage on iOS). Provider image URLs are immutable for a
 * given wallpaper, so cacheControl 'immutable' is correct: a
 * preview/original is downloaded once and served from disk on
 * every later grid render, Details open and app restart.
 */

export function cachedImageSource(uri, priority = 'normal') {
  return {
    uri,
    headers: IMAGE_HEADERS,
    priority,
    cache: 'immutable',
  };
}

// Session-level dedupe so re-renders / segment recycling never
// re-issue preloads for URLs already requested. Bounded: the
// oldest entries fall out (FastImage's own disk cache is the
// real store; this set only avoids duplicate preload calls).
const MAX_TRACKED_PREFETCHES = 600;
const prefetched = new Set();

export function prefetchImageUrls(urls, priority = 'low', maxFresh = 60) {
  const fresh = [];
  for (const url of urls || []) {
    if (fresh.length >= maxFresh) break;
    if (!url || typeof url !== 'string' || prefetched.has(url)) {
      continue;
    }
    prefetched.add(url);
    fresh.push(cachedImageSource(url, priority));
  }
  while (prefetched.size > MAX_TRACKED_PREFETCHES) {
    prefetched.delete(prefetched.values().next().value);
  }
  if (fresh.length > 0) {
    // Fire-and-forget: a failed preload just means the card
    // loads normally when it scrolls into view.
    FastImage.preload(fresh).catch(() => {});
  }
  return fresh.length;
}

/**
 * Warm the cache for a page of wallpapers. Previews by default
 * (grid), originals when asked (e.g. the tapped wallpaper, so
 * Details' full-resolution layer is already on disk).
 */
export function prefetchWallpaperImages(
  items,
  { original = false, limit = 40, priority = 'low' } = {},
) {
  // Scan the whole loaded list, not slice(0, limit): with the
  // old slice, appended pages past the first 60 items were
  // never prefetched and scrolled in as blank cards. The
  // session dedupe set makes re-scanning cheap; `limit` now
  // caps how many *new* preloads one call may issue.
  const urls = (items || []).map(item =>
    original
      ? item?.source?.originalUrl || item?.source?.previewUrl
      : item?.source?.previewUrl,
  );
  return prefetchImageUrls(urls, priority, limit);
}

export function clearImageCaches() {
  prefetched.clear();
  return Promise.all([
    FastImage.clearMemoryCache().catch(() => {}),
    FastImage.clearDiskCache().catch(() => {}),
  ]);
}
