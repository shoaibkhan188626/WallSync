// Client-side relevance guard for search results. Some providers
// fuzzy-match a nonsense query to unrelated catalogue items instead
// of returning empty (on-device: a gibberish query returned a
// concert wall, a TV and an El Greco). An item counts as relevant
// only when at least one significant query token appears in its
// title/tags/categories/photographer. When nothing matches, the
// honest result is the empty state, not unrelated fallbacks.
//
// Tokenisation is Unicode-aware: Hindi/Marathi (Devanagari) and
// Urdu (Arabic script) queries must produce tokens exactly like
// Latin ones. The old [^a-z0-9] split silently dropped every
// non-Latin token, so those searches (and short gibberish like
// "zz qq", whose tokens were all under the length floor) fell
// through to "no tokens -> keep everything" and showed the fuzzy
// fallbacks unfiltered.
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'with',
  'wallpaper', 'wallpapers', 'photo', 'photos', 'photography',
  'image', 'images', 'picture', 'pictures', 'hd', '4k',
  'subject', 'subjects', 'thing', 'things', 'stuff', 'misc',
  'various', 'unknown', 'nonexistent', 'random',
]);

// Letters, combining marks (Devanagari vowel signs / virama, Urdu
// diacritics) and numbers form a token; ZWJ/ZWNJ stay inside a
// token so conjuncts and Urdu joined forms are not split apart.
const TOKEN_PATTERN = /[\p{L}\p{M}\p{N}\u200c\u200d]+/gu;
const HAS_LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

export function tokenizeText(text) {
  const normalized = String(text || '')
    .normalize('NFC')
    .toLowerCase();
  const tokens = normalized.match(TOKEN_PATTERN) || [];
  return tokens
    .map(token => token.replace(/^[\u200c\u200d]+|[\u200c\u200d]+$/g, ''))
    .filter(token => token && HAS_LETTER_OR_NUMBER.test(token));
}

/**
 * Significant query tokens: stopwords removed, and a two-character
 * floor instead of three so short-but-real tokens survive — Latin
 * gibberish pairs ("zz qq") must still be judged (and emptied),
 * and two-letter Urdu/Hindi words are real search terms. A query
 * with no significant token at all ("wallpaper hd", "!!!", "x")
 * yields [], which callers treat as a terminal empty result, not
 * as "keep the provider fallbacks".
 */
export function queryTokens(query) {
  return tokenizeText(query).filter(
    token => [...token].length >= 2 && !STOPWORDS.has(token),
  );
}

function itemHaystackWords(item) {
  return new Set(
    tokenizeText(
      [
        item?.metadata?.title,
        item?.source?.photographer,
        item?.source?.provider,
        ...(item?.metadata?.tags || []),
        ...(item?.metadata?.categories || []),
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
}

export function filterRelevantSearchResults(items, query) {
  if (!Array.isArray(items)) {
    return items;
  }
  // No query text (category/filter-only search): nothing to judge.
  if (!String(query || '').trim()) {
    return items;
  }
  const tokens = queryTokens(query);
  if (!tokens.length) {
    // A typed query with no significant token can never match
    // honestly; the empty state is the answer, on every page.
    return [];
  }
  return items.filter(item => {
    const judged = [
      item?.metadata?.title,
      item?.source?.photographer,
      ...(item?.metadata?.tags || []),
      ...(item?.metadata?.categories || []),
    ].filter(Boolean);
    if (!judged.length) return true;
    // Word-level match (plural-tolerant for ASCII tokens only):
    // substring matching let "subject" match the ARTIC tag
    // "Christian subjects".
    const words = itemHaystackWords(item);
    return tokens.some(
      token =>
        words.has(token) ||
        (/^[a-z0-9]+$/.test(token) &&
          (words.has(`${token}s`) || words.has(`${token}es`))),
    );
  });
}
