import { Platform } from 'react-native';
import { INJECTED_API_BASE_URL } from './api.generated';
import {
  resolveApiBaseUrl,
  resolveProductionApiBaseUrl,
} from './apiConfig';

// Injected at build time (Gradle generateWallSyncApiConfig); falls
// back to the placeholder, which the release Gradle guard rejects —
// a release build cannot ship with the placeholder. See apiConfig.js.
export const PRODUCTION_API_BASE_URL =
  resolveProductionApiBaseUrl(INJECTED_API_BASE_URL);

export const API_BASE_URL = resolveApiBaseUrl({
  isDev: __DEV__,
  platformOS: Platform.OS,
  injected: INJECTED_API_BASE_URL,
});
