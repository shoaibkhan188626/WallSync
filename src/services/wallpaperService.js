import { NativeModules, Platform } from 'react-native';
const { WallSyncWallpaper } = NativeModules;
export const WALLPAPER_TARGETS = { HOME: 'home', LOCK: 'lock', BOTH: 'both' };
const clamp=(v,min,max)=>Math.max(min,Math.min(max,Number.isFinite(v)?v:min));
export function normalizeCrop(crop={}) {
  return { scale: clamp(crop.scale ?? 1,1,4), offsetX: clamp(crop.offsetX ?? 0,-0.5,0.5), offsetY: clamp(crop.offsetY ?? 0,-0.5,0.5) };
}
export async function applyWallpaperFromUri(uri,target=WALLPAPER_TARGETS.BOTH,crop) {
  if (Platform.OS!=='android') throw new Error('Wallpaper application is only supported on Android.');
  if (!WallSyncWallpaper || typeof WallSyncWallpaper.applyWallpaper!=='function') throw new Error('Native WallSyncWallpaper module is not linked. Rebuild the Android app.');
  const c=normalizeCrop(crop);
  return WallSyncWallpaper.applyWallpaper(uri,target,c.scale,c.offsetX,c.offsetY);
}
