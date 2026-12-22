// Client-side relevance guard for search results. Some providers
// fuzzy-match a nonsense query to unrelated catalogue items instead
// of returning empty (on-device: a gibberish query returned a
// concert wall, a TV and an El Greco). An item counts as relevant
// only when at least one significant query token appears in its
// title/tags/categories/photographer. When nothing matches, the
// honest result is the empty state, not unrelated fallbacks.
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'with',
  'wallpaper', 'wallpapers', 'photo', 'photos', 'photography',
  'image', 'images', 'picture', 'pictures', 'hd', '4k',
]);

export function queryTokens(query) {
  return String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(token => token.length >= 3 && !STOPWORDS.has(token));
}

function itemHaystack(item) {
  return [
    item?.metadata?.title,
    item?.source?.photographer,
    item?.source?.provider,
    ...(item?.metadata?.tags || []),
    ...(item?.metadata?.categories || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function filterRelevantSearchResults(items, query) {
  const tokens = queryTokens(query);
  if (!tokens.length || !Array.isArray(items)) {
    return items;
  }
  return items.filter(item => {
    const judged = [
      item?.metadata?.title,
      item?.source?.photographer,
      ...(item?.metadata?.tags || []),
      ...(item?.metadata?.categories || []),
    ].filter(Boolean);
    if (!judged.length) return true;
    const haystack = itemHaystack(item);
    return tokens.some(token => haystack.includes(token));
  });
}
