import { NativeModules, Platform, Share } from 'react-native';
import { buildShareText, validateImport } from '../utils/share';

// Phase C share-out / share-in bridge.
//
// Share-out prefers a real image share (native downloads/resolves the
// image into cache, shares via FileProvider with the attribution text
// attached). If the native path is unavailable or fails, it falls back
// to RN Share with the same attribution text + source link — attribution
// is never dropped, including for CC BY items.
export function createShareService({
  nativeModule,
  platformOS = 'android',
  shareFallback,
} = {}) {
  const nativeReady = method =>
    platformOS === 'android' &&
    nativeModule &&
    typeof nativeModule[method] === 'function';

  async function shareWallpaper(wallpaper) {
    const text = buildShareText(wallpaper);
    const title = wallpaper?.metadata?.title || 'Wallpaper';
    const imageUri =
      wallpaper?.source?.originalUrl || wallpaper?.source?.previewUrl || '';
    if (imageUri && nativeReady('shareWallpaper')) {
      try {
        await nativeModule.shareWallpaper(imageUri, text, title);
        return { shared: true, via: 'image' };
      } catch {
        // Fall through to text+link share below.
      }
    }
    const fallback =
      shareFallback || (payload => Share.share(payload));
    await fallback({ title, message: text });
    return { shared: true, via: 'text' };
  }

  // Returns the pending shared-in image (copied to app-private imports
  // by native), { error } for an invalid share, or null when there is
  // nothing pending. Safe to call on every app activation.
  async function getPendingImport() {
    if (!nativeReady('getPendingImport')) return null;
    try {
      const result = await nativeModule.getPendingImport();
      if (!result) return null;
      if (result.error) return { error: String(result.error) };
      const validation = validateImport({
        mimeType: result.mimeType,
        bytes: result.bytes,
      });
      if (!validation.valid) return { error: validation.error };
      return result;
    } catch {
      return null;
    }
  }

  async function discardImport(path) {
    if (!path || !nativeReady('discardImport')) return;
    try {
      await nativeModule.discardImport(path);
    } catch {
      // Best effort: an orphaned import file is pruned on clear/import.
    }
  }

  // Quick Settings tile (unconfigured) asks the app to open Settings.
  async function getPendingOpenTarget() {
    if (!nativeReady('getPendingOpenTarget')) return null;
    try {
      return (await nativeModule.getPendingOpenTarget()) || null;
    } catch {
      return null;
    }
  }

  return { shareWallpaper, getPendingImport, discardImport, getPendingOpenTarget };
}

const defaultService = createShareService({
  nativeModule: NativeModules.WallSyncWallpaper,
  platformOS: Platform.OS,
});

export const shareWallpaper = defaultService.shareWallpaper;
export const getPendingImport = defaultService.getPendingImport;
export const discardImport = defaultService.discardImport;
export const getPendingOpenTarget = defaultService.getPendingOpenTarget;
