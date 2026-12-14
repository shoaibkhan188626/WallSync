import { Platform } from 'react-native';

// TODO(release): set this to the deployed WallSync backend URL before
// shipping a release build. It is a placeholder, not a live service.
export const PRODUCTION_API_BASE_URL =
  'https://YOUR-WALLSYNC-API.example.com';

// Local backend (wrangler dev) is used only in development builds.
// On Android the phone reaches it via adb reverse tcp:8787, which
// `npm run android:dev` (scripts/android.js) sets up automatically.
const DEV_API_BASE_URL =
  Platform.OS === 'android' ? 'http://127.0.0.1:8787' : 'http://localhost:8787';

export const API_BASE_URL = __DEV__ ? DEV_API_BASE_URL : PRODUCTION_API_BASE_URL;
