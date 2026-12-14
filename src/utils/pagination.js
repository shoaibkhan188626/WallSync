import { MAX_PAGE } from './apiContract';

export function resolveHasMore({ meta, items, pageSize, isOfflineFallback, page }) {
  if (isOfflineFallback) return false;
  if (Number(page) >= MAX_PAGE) return false;
  if (meta && typeof meta.hasMore === 'boolean') return meta.hasMore;
  return Array.isArray(items) && items.length >= pageSize;
}
