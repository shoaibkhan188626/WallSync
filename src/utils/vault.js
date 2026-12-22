// Offline favourites vault (Phase C). Pure manifest logic — native file
// work lives in WallSyncWallpaperModule, persistence in vaultService.
//
// Manifest shape: { [wallpaperId]: { id, path, fileUri, bytes,
// downloadedAt, sourceUrl } }. `path` is the app-private absolute path,
// `fileUri` its file:// form used in automation snapshot URLs.

export function normalizeVaultManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!id || !entry || typeof entry !== 'object') continue;
    if (typeof entry.path !== 'string' || !entry.path) continue;
    if (typeof entry.fileUri !== 'string' || !entry.fileUri.startsWith('file://')) continue;
    out[id] = {
      id,
      path: entry.path,
      fileUri: entry.fileUri,
      bytes: Number(entry.bytes) > 0 ? Number(entry.bytes) : 0,
      downloadedAt:
        typeof entry.downloadedAt === 'string' ? entry.downloadedAt : null,
      sourceUrl: typeof entry.sourceUrl === 'string' ? entry.sourceUrl : null,
      // Verified pixel dimensions of the stored file (native bounds
      // decode), so "original" is checkable, not assumed from bytes.
      width: Number(entry.width) > 0 ? Number(entry.width) : null,
      height: Number(entry.height) > 0 ? Number(entry.height) : null,
    };
  }
  return out;
}

/**
 * A native vault file/result is only a verified original when BOTH
 * dimensions decode to positive values and it has bytes. Native
 * bounds-decode reports 0 for an undecodable file; a single zero
 * axis is just as invalid as two — accepting it used to overwrite
 * a good manifest entry with width/height null and count the
 * corrupt replacement as downloaded. Missing fields (undefined)
 * are "unknown" for legacy listings; an explicit 0/negative/NaN
 * is invalid.
 */
export function hasInvalidVaultDimensions(file) {
  if (!file || typeof file !== 'object') return true;
  const invalid = value =>
    value !== undefined &&
    value !== null &&
    !(Number(value) > 0);
  return invalid(file.width) || invalid(file.height) || invalid(file.bytes);
}

export function isVerifiedVaultDownload(result) {
  return Boolean(
    result &&
      typeof result.path === 'string' &&
      result.path &&
      typeof result.fileUri === 'string' &&
      result.fileUri.startsWith('file://') &&
      Number(result.bytes) > 0 &&
      Number(result.width) > 0 &&
      Number(result.height) > 0,
  );
}

export function vaultStats(manifest, favoriteIds = []) {
  const entries = Object.values(normalizeVaultManifest(manifest));
  const favSet = new Set(favoriteIds || []);
  const offlineFavorites = entries.filter(e => favSet.has(e.id)).length;
  return {
    count: entries.length,
    totalBytes: entries.reduce((sum, e) => sum + e.bytes, 0),
    offlineFavorites,
    totalFavorites: favSet.size,
  };
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// Plan a vault sync against the current favourites.
// favoriteWallpapers: saved snapshots (objects with id + source URLs).
// nativeFiles: optional [{path, bytes}] listing from native; when given,
// manifest entries whose file vanished are treated as missing and
// re-downloaded instead of trusted.
export function planVaultSync({
  favoriteWallpapers = [],
  manifest = {},
  nativeFiles = null,
  sourceUrlFor,
} = {}) {
  const current = normalizeVaultManifest(manifest);
  const presentPaths =
    nativeFiles == null
      ? null
      : new Set(
          (Array.isArray(nativeFiles) ? nativeFiles : [])
            // A file that is present but undecodable (explicit
            // zero dimension/bytes) is not a usable vault copy:
            // plan it as missing so it is re-downloaded instead
            // of trusted as already-offline.
            .filter(f => f?.path && !hasInvalidVaultDimensions(f))
            .map(f => f.path),
        );

  const favorites = [];
  const seen = new Set();
  for (const item of favoriteWallpapers || []) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    favorites.push(item);
  }

  const toDownload = [];
  const alreadyOffline = [];
  const missingIds = [];
  for (const item of favorites) {
    const entry = current[item.id];
    const sourceUrl = sourceUrlFor ? sourceUrlFor(item) : null;
    const filePresent = entry && (presentPaths == null || presentPaths.has(entry.path));
    const sourceChanged =
      entry && sourceUrl && entry.sourceUrl && entry.sourceUrl !== sourceUrl;
    if (entry && !filePresent) missingIds.push(item.id);
    if (entry && filePresent && !sourceChanged) {
      alreadyOffline.push(item.id);
    } else {
      // Even with no usable source URL: the service reports it as a
      // failed download instead of silently skipping the favourite.
      toDownload.push(item);
    }
  }

  const toPrune = Object.values(current).filter(entry => !seen.has(entry.id));
  return { toDownload, alreadyOffline, toPrune, missingIds };
}

// Local file URI for a wallpaper when the vault has it, else null.
export function vaultFileUriFor(manifest, wallpaperId) {
  const entry = normalizeVaultManifest(manifest)[wallpaperId];
  return entry ? entry.fileUri : null;
}

// Vault downloads use the original rendition ONLY. The generic
// wallpaperImageUrl falls back to previewUrl, which would silently
// store a thumbnail as the offline "original". Imported favourites
// carry their file URI as originalUrl, so they still work; an item
// with no original is reported as a failed download instead.
export function vaultOriginalUrl(wallpaper) {
  const url = wallpaper?.source?.originalUrl;
  return typeof url === 'string' && /^(https?|file):\/\//i.test(url)
    ? url
    : null;
}
