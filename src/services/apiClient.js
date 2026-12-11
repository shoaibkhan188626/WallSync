import { Platform } from 'react-native';

// Android emulator maps 10.0.2.2 to host localhost; on physical USB devices run:
// adb reverse tcp:8787 tcp:8787
const DEFAULT_DEV_BASE_URL =
  Platform.OS === 'android' ? 'http://127.0.0.1:8787' : 'http://localhost:8787';

const API_BASE_URL = DEFAULT_DEV_BASE_URL;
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
      const message =
        payload?.error?.message || `API request failed (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      error.code = payload?.error?.code || 'API_ERROR';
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
