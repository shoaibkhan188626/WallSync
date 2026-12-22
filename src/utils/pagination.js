import { MAX_PAGE } from './apiContract';

export function resolveHasMore({
  meta,
  items,
  pageSize,
  isOfflineFallback,
  page,
  partial = false,
}) {
  if (isOfflineFallback) return false;
  if (Number(page) >= MAX_PAGE) return false;
  if (meta && typeof meta.hasMore === 'boolean' && meta.hasMore) return true;
  // Partial page (some providers down/timed out): a short page is
  // not exhaustion — the missing providers and deeper offset
  // windows may still have items. On-device the All feed capped
  // at 8 with hasMore=false and no way to continue. Allow the
  // next page; a failed/empty append surfaces the inline retry
  // instead of auto-looping (see usePaginatedFeed).
  if (partial && Array.isArray(items) && items.length > 0) return true;
  if (meta && typeof meta.hasMore === 'boolean') return meta.hasMore;
  return Array.isArray(items) && items.length >= pageSize;
}
