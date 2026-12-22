import { API_BASE_URL } from '../config/api';
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  friendlyApiMessage,
} from '../utils/apiContract';

export async function apiRequest(path, options = {}) {
  // Callers with a heavier server budget (filtered discover/search)
  // pass timeoutMs; see resolveRequestTimeoutMs in apiContract for
  // how the numbers relate to the backend aggregation cap.
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, ...fetchOptions } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(fetchOptions.headers || {}),
      },
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.ok) {
      const error = new Error('API request failed');
      error.status = response.status;
      error.code = payload?.error?.code || 'API_ERROR';
      // Structured recovery contract (e.g. cursor errors:
      // {recoverable, restart, retryable, action}) travels with
      // the error so classification can tell a same-cursor retry
      // (503 store unavailable) from a restart (expired/invalid).
      if (payload?.error?.details && typeof payload.error.details === 'object') {
        error.details = payload.error.details;
      }
      const retryAfter = Number(response.headers?.get?.('Retry-After'));
      if (Number.isFinite(retryAfter) && retryAfter > 0) {
        error.retryAfterSeconds = retryAfter;
      }
      // Backend errors are generic now; map to friendly copy, no leaking.
      error.message = friendlyApiMessage(error);
      throw error;
    }

    return payload;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function getApiBaseUrl() {
  return API_BASE_URL;
}
