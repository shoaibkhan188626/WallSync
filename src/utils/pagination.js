import { MAX_PAGE } from './apiContract';

/**
 * Backend continuation contract (iteration 3): feed/search meta may
 * carry an opaque continuation cursor (`meta.nextCursor`, older /
 * alternate spelling `meta.cursor`) plus `meta.stopReason` saying
 * why the page stopped:
 *   'exhausted'   — catalog drained; no continuation exists.
 *   'depth-limit' — per-request probing bound hit with more
 *                   possibly beyond; hasMore + cursor resume
 *                   probing (backend contract fixtures pin this:
 *                   depth-limit pages carry a live nextCursor).
 *   'deadline'    — page cut short by the server time budget;
 *                   retryable / continuable via the cursor.
 *   'budget'      — page cut short by the provider-call budget;
 *                   retryable / continuable via the cursor.
 *   'cursor-too-large' — continuation state exceeded the wire
 *                   limit and server token storage was
 *                   unavailable; partial, hasMore false, explicit
 *                   cursorError state, never silent truncation.
 *   'cursor-expired' — server-side (KV) continuation token is
 *                   gone/expired; the stored cursor is dead and
 *                   must be cleared, never replayed. Backend
 *                   error details: {restart:true, retryable:false,
 *                   action:'restart-feed'} (CURSOR_EXPIRED /
 *                   INVALID_CURSOR / CURSOR_TOO_LARGE alike).
 *   'cursor-unavailable' — cursor store (KV) temporarily
 *                   unavailable (503 CURSOR_STORE_UNAVAILABLE).
 *                   NOT expiry: backend details {restart:false,
 *                   retryable:true, action:'retry'} — the stored
 *                   cursor + hasMore are preserved and the SAME
 *                   continuation is retried, never cleared into
 *                   a restart that duplicates the feed.
 *   'provider-failure' — every provider failed, nothing
 *                   collected (allProvidersFailed, hasMore false,
 *                   nextCursor null): retry the same request;
 *                   never progress, never a partial success.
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
  CURSOR_TOO_LARGE: 'cursor-too-large',
  CURSOR_EXPIRED: 'cursor-expired',
  CURSOR_UNAVAILABLE: 'cursor-unavailable',
  PROVIDER_FAILURE: 'provider-failure',
};

// Terminal = the stored cursor is dead / no continuation exists.
// CURSOR_UNAVAILABLE is deliberately absent: the cursor is still
// valid, only the store read failed, so the walk is preserved.
const TERMINAL_STOP_REASONS = new Set([
  STOP_REASONS.EXHAUSTED,
  STOP_REASONS.CURSOR_TOO_LARGE,
  STOP_REASONS.CURSOR_EXPIRED,
]);
// Cut-short pages that are partial by definition.
const RETRYABLE_STOP_REASONS = new Set([
  STOP_REASONS.DEADLINE,
  STOP_REASONS.BUDGET,
  STOP_REASONS.CURSOR_UNAVAILABLE,
]);
// Per-request bounds a cursor resumes from (incl. depth-limit).
const CONTINUABLE_STOP_REASONS = new Set([
  STOP_REASONS.DEADLINE,
  STOP_REASONS.BUDGET,
  STOP_REASONS.DEPTH_LIMIT,
]);

// Opaque but bounded. The backend now tokenizes continuation
// state above its 8192-char inline limit (limits.maxCursorLength)
// and 400s CURSOR_TOO_LARGE past it; the frontend cap stays at
// 32768 so cursors issued by older backends are still attempted
// once and surface that explicit restart error instead of being
// silently dropped here. The previous 4096 cap silently dropped
// valid backend cursors and restarted feeds.
// Short server-side opaque tokens (the backend fallback when a
// state cursor would be too large) are accepted exactly like long
// cursors: no minimum length, no format/charset judgement, in any
// of the cursor/token spellings below. A cursor over the limit is
// NOT silently treated as absent (that restarted pagination from
// page 1 with duplicates): it surfaces as an explicit cursorError
// state the screens show with a refresh/retry affordance.
export const MAX_CURSOR_LENGTH = 32768;

export const CURSOR_TOO_LARGE_MESSAGE =
  'WallSync could not continue this feed because the continuation token was too large. Refresh to start a fresh set — results already shown are unchanged.';

const CURSOR_FIELDS = [
  'nextCursor',
  'cursor',
  'nextCursorToken',
  'cursorToken',
  'continuationToken',
  'continuationCursor',
];

/** Classify one raw cursor value without losing the failure mode. */
export function inspectCursor(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    value = String(value);
  }
  if (value === null || value === undefined) {
    return { status: 'absent', cursor: null, length: 0 };
  }
  if (typeof value !== 'string') {
    return { status: 'invalid', cursor: null, length: 0 };
  }
  const cursor = value.trim();
  if (!cursor) return { status: 'absent', cursor: null, length: 0 };
  if (cursor.length > MAX_CURSOR_LENGTH) {
    return { status: 'oversized', cursor: null, length: cursor.length };
  }
  return { status: 'valid', cursor, length: cursor.length };
}

export function normalizeCursor(value) {
  return inspectCursor(value).cursor;
}

export function cursorErrorFromInspection(inspection) {
  if (
    !inspection ||
    inspection.status === 'valid' ||
    inspection.status === 'absent'
  ) {
    return null;
  }
  return {
    code:
      inspection.status === 'oversized' ? 'CURSOR_TOO_LARGE' : 'CURSOR_INVALID',
    message: CURSOR_TOO_LARGE_MESSAGE,
    length: inspection.length || 0,
    maxLength: MAX_CURSOR_LENGTH,
    // Same-request retry can never succeed with an oversized /
    // invalid token: backend contract is restart, not retry.
    retryable: false,
    restart: true,
    restartRequired: true,
    preserveCursor: false,
    recoverable: true,
    action: 'restart-feed',
  };
}

export const CURSOR_ERROR_MESSAGES = {
  CURSOR_TOO_LARGE: CURSOR_TOO_LARGE_MESSAGE,
  CURSOR_INVALID:
    'WallSync could not continue this feed because the continuation token was not valid for it. Refresh to start a fresh set — results already shown are unchanged.',
  CURSOR_EXPIRED:
    'WallSync could not continue this feed because the continuation token has expired. Refresh to start a fresh set — results already shown are unchanged.',
  CURSOR_UNAVAILABLE:
    'WallSync could not continue this feed because the continuation service is temporarily unavailable. Your place is kept — retry loading more to continue from the same point.',
};

// Backend spellings for a continuation failure. Too-large /
// invalid / expired mean the token is dead: clear the stored
// cursor and offer an explicit restart (refresh from page 1),
// never a Load-More retry replaying the same dead token forever.
// The *_UNAVAILABLE spellings are the opposite: the token is
// fine, the store read failed transiently (503) — preserve the
// cursor and retry the same continuation.
const CURSOR_ERROR_CODE_ALIASES = {
  CURSOR_TOO_LARGE: 'CURSOR_TOO_LARGE',
  CURSOR_OVERSIZED: 'CURSOR_TOO_LARGE',
  INVALID_CURSOR: 'CURSOR_INVALID',
  CURSOR_INVALID: 'CURSOR_INVALID',
  CURSOR_MISMATCH: 'CURSOR_INVALID',
  CURSOR_EXPIRED: 'CURSOR_EXPIRED',
  EXPIRED_CURSOR: 'CURSOR_EXPIRED',
  CURSOR_NOT_FOUND: 'CURSOR_EXPIRED',
  CURSOR_MISSING: 'CURSOR_EXPIRED',
  CURSOR_GONE: 'CURSOR_EXPIRED',
  CURSOR_UNAVAILABLE: 'CURSOR_UNAVAILABLE',
  CURSOR_STORE_UNAVAILABLE: 'CURSOR_UNAVAILABLE',
  CURSOR_KV_UNAVAILABLE: 'CURSOR_UNAVAILABLE',
  KV_UNAVAILABLE: 'CURSOR_UNAVAILABLE',
  CURSOR_STORAGE_UNAVAILABLE: 'CURSOR_UNAVAILABLE',
};

// 503s that are explicitly about providers/the service as a whole,
// not the cursor store: those stay ordinary retryable failures and
// the cursor is preserved for the footer retry.
const NON_CURSOR_503_CODES = new Set([
  'ALL_PROVIDERS_FAILED',
  'PROVIDERS_UNAVAILABLE',
  'PROVIDER_UNAVAILABLE',
  'SERVICE_UNAVAILABLE',
  'UPSTREAM_UNAVAILABLE',
  'UPSTREAM_ERROR',
]);

/**
 * True when a cursorError preserves the stored cursor for a
 * same-continuation retry (cursor store unavailable, 503)
 * instead of clearing it into a restart. Legacy shapes without
 * the explicit flags fall back to the code: CURSOR_UNAVAILABLE
 * preserves unless restart was explicitly required.
 */
export function isPreserveCursorError(cursorError) {
  if (!cursorError || typeof cursorError !== 'object') return false;
  if (typeof cursorError.preserveCursor === 'boolean') {
    return cursorError.preserveCursor;
  }
  if (cursorError.restartRequired === true || cursorError.restart === true) {
    return false;
  }
  return cursorError.code === 'CURSOR_UNAVAILABLE';
}

/**
 * Explicit cursorError for a backend error code, or null.
 * `status`/`hadCursor` cover the status-only shapes: 410 Gone on a
 * cursor request is an expired token (restart), and a 503 on a
 * request that carried a cursor is treated as the cursor (KV)
 * store being temporarily unavailable unless the code says it was
 * the providers — preserve the cursor and retry the same request,
 * matching the backend CURSOR_STORE_UNAVAILABLE details
 * {recoverable:true, restart:false, retryable:true, action:'retry'}.
 * Explicit backend `details` win over the code-derived defaults.
 */
export function cursorErrorFromCode(
  code,
  { status, hadCursor = false, details = null } = {},
) {
  const normalized =
    typeof code === 'string'
      ? code
          .trim()
          .toUpperCase()
          .replace(/[-\s]+/g, '_')
      : '';
  let finalCode = CURSOR_ERROR_CODE_ALIASES[normalized] || null;
  if (!finalCode && hadCursor && Number(status) === 410) {
    finalCode = 'CURSOR_EXPIRED';
  }
  if (
    !finalCode &&
    hadCursor &&
    Number(status) === 503 &&
    !NON_CURSOR_503_CODES.has(normalized)
  ) {
    finalCode = 'CURSOR_UNAVAILABLE';
  }
  if (!finalCode) return null;
  const preserveByCode = finalCode === 'CURSOR_UNAVAILABLE';
  const restart =
    typeof details?.restart === 'boolean' ? details.restart : !preserveByCode;
  const retryable =
    typeof details?.retryable === 'boolean'
      ? details.retryable
      : preserveByCode;
  return {
    code: finalCode,
    message: CURSOR_ERROR_MESSAGES[finalCode],
    length: 0,
    maxLength: MAX_CURSOR_LENGTH,
    retryable,
    restart,
    // Restart (refresh from page 1) is the only honest recovery
    // for a dead token; a store-unavailable error keeps the
    // cursor so Load More retries the same continuation.
    restartRequired: restart,
    preserveCursor: !restart,
    recoverable:
      typeof details?.recoverable === 'boolean' ? details.recoverable : true,
    action:
      typeof details?.action === 'string' && details.action
        ? details.action
        : restart
        ? 'restart-feed'
        : 'retry',
  };
}

/** CursorError for a thrown/API error object, or null. */
export function cursorErrorFromError(error, { hadCursor = false } = {}) {
  if (!error || typeof error !== 'object') return null;
  if (error.cursorError) {
    return normalizeCursorError(error.cursorError) || error.cursorError;
  }
  return cursorErrorFromCode(error.code, {
    status: error.status,
    hadCursor,
    details: error.details ?? error.error?.details ?? null,
  });
}

function normalizeCursorError(value) {
  if (!value || typeof value !== 'object') return null;
  const fromCode = cursorErrorFromCode(value.code, {
    details: {
      ...(value.details && typeof value.details === 'object'
        ? value.details
        : value),
      // Legacy frontend shape spelled it restartRequired.
      ...(typeof value.restart !== 'boolean' &&
      typeof value.restartRequired === 'boolean'
        ? { restart: value.restartRequired }
        : {}),
    },
  });
  if (!fromCode) return null;
  return {
    ...fromCode,
    message:
      typeof value.message === 'string' && value.message
        ? value.message
        : fromCode.message,
    length: Number(value.length) || 0,
    maxLength: Number(value.maxLength) || MAX_CURSOR_LENGTH,
  };
}

/**
 * Cursor + explicit error from a meta object or whole feed result.
 * Any valid spelling wins — including a short server token sent
 * alongside an oversized state cursor — so the token fallback is a
 * real continuation, not a restart. Only when no valid cursor
 * exists does an oversized/invalid one become cursorError.
 */
export function extractCursorResult(source) {
  if (!source || typeof source !== 'object') {
    return { cursor: null, cursorError: null };
  }
  const meta =
    source.meta && typeof source.meta === 'object' ? source.meta : null;
  const candidates = [];
  if (meta) {
    for (const field of CURSOR_FIELDS) candidates.push(meta[field]);
    candidates.push(meta.token);
  }
  for (const field of CURSOR_FIELDS) candidates.push(source[field]);
  let firstError = null;
  for (const candidate of candidates) {
    const inspection = inspectCursor(candidate);
    if (inspection.status === 'valid') {
      return { cursor: inspection.cursor, cursorError: null };
    }
    if (!firstError) firstError = cursorErrorFromInspection(inspection);
  }
  return {
    cursor: null,
    cursorError:
      firstError ??
      normalizeCursorError(meta?.cursorError) ??
      normalizeCursorError(source.cursorError),
  };
}

/** Cursor from a meta object or a whole feed result, either spelling. */
export function extractCursor(source) {
  return extractCursorResult(source).cursor;
}

export function extractCursorError(source) {
  return extractCursorResult(source).cursorError;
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
  if (reason === 'cursor-too-large' || reason === 'cursor-toolarge') {
    return STOP_REASONS.CURSOR_TOO_LARGE;
  }
  if (
    reason === 'cursor-expired' ||
    reason === 'expired-cursor' ||
    reason === 'cursor-not-found' ||
    reason === 'cursor-gone'
  ) {
    return STOP_REASONS.CURSOR_EXPIRED;
  }
  if (
    reason === 'cursor-unavailable' ||
    reason === 'cursor-store-unavailable' ||
    reason === 'cursor-kv-unavailable' ||
    reason === 'kv-unavailable'
  ) {
    return STOP_REASONS.CURSOR_UNAVAILABLE;
  }
  if (reason === 'provider-failure' || reason === 'providers-failed') {
    return STOP_REASONS.PROVIDER_FAILURE;
  }
  return null;
}

/** Explicit cursorError implied by a terminal cursor stopReason. */
export function cursorErrorForStopReason(stopReason) {
  const reason = normalizeStopReason(stopReason);
  if (reason === STOP_REASONS.CURSOR_TOO_LARGE) {
    return cursorErrorFromCode('CURSOR_TOO_LARGE');
  }
  if (reason === STOP_REASONS.CURSOR_EXPIRED) {
    return cursorErrorFromCode('CURSOR_EXPIRED');
  }
  if (reason === STOP_REASONS.CURSOR_UNAVAILABLE) {
    return cursorErrorFromCode('CURSOR_UNAVAILABLE');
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

export function isContinuableStopReason(stopReason) {
  return CONTINUABLE_STOP_REASONS.has(normalizeStopReason(stopReason));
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
  cursorError,
  allProvidersFailed = false,
  serviceUnavailable = false,
}) {
  if (isOfflineFallback) return false;
  // Complete failure (every provider failed / service down) with
  // no items is not progress: Load More would skip past a page
  // nobody answered. Retry of the same page/selection is the only
  // affordance; a partial-empty page (some providers answered)
  // keeps its continuation below.
  const completeFailure = Boolean(allProvidersFailed || serviceUnavailable);
  if (completeFailure && (!Array.isArray(items) || items.length === 0)) {
    return false;
  }
  if (Number(page) >= MAX_PAGE) return false;
  const reason = normalizeStopReason(stopReason) ?? extractStopReason({ meta });
  // Terminal stop reasons win over every other signal, including a
  // contradictory hasMore/cursor: the backend will not serve a
  // continuation, so offering Load More would loop or 400.
  if (isTerminalStopReason(reason)) return false;
  const continuation = normalizeCursor(cursor) ?? extractCursor({ meta });
  // Oversized/invalid cursor with no valid token fallback: paging
  // cannot continue and page-param fallback would silently restart
  // / duplicate. hasMore is false; the explicit cursorError state
  // (resolveFeedContinuation / feedState) carries the retry.
  const explicitCursorError =
    normalizeCursorError(cursorError) ??
    (inspectCursor(cursor).status === 'oversized' ||
    inspectCursor(cursor).status === 'invalid'
      ? cursorErrorFromInspection(inspectCursor(cursor))
      : null) ??
    extractCursorError({ meta });
  // A preserve-cursor error (store unavailable) keeps the walk:
  // the stored cursor / backend hasMore below still decide. Only
  // restart errors end pagination here.
  if (
    !continuation &&
    explicitCursorError &&
    !isPreserveCursorError(explicitCursorError)
  ) {
    return false;
  }
  // A live cursor IS a continuation, even when a deadline/budget
  // page came back short (or empty) and hasMore was left false.
  if (continuation) return true;
  if (meta && typeof meta.hasMore === 'boolean' && meta.hasMore) return true;
  // Deadline/budget/depth-limit without a cursor (older backend):
  // the page stopped at a per-request bound, not drained — allow
  // the page-param fallback.
  if (isContinuableStopReason(reason)) return true;
  // Partial page (some providers down/timed out): a short page is
  // not exhaustion — the missing providers and deeper offset
  // windows may still have items. On-device the All feed capped
  // at 8 with hasMore=false and no way to continue. Allow the
  // next page; a failed/empty append surfaces the inline retry
  // instead of auto-looping (see usePaginatedFeed).
  if (partial && !completeFailure && Array.isArray(items) && items.length > 0) {
    return true;
  }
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
  cursorError,
  allProvidersFailed = false,
  serviceUnavailable = false,
} = {}) {
  const reason = normalizeStopReason(stopReason) ?? extractStopReason({ meta });
  const extracted = extractCursorResult({ meta });
  const validCursor = normalizeCursor(cursor) ?? extracted.cursor;
  const stopCursorError = cursorErrorForStopReason(reason);
  const passedCursorError = normalizeCursorError(cursorError);
  // A valid token fallback supersedes a restart error (the walk
  // can continue), but a preserve-cursor error (store
  // unavailable) is the state of THIS continuation: it surfaces
  // alongside the preserved cursor so the retry is explicit.
  const explicitCursorError = stopCursorError
    ? passedCursorError ?? stopCursorError
    : passedCursorError && isPreserveCursorError(passedCursorError)
    ? passedCursorError
    : validCursor
    ? null
    : passedCursorError ??
      cursorErrorFromInspection(inspectCursor(cursor)) ??
      extracted.cursorError;
  const hasMore = resolveHasMore({
    meta,
    items,
    pageSize,
    isOfflineFallback,
    page,
    partial,
    cursor: validCursor,
    stopReason: reason,
    cursorError: explicitCursorError,
    allProvidersFailed,
    serviceUnavailable,
  });
  return {
    hasMore,
    stopReason: reason,
    // Preserve-cursor errors keep the stored cursor for the
    // same-continuation retry; restart errors clear it.
    cursor:
      hasMore &&
      (!explicitCursorError || isPreserveCursorError(explicitCursorError))
        ? validCursor
        : null,
    // Explicit oversized-cursor state: never a silent null restart.
    cursorError: explicitCursorError,
    retryable:
      isContinuableStopReason(reason) ||
      Boolean(explicitCursorError?.retryable),
    terminal: isTerminalStopReason(reason),
  };
}
