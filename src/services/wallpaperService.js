import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import {
  editsToNativeJson,
  hasEdits,
  normalizeEdits,
} from '../utils/customization';
import { normalizeScrollMode } from './scrollMode';

export const WALLPAPER_TARGETS = { HOME: 'home', LOCK: 'lock', BOTH: 'both' };

const clamp = (v, min, max) =>
  Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));

export function normalizeCrop(crop = {}) {
  return {
    scale: clamp(crop.scale ?? 1, 1, 4),
    offsetX: clamp(crop.offsetX ?? 0, -0.5, 0.5),
    offsetY: clamp(crop.offsetY ?? 0, -0.5, 0.5),
  };
}

// Factory so the wrapper logic is unit-testable without a device; the
// exported functions below are the default instance bound to the real
// native module.
export function createWallpaperService({
  nativeModule,
  platformOS = 'android',
  platformVersion = 0,
  requestStoragePermission,
} = {}) {
  const requireNative = method => {
    if (platformOS !== 'android') {
      throw new Error('Wallpaper features are only supported on Android.');
    }
    if (!nativeModule || typeof nativeModule[method] !== 'function') {
      throw new Error(
        'Native WallSyncWallpaper module is not linked. Rebuild the Android app.',
      );
    }
    return nativeModule;
  };

  async function applyWallpaperFromUri(
    uri,
    target = WALLPAPER_TARGETS.BOTH,
    crop,
    edits,
    scrollMode = 'scroll',
  ) {
    const native = requireNative('applyWallpaper');
    if (!uri || typeof uri !== 'string') {
      throw new Error('Wallpaper URI cannot be empty.');
    }
    const c = normalizeCrop(crop);
    return native.applyWallpaper(
      uri,
      target,
      c.scale,
      c.offsetX,
      c.offsetY,
      editsToNativeJson(edits),
      normalizeScrollMode(scrollMode),
    );
  }

  // Phase 6: save to Pictures/WallSync via MediaStore. Android 10+ needs
  // zero runtime permissions; on Android 9 and below (minSdk is 24) writing
  // to public Pictures still needs WRITE_EXTERNAL_STORAGE, requested here
  // only on those versions. With edits, the native side renders the framed,
  // edited copy; without edits the original bytes are saved untouched.
  async function saveWallpaperToGallery(
    uri,
    { title = '', provider = '', crop, edits } = {},
  ) {
    if (!uri || typeof uri !== 'string') {
      throw new Error('Wallpaper URI cannot be empty.');
    }
    if (platformOS === 'android' && Number(platformVersion) < 29) {
      const granted = requestStoragePermission
        ? await requestStoragePermission()
        : true;
      if (!granted) {
        const error = new Error(
          'Storage permission is needed to save to the gallery on this Android version.',
        );
        error.code = 'PERMISSION_DENIED';
        throw error;
      }
    }
    const normalizedEdits = normalizeEdits(edits);
    if (hasEdits(normalizedEdits)) {
      const native = requireNative('saveEditedToGallery');
      const c = normalizeCrop(crop);
      return native.saveEditedToGallery(
        uri,
        String(title || ''),
        String(provider || ''),
        c.scale,
        c.offsetX,
        c.offsetY,
        editsToNativeJson(normalizedEdits),
      );
    }
    const native = requireNative('saveToGallery');
    return native.saveToGallery(
      uri,
      String(title || ''),
      String(provider || ''),
    );
  }

  return { applyWallpaperFromUri, saveWallpaperToGallery };
}

const defaultService = createWallpaperService({
  nativeModule: NativeModules.WallSyncWallpaper,
  platformOS: Platform.OS,
  platformVersion: Platform.Version,
  requestStoragePermission: async () => {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
      {
        title: 'Save to gallery',
        message:
          'WallSync needs storage permission to save wallpapers to Pictures/WallSync on this Android version.',
        buttonPositive: 'Allow',
        buttonNegative: 'Cancel',
      },
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  },
});

export const applyWallpaperFromUri = defaultService.applyWallpaperFromUri;

// System crop-and-set preview (manufacturer lock/home differs).
// Resolves false when the intent is unavailable so callers can
// fall back to the in-app lock preview.
export async function previewInSystem(uri) {
  const native = NativeModules.WallSyncWallpaper;
  if (!native?.previewInSystem || !uri) {
    return false;
  }
  return native.previewInSystem(uri);
}
export const saveWallpaperToGallery = defaultService.saveWallpaperToGallery;

// System edit hand-off: saves to MediaStore and opens the ACTION_EDIT
// chooser so the user picks their editor app. Resolves false when no
// editor is available.
export async function editInSystem(uri, title, provider) {
  const native = NativeModules.WallSyncWallpaper;
  if (!native?.editInSystem || !uri) return false;
  return native.editInSystem(uri, String(title || ''), String(provider || ''));
}

// On return from the editor: edited image URI, or null if nothing saved.
export async function getEditedResult() {
  const native = NativeModules.WallSyncWallpaper;
  if (!native?.getEditedResult) return null;
  return native.getEditedResult();
}
