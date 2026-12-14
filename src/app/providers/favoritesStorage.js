const isId = v => typeof v === 'string' && v.length > 0;
export function sanitizeFavoriteIds(v) {
  return Array.isArray(v) ? [...new Set(v.filter(isId))] : [];
}
export function sanitizeCollections(v) {
  if (!Array.isArray(v)) return [];
  return v.filter(c => c && isId(c.id) && typeof c.name === 'string' && c.name.trim())
    .map(c => ({ ...c, name: c.name.trim(), wallpaperIds: sanitizeFavoriteIds(c.wallpaperIds) }));
}
export function sanitizeSavedWallpapers(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([k,val]) => isId(k) && val && typeof val==='object' && val.id===k));
}
export function parseStored(raw, sanitize, fallback) {
  if (!raw) return fallback;
  try { return sanitize(JSON.parse(raw)); } catch { return fallback; }
}
