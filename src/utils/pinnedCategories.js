export const PINNED_CATEGORIES_STORAGE_KEY = '@wallsync/pinned_categories_v1';

/**
 * Parse the stored pinned category ids. Anything unexpected
 * (missing, corrupt JSON, non-array, non-string entries) becomes
 * an empty list, so a bad write can never break Discover.
 * 'all' is never pinned; duplicates are dropped, order kept.
 */
export function parsePinnedCategories(raw) {
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of parsed) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim().toLowerCase();
    if (!id || id === 'all' || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function serializePinnedCategories(pinned) {
  return JSON.stringify(parsePinnedCategories(JSON.stringify(pinned)));
}

/**
 * Pin or unpin one category. New pins go to the front so the
 * most recently pinned shelf is first in the pill list.
 * Returns a new array; the input is never mutated.
 */
export function togglePinnedCategory(pinned, categoryId) {
  const current = Array.isArray(pinned) ? pinned : [];
  const id =
    typeof categoryId === 'string' ? categoryId.trim().toLowerCase() : '';
  if (!id || id === 'all') return [...current];
  if (current.includes(id)) {
    return current.filter(entry => entry !== id);
  }
  return [id, ...current];
}

/**
 * Order the category list for display: 'all' first, then pinned
 * categories in pin order, then the rest in their usual order.
 * Unknown pinned ids are ignored.
 */
export function orderCategories(categories, pinned) {
  const list = Array.isArray(categories) ? categories : [];
  const byId = new Map(list.map(category => [category.id, category]));
  const ordered = [];
  const used = new Set();

  const push = id => {
    const category = byId.get(id);
    if (!category || used.has(id)) return;
    used.add(id);
    ordered.push(category);
  };

  push('all');
  for (const id of Array.isArray(pinned) ? pinned : []) {
    push(id);
  }
  for (const category of list) {
    push(category.id);
  }
  return ordered;
}
