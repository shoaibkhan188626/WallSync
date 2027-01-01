import { hashWallpaperId } from './masonry';

export const WOTD_STORAGE_KEY = '@wallsync/wallpaper_of_the_day_v1';

export function wotdDayKey(date = new Date()) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}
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
  return list[hashWallpaperId(`wotd:${wotdDayKey(date)}`) % list.length];
}

/**Stored pick for today, or null if none/stale/corrupt. */
export function parseStoredWotd(raw, date = new Date()) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (
      parsed &&
      parsed.dayKey === wotdDayKey(date) &&
      parsed.wallpaper &&
      parsed.wallpaper.id
    ) {
      return parsed.wallpaper;
    }
  } catch (e) {}
  return null;
}

export function serializeWotd(wallpaper, date = new Date()) {
  return JSON.stringify({ dayKey: wotdDayKey(date), wallpaper });
}
