/**
 * Pure helpers for the masonry staggered wallpaper grid.
 *
 * Card heights are decided before any image loads (from metadata
 * aspect ratio, or a deterministic id hash when dimensions are
 * unknown) so the layout never jumps while images stream in.
 * Items are distributed into balanced columns inside fixed-size
 * segments: the FlatList virtualizes per segment, and because
 * segment boundaries are index-based, appending a page never
 * reshuffles cards already on screen.
 */

// Card aspect ratio is width / height. Portrait wallpapers live
// around 0.45–0.75; the clamp keeps cards wallpaper-shaped (no
// extreme crops) while still giving visible height variation.
export const MASONRY_MIN_ASPECT = 0.5;
export const MASONRY_MAX_ASPECT = 0.92;
// Items per virtualized segment. 12 cards ≈ 3 phone screens of
// masonry per segment — small enough to virtualize meaningfully,
// large enough that column balancing looks natural.
export const MASONRY_SEGMENT_SIZE = 12;
export const MASONRY_COLUMNS = 2;
// Vertical gap between cards, expressed in column-width units for
// the balance math (12px gap on a ~170px column ≈ 0.07).
const GAP_UNITS = 0.07;
// Deterministic aspects for items without known dimensions
// (e.g. NASA): varied, stable per id, never extreme.
const UNKNOWN_ASPECTS = [0.55, 0.62, 0.7, 0.78, 0.86];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Small stable string hash. Same id -> same value on every
// render, refresh and app restart.
export function hashWallpaperId(id) {
  const text = String(id || '');
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 33 + text.charCodeAt(i)) % 4294967296;
  }
  return hash;
}

/**
 * Aspect ratio (width / height) for a wallpaper's grid card.
 * Known dimensions: real ratio, nudged by a stable per-id factor
 * (0.82–1.22) so a feed of near-identical portrait ratios still
 * staggers instead of collapsing back to a uniform grid; the
 * nudge is a bounded crop shift, never an extreme crop.
 * Unknown dimensions: deterministic pick from UNKNOWN_ASPECTS.
 */
export function masonryAspectRatio(wallpaper) {
  const width = Number(wallpaper?.metadata?.width) || 0;
  const height = Number(wallpaper?.metadata?.height) || 0;
  const hash = hashWallpaperId(wallpaper?.id);
  if (width > 0 && height > 0) {
    const factor = 0.82 + (hash % 41) / 100; // 0.82 .. 1.22
    return clamp(
      (width / height) * factor,
      MASONRY_MIN_ASPECT,
      MASONRY_MAX_ASPECT,
    );
  }
  return UNKNOWN_ASPECTS[hash % UNKNOWN_ASPECTS.length];
}

/**
 * Distribute one segment of items into balanced columns: each
 * item goes to the currently-shorter column (greedy), preserving
 * original order within each column. Entries carry the item's
 * index in the full items array so tap-to-Details listContext
 * stays correct regardless of column placement.
 */
export function distributeMasonryColumns(
  items,
  { startIndex = 0, columns = MASONRY_COLUMNS } = {},
) {
  const columnEntries = Array.from({ length: columns }, () => []);
  const columnHeights = Array.from({ length: columns }, () => 0);
  (items || []).forEach((item, offset) => {
    const aspectRatio = masonryAspectRatio(item);
    let target = 0;
    for (let c = 1; c < columns; c += 1) {
      if (
        columnHeights[c] < columnHeights[target] ||
        (columnHeights[c] === columnHeights[target] &&
          columnEntries[c].length < columnEntries[target].length)
      ) {
        target = c;
      }
    }
    columnEntries[target].push({
      item,
      index: startIndex + offset,
      aspectRatio,
    });
    columnHeights[target] += 1 / aspectRatio + GAP_UNITS;
  });
  return { columns: columnEntries, heights: columnHeights };
}

/**
 * Split the full item list into virtualized masonry segments.
 * Segment keys are index-based so appending pages keeps existing
 * segment identity (and on-screen layout) stable.
 */
export function buildMasonrySegments(
  items,
  { segmentSize = MASONRY_SEGMENT_SIZE, columns = MASONRY_COLUMNS } = {},
) {
  const list = Array.isArray(items) ? items : [];
  const segments = [];
  for (let start = 0; start < list.length; start += segmentSize) {
    const slice = list.slice(start, start + segmentSize);
    const { columns: columnEntries, heights } = distributeMasonryColumns(
      slice,
      { startIndex: start, columns },
    );
    segments.push({
      key: `masonry-${start}`,
      startIndex: start,
      columns: columnEntries,
      heights,
    });
  }
  return segments;
}
