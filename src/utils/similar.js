import { MAX_QUERY_LENGTH, normalizeCategory } from './apiContract';

// Tags that say nothing about subject matter; a search built from
// these returns the whole catalog, not similar wallpapers.
const GENERIC_TAGS = new Set([
  'wallpaper',
  'wallpapers',
  'background',
  'backgrounds',
  'photo',
  'photos',
  'photography',
  'image',
  'images',
  'picture',
  'pictures',
  'hd',
  'uhd',
  '4k',
  '8k',
  'ultra',
  'high',
  'resolution',
  'quality',
  'free',
  'download',
  'mobile',
  'phone',
  'iphone',
  'android',
  'desktop',
  'screen',
  'lockscreen',
  'homescreen',
  'aesthetic',
  'beautiful',
  'amazing',
  'best',
  'new',
  'art',
  'digital',
  // Only broad shelf names are generic. Subject categories
  // (mountains, ocean, forest...) are real search terms.
  'all',
  'nature',
  'travel',
  'cinematic',
  'abstract',
  'minimal',
  'amoled',
  'gradient',
  'neon',
  'retro',
  'technology',
  'superhero',
]);

const MIN_TAG_LENGTH = 3;
const MAX_TAGS_IN_QUERY = 3;
export const SIMILAR_LIMIT = 12;

function meaningfulTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    if (
      tag.length < MIN_TAG_LENGTH ||
      GENERIC_TAGS.has(tag) ||
      /^\d+$/.test(tag) ||
      seen.has(tag)
    ) {
      continue;
    }
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

/**
 * Build the /v1/search request for "similar" wallpapers, app-side
 * only. Meaningful tags first (original order, capped to the query
 * contract); otherwise the first real category as a text query.
 * Returns null when there is nothing to search by — caller shows
 * no rail rather than a generic feed.
 */
export function buildSimilarQuery(wallpaper) {
  const metadata = wallpaper?.metadata || {};
  const tags = meaningfulTags(metadata.tags).slice(0, MAX_TAGS_IN_QUERY);
  if (tags.length > 0) {
    let query = '';
    for (const tag of tags) {
      const next = query ? `${query} ${tag}` : tag;
      if (next.length > MAX_QUERY_LENGTH) break;
      query = next;
    }
    if (!query) {
      query = tags[0].slice(0, MAX_QUERY_LENGTH);
    }
    return { query, category: 'all' };
  }

  const categories = Array.isArray(metadata.categories)
    ? metadata.categories
    : [];
  for (const raw of categories) {
    const category = normalizeCategory(raw);
    if (category !== 'all') {
      return { query: category, category: 'all' };
    }
  }
  return null;
}

/**
 * Fallback chain for the similar rail, most specific first: the
 * full tag query, then the first tag alone, then the wallpaper's
 * own category feed. The rail tries each until one returns items,
 * so it is never empty just because three tags together matched
 * nothing.
 */

export function buildSimilarQueries(wallpaper) {
  const queries = [];
  const seen = new Set();
  const add = request => {
    if (!request) return;
    const key = `${request.query}|${request.category}`;
    if (seen.has(key)) return;
    seen.add(key);
    queries.push(request);
  };

  add(buildSimilarQueries(wallpaper));

  const metadata = wallpaper?.metadata || {};
  const tags = meaningfulTags(metadata.tags);
  if (tags.length > 1) {
    add({ query: tags[0].slice(0, MAX_QUERY_LENGTH), category: 'all' });
  }

  const categories = Array.isArray(metadata.categories)
    ? metadata.categories
    : [];
  for (const raw of categories) {
    const category = normalizeCategory(raw);
    if (category !== 'all') {
      add({ query: '', category });
      break;
    }
  }
  return queries;
}

function imageKey(item) {
  const url = item?.source?.previewUrl || item?.source?.originalUrl;
  return typeof url === 'string' && url.trim() ? url.trim() : null;
}

/**
 * Exclude the current wallpaper and dedupe by id and by image URL
 * (providers overlap, so the same photo arrives under different ids).
 * Items without an id or an image cannot render in the rail.
 */
export function filterSimilarItems(
  items,
  currentWallpaper,
  limit = SIMILAR_LIMIT,
) {
  if (!Array.isArray(items)) return [];
  const currentId = currentWallpaper?.id;
  const currentImage = imageKey(currentWallpaper);
  const seenIds = new Set();
  const seenImages = new Set(currentImage ? [currentImage] : []);
  const result = [];
  for (const item of items) {
    if (result.length >= limit) break;
    if (!item?.id || item.id === currentId || seenIds.has(item.id)) continue;
    const image = imageKey(item);
    if (!image || seenImages.has(image)) continue;
    seenIds.add(item.id);
    seenImages.add(image);
    result.push(item);
  }
  return result;
}
