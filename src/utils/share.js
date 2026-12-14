// Share-out text + share-in import validation (Phase C). Pure logic.
import { providerLabel } from './attribution';

function httpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

// Attribution is always included when the payload carries it — for
// CC BY / CC BY-SA items credit is a licence condition, not a courtesy.
// Imported images have no provider metadata and are labelled as such;
// nothing is invented.
export function buildShareText(wallpaper) {
  const source = wallpaper?.source || {};
  const license = wallpaper?.license || {};
  const title = wallpaper?.metadata?.title || 'Wallpaper';
  const lines = [title];

  if (source.provider === 'imported') {
    lines.push('Imported into WallSync — original source unknown.');
    return lines.join('\n');
  }

  const credit = [];
  if (source.photographer) credit.push(`by ${source.photographer}`);
  const provider = providerLabel(source.provider);
  if (provider) credit.push(`via ${provider}`);
  if (credit.length > 0) lines.push(credit.join(' '));

  if (license.type) lines.push(`Licence: ${license.type}`);
  const link = httpUrl(source.attributionUrl) || httpUrl(license.url);
  if (link) lines.push(link);
  lines.push('Shared from WallSync');
  return lines.join('\n');
}

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024; // mirrors native cap

export function validateImport({ mimeType, bytes } = {}) {
  const mime = String(mimeType || '').toLowerCase();
  if (!mime.startsWith('image/')) {
    return { valid: false, error: 'That file is not an image.' };
  }
  const size = Number(bytes);
  if (Number.isFinite(size) && size > MAX_IMPORT_BYTES) {
    return { valid: false, error: 'That image is too large to import (50 MB max).' };
  }
  if (Number.isFinite(size) && size <= 0) {
    return { valid: false, error: 'That image appears to be empty.' };
  }
  return { valid: true, error: null };
}

// Wallpaper snapshot for an imported image, shaped like provider items
// so favourites/collections/details/history work unchanged. Licence is
// honestly unknown — never presented as cleared for redistribution.
export function buildImportedWallpaper(imported, now = Date.now()) {
  const fileUri = imported?.fileUri;
  if (!fileUri) return null;
  return {
    id: `imported_${now}`,
    source: {
      provider: 'imported',
      externalId: String(now),
      previewUrl: fileUri,
      originalUrl: fileUri,
      photographer: 'Imported by you',
      attributionUrl: null,
      downloadUrl: fileUri,
    },
    license: {
      type: 'Imported — licence unknown',
      url: null,
      commercialUse: false,
      redistributionAllowed: false,
      attributionRequired: false,
    },
    metadata: {
      title: 'Imported wallpaper',
      categories: ['all'],
      width: Number(imported.width) > 0 ? Number(imported.width) : null,
      height: Number(imported.height) > 0 ? Number(imported.height) : null,
      dominantColor: null,
      tags: [],
    },
  };
}
