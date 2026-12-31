import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';

/**
 * Homescreen scroll mode: 'scroll' renders a wider-than-screen
 * wallpaper so the launcher pans across it between homescreen
 * pages; 'fixed' renders exactly screen-size with a full-frame
 * crop hint so it stays put. Persisted in AsyncStorage for JS
 * and mirrored to native SharedPreferences so auto-rotation
 * (WorkManager, no JS) honours the same choice.
 */
export const SCROLL_MODES = { SCROLL: 'scroll', FIXED: 'fixed' };
const STORAGE_KEY = '@wallsync/wallpaper-scroll-mode';

export function normalizeScrollMode(value) {
  return value === SCROLL_MODES.FIXED
    ? SCROLL_MODES.FIXED
    : SCROLL_MODES.SCROLL;
}

export async function getWallpaperScrollMode() {
  try {
    return normalizeScrollMode(await AsyncStorage.getItem(STORAGE_KEY));
  } catch {
    return SCROLL_MODES.SCROLL;
  }
}

export async function setWallpaperScrollMode(mode) {
  const normalized = normalizeScrollMode(mode);
  try {
    await AsyncStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // Preference persistence is best-effort; apply still uses it.
  }
  try {
    NativeModules.WallSyncWallpaper?.setWallpaperScrollMode?.(normalized);
  } catch {
    // Older native build without the method: JS-side apply
    // still passes the mode explicitly.
  }
  return normalized;
}
