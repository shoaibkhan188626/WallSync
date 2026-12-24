// Pure API-base-URL resolution (no React Native imports, unit-tested).
// The production URL is injected at build time by the Gradle
// generateWallSyncApiConfig task (see android/app/build.gradle) from
// android/gradle.properties (override: -PWALLSYNC_API_BASE_URL) into
// api.generated.js. Release builds fail in Gradle when it is missing,
// non-https or still the placeholder, so a release can never ship
// pointing at the placeholder below.
export const PLACEHOLDER_API_BASE_URL =
  'https://YOUR-WALLSYNC-API.example.com';

export function isPlaceholderApiBaseUrl(url) {
  return (
    !url ||
    typeof url !== 'string' ||
    url.includes('YOUR-WALLSYNC-API') ||
    url.includes('example.com')
  );
}

export function resolveProductionApiBaseUrl(injected) {
  const trimmed = typeof injected === 'string' ? injected.trim() : '';
  return trimmed || PLACEHOLDER_API_BASE_URL;
}

export function resolveApiBaseUrl({ isDev, platformOS, injected }) {
  if (isDev) {
    // Local backend (wrangler dev). On Android the phone reaches it
    // via adb reverse tcp:8787, which `npm run android:dev` sets up.
    return platformOS === 'android'
      ? 'http://127.0.0.1:8787'
      : 'http://localhost:8787';
  }
  return resolveProductionApiBaseUrl(injected);
}
