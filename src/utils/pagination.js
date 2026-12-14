export function resolveHasMore({ meta, items, pageSize, isOfflineFallback }) {
  if (isOfflineFallback) return false;
  if (meta && typeof meta.hasMore === 'boolean') return meta.hasMore;
  return Array.isArray(items) && items.length >= pageSize;
}
