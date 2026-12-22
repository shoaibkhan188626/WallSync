import { MAX_PAGE } from './apiContract';

/**
 * Backend continuation contract (iteration 3): feed/search meta may
 * carry an opaque continuation cursor (`meta.nextCursor`, older /
 * alternate spelling `meta.cursor`) plus `meta.stopReason` saying
 * why the page stopped:
 *   'exhausted'   — catalog drained; no continuation exists.
 *   'depth-limit' — backend depth ceiling hit; no continuation
 *                   will be served for this selection.
 *   'deadline'    — page cut short by the server time budget;
 *                   retryable / continuable via the cursor.
 *   'budget'      — page cut short by the provider-call budget;
 *                   retryable / continuable via the cursor.
 * The cursor is opaque: never parsed, only stored from a response
 * and sent back verbatim on the next load-more for the SAME
 * query/filter/category selection. Absent cursor (older backend)
 * falls back to the page parameter exactly as before.
 */
export const STOP_REASONS = {
  EXHAUSTED: 'exhausted',
  DEPTH_LIMIT: 'depth-limit',
  DEADLINE: 'deadline',
  BUDGET: 'budget',
};

const TERMINAL_STOP_REASONS = new Set([
  STOP_REASONS.EXHAUSTED,
  STOP_REASONS.DEPTH_LIMIT,
]);
const RETRYABLE_STOP_REASONS = new Set([
  STOP_REASONS.DEADLINE,
  STOP_REASONS.BUDGET,
]);

// Opaque but bounded: a cursor is a continuation token, not a
// payload. Anything absurd is treated as absent (page fallback)
// rather than echoed back to the backend.
export const MAX_CURSOR_LENGTH = 4096;

export function normalizeCursor(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    value = String(value);
  }
  if (typeof value !== 'string') return null;
  const cursor = value.trim();
  if (!cursor || cursor.length > MAX_CURSOR_LENGTH) return null;
  return cursor;
}

/** Cursor from a meta object or a whole feed result, either spelling. */
export function extractCursor(source) {
  if (!source || typeof source !== 'object') return null;
  const meta =
    source.meta && typeof source.meta === 'object' ? source.meta : null;
  return (
    normalizeCursor(meta?.nextCursor) ??
    normalizeCursor(meta?.cursor) ??
    normalizeCursor(source.nextCursor) ??
    normalizeCursor(source.cursor)
  );
}

export function normalizeStopReason(value) {
  if (typeof value !== 'string') return null;
  const reason = value
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
  if (reason === 'exhausted' || reason === 'complete' || reason === 'done') {
    return STOP_REASONS.EXHAUSTED;
  }
  if (
    reason === 'depth-limit' ||
    reason === 'depthlimit' ||
    reason === 'max-depth' ||
    reason === 'depth'
  ) {
    return STOP_REASONS.DEPTH_LIMIT;
  }
  if (
    reason.startsWith('deadline') ||
    reason === 'timeout' ||
    reason === 'time-budget'
  ) {
    return STOP_REASONS.DEADLINE;
  }
  if (reason.startsWith('budget')) {
    return STOP_REASONS.BUDGET;
  }
  return null;
}

export function extractStopReason(source) {
  if (!source || typeof source !== 'object') return null;
  const meta =
    source.meta && typeof source.meta === 'object' ? source.meta : null;
  return (
    normalizeStopReason(meta?.stopReason) ??
    normalizeStopReason(source.stopReason)
  );
}

export function isTerminalStopReason(stopReason) {
  return TERMINAL_STOP_REASONS.has(normalizeStopReason(stopReason));
}

export function isRetryableStopReason(stopReason) {
  return RETRYABLE_STOP_REASONS.has(normalizeStopReason(stopReason));
}

export function resolveHasMore({
  meta,
  items,
  pageSize,
  isOfflineFallback,
  page,
  partial = false,
  cursor,
  stopReason,
}) {
  if (isOfflineFallback) return false;
  if (Number(page) >= MAX_PAGE) return false;
  const reason = normalizeStopReason(stopReason) ?? extractStopReason({ meta });
  // Terminal stop reasons win over every other signal, including a
  // contradictory hasMore/cursor: the backend will not serve a
  // continuation, so offering Load More would loop or 400.
  if (isTerminalStopReason(reason)) return false;
  const continuation = normalizeCursor(cursor) ?? extractCursor({ meta });
  // A live cursor IS a continuation, even when a deadline/budget
  // page came back short (or empty) and hasMore was left false.
  if (continuation) return true;
  if (meta && typeof meta.hasMore === 'boolean' && meta.hasMore) return true;
  // Deadline/budget without a cursor (older backend): the page was
  // cut short, not drained — allow the page-param fallback.
  if (isRetryableStopReason(reason)) return true;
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

/**
 * Full continuation state for one feed response: the cursor to
 * store (null when terminal / exhausted / offline, so a stale
 * cursor can never be replayed), the normalized stopReason, and
 * whether Load More may be offered.
 */
export function resolveFeedContinuation({
  meta,
  items,
  pageSize,
  isOfflineFallback,
  page,
  partial = false,
  cursor,
  stopReason,
} = {}) {
  const reason = normalizeStopReason(stopReason) ?? extractStopReason({ meta });
  const hasMore = resolveHasMore({
    meta,
    items,
    pageSize,
    isOfflineFallback,
    page,
    partial,
    cursor,
    stopReason: reason,
  });
  return {
    hasMore,
    stopReason: reason,
    cursor: hasMore ? normalizeCursor(cursor) ?? extractCursor({ meta }) : null,
    retryable: isRetryableStopReason(reason),
    terminal: isTerminalStopReason(reason),
  };
}
