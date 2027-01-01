import { WALLPAPER_CATEGORIES, WALLPAPER_PROVIDERS } from '../src/utils/constants';
import { normalizeCategory, normalizeProvider } from '../src/utils/apiContract';
import { providerLabel } from '../src/utils/attribution';

describe('gaming + anime categories', () => {
  test('category list includes gaming, anime and abstract with labels', () => {
    const byId = Object.fromEntries(WALLPAPER_CATEGORIES.map(c => [c.id, c.label]));
    expect(byId.gaming).toBe('Gaming');
    expect(byId.anime).toBe('Anime');
    expect(byId.abstract).toBe('Abstract');
    // all + 10 backend categories, no duplicates.
    expect(WALLPAPER_CATEGORIES).toHaveLength(31);
    expect(new Set(WALLPAPER_CATEGORIES.map(c => c.id)).size).toBe(31);
  });

  test('normalizeCategory accepts the new ids, junk still collapses to all', () => {
    expect(normalizeCategory('gaming')).toBe('gaming');
    expect(normalizeCategory('ANIME')).toBe('anime');
    expect(normalizeCategory('abstract')).toBe('abstract');
    expect(normalizeCategory('bogus')).toBe('all');
  });

  test('wallsync-ai provider is selectable and labelled', () => {
    expect(WALLPAPER_PROVIDERS.map(p => p.id)).toContain('wallsync-ai');
    expect(normalizeProvider('wallsync-ai')).toBe('wallsync-ai');
    expect(providerLabel('wallsync-ai')).toBe('WallSync AI');
  });
});
