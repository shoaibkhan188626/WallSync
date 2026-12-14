// Wallpaper info sheet content (pure logic): everything actually
// known about a wallpaper plus the user's own history with it.
// Licence/attribution data is reused from buildAttribution — this is
// not a second attribution system, the sheet cross-links to the
// existing Credit view. Missing fields are omitted, never invented
// (same honesty rule as attribution.js).
import { buildAttribution, providerLabel } from './attribution';
import { knownDimensions } from './hdBadge';
import { normalizeHistory } from './history';
import { normalizeVaultManifest } from './vault';

function cleanString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function cleanStringList(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return [...new Set(value.map(cleanString).filter(Boolean))];
}

// Only a real extracted colour is shown as a swatch; anything that is
// not a plain hex colour (null from the backend when extraction did
// not run, placeholders, junk) yields no swatch row at all.
export function validDominantColor(value) {
  const color = cleanString(value);
  return color && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color)
    ? color.toUpperCase()
    : null;
}

function wallpaperUrls(wallpaper) {
  return new Set(
    [wallpaper?.source?.originalUrl, wallpaper?.source?.previewUrl].filter(
      url => typeof url === 'string' && url,
    ),
  );
}

/**
 * History entries for this wallpaper, newest first (normalizeHistory
 * already orders/caps). Matches by wallpaper id and/or URL: manual
 * applies record both, but native rotation entries know only the
 * applied URL, so URL matching is what surfaces those. The vault
 * file:// copy of an applied favourite is covered by the vault
 * manifest's sourceUrl check in buildWallpaperInfo, not here.
 */
export function historyEntriesForWallpaper(wallpaper, historyEntries) {
  const urls = wallpaperUrls(wallpaper);
  return normalizeHistory(historyEntries).filter(entry => {
    if (wallpaper?.id && entry.wallpaperId === wallpaper.id) {
      return true;
    }
    if (wallpaper?.id && entry.wallpaper?.id === wallpaper.id) {
      return true;
    }
    return urls.has(entry.url) || urls.has(entry.previewUrl);
  });
}

const TARGET_LABELS = { home: 'Home Screen', lock: 'Lock Screen', both: 'Home & Lock' };

export function formatAppliedAt(appliedAt) {
  const time = Number(appliedAt);
  if (!Number.isFinite(time) || time <= 0) {
    return null;
  }
  return new Date(time).toLocaleString();
}

/**
 * @param wallpaper full wallpaper object from route params / saved snapshot
 * @param context { favoriteIds, collections, vaultManifest, historyEntries }
 * @returns { rows, dominantColor, attribution, history }
 *   rows: [{label, value}] about-rows in display order
 *   history: { isFavorite, collectionNames, vault, applies,
 *              importedNote, hasAnyHistory, emptyMessage }
 *   applies: [{ appliedAt, when, target, targetLabel, origin }]
 */
export function buildWallpaperInfo(wallpaper, context = {}) {
  const source = wallpaper?.source || {};
  const license = wallpaper?.license || {};
  const metadata = wallpaper?.metadata || {};
  const attribution = buildAttribution(wallpaper);
  const isImported = source.provider === 'imported';

  const rows = [];
  const addRow = (label, value) => {
    if (value) {
      rows.push({ label, value });
    }
  };

  addRow('Title', cleanString(metadata.title));
  addRow(
    'Provider',
    isImported
      ? 'Imported by you'
      : providerLabel(source.provider) || cleanString(source.provider),
  );
  addRow('Creator', cleanString(source.photographer));
  addRow('Licence', cleanString(license.type));

  const dimensions = knownDimensions(metadata);
  addRow(
    'Dimensions',
    dimensions ? `${dimensions.width} × ${dimensions.height}` : null,
  );

  // 'all' is the imported-item placeholder category, not a real one.
  const categories = cleanStringList(metadata.categories).filter(
    category => category !== 'all',
  );
  addRow('Categories', categories.length ? categories.join(', ') : null);

  const tags = cleanStringList(metadata.tags);
  addRow('Tags', tags.length ? tags.join(', ') : null);

  const dominantColor = validDominantColor(metadata.dominantColor);
  addRow('Dominant colour', dominantColor);

  // Imported ids are `imported_<epoch ms>` with externalId the same
  // timestamp (buildImportedWallpaper) — that is a real import time,
  // shown as such instead of as a meaningless external id.
  let importedNote = null;
  if (isImported) {
    importedNote =
      'Imported into WallSync — original source and licence unknown.';
    const importedAt = formatAppliedAt(Number(source.externalId));
    if (importedAt) {
      addRow('Imported', importedAt);
    }
  } else {
    addRow('External ID', cleanString(source.externalId));
  }

  // --- Your history with this wallpaper (local state only) ---
  const favoriteIds = Array.isArray(context.favoriteIds)
    ? context.favoriteIds
    : [];
  const isFavorite = Boolean(wallpaper?.id && favoriteIds.includes(wallpaper.id));

  const collectionNames = (Array.isArray(context.collections)
    ? context.collections
    : []
  )
    .filter(
      collection =>
        wallpaper?.id &&
        Array.isArray(collection?.wallpaperIds) &&
        collection.wallpaperIds.includes(wallpaper.id),
    )
    .map(collection => cleanString(collection.name))
    .filter(Boolean);

  const manifest = normalizeVaultManifest(context.vaultManifest);
  const urls = wallpaperUrls(wallpaper);
  const vaultEntry =
    (wallpaper?.id && manifest[wallpaper.id]) ||
    Object.values(manifest).find(
      entry => entry.sourceUrl && urls.has(entry.sourceUrl),
    ) ||
    null;
  const vault = vaultEntry
    ? {
        bytes: vaultEntry.bytes > 0 ? vaultEntry.bytes : null,
        downloadedAt: vaultEntry.downloadedAt,
      }
    : null;

  const applies = historyEntriesForWallpaper(
    wallpaper,
    context.historyEntries,
  ).map(entry => ({
    appliedAt: entry.appliedAt,
    when: formatAppliedAt(entry.appliedAt),
    target: entry.target,
    targetLabel: TARGET_LABELS[entry.target] || TARGET_LABELS.both,
    origin: entry.origin,
  }));

  const hasAnyHistory = Boolean(
    isFavorite || collectionNames.length || vault || applies.length || isImported,
  );

  return {
    rows,
    dominantColor,
    attribution,
    history: {
      isFavorite,
      collectionNames,
      vault,
      applies,
      importedNote,
      hasAnyHistory,
      // Shown whenever there is no recorded apply, even if the
      // wallpaper is favourited/vaulted — those get their own rows.
      emptyMessage:
        applies.length === 0
          ? "You haven't applied this wallpaper yet"
          : null,
    },
  };
}
