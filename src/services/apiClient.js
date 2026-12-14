import { API_BASE_URL } from '../config/api';
import { friendlyApiMessage } from '../utils/apiContract';
const REQUEST_TIMEOUT_MS = 12000;

export async function apiRequest(path, options = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.ok) {
      const error = new Error('API request failed');
      error.status = response.status;
      error.code = payload?.error?.code || 'API_ERROR';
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
