import { NativeModules, Platform } from 'react-native';

const { WallSyncWallpaper } = NativeModules;

export const WALLPAPER_TARGETS = {
  HOME: 'home',
  LOCK: 'lock',
  BOTH: 'both',
};

export async function applyWallpaperFromUri(
  uri,
  target = WALLPAPER_TARGETS.BOTH,
) {
  if (Platform.OS !== 'android') {
    throw new Error('Wallpaper application is only supported on Android.');
  }

  if (
    !WallSyncWallpaper ||
    typeof WallSyncWallpaper.applyWallpaper !== 'function'
  ) {
    throw new Error(
      'Native WallSyncWallpaper module is not linked. Rebuild the Android app.',
    );
  }

  return WallSyncWallpaper.applyWallpaper(uri, target);
}
