import { hashWallpaperId } from './masonry';

/**
 * Wallpaper of the Day: deterministic daily pick from the loaded
 * feed. Same calendar day + same feed -> same wallpaper for
 * everyone, no backend call, changes at local midnight.
 */
export function wallpaperOfTheDay(items, date = new Date()) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) {
    return null;
  }
  const dayKey = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return list[hashWallpaperId(`wotd:${dayKey}`) % list.length];
}
