import {
  buildAutomationPayload,
  buildSnapshotItems,
  formatHourLabel,
  isDarkLuminance,
  isNightHour,
  luminanceFromHex,
  normalizeAutomation,
  pickNextRotation,
  preferDarkCandidates,
} from '../src/utils/automation';
import {
  formatPreviewClock,
  formatPreviewDate,
  msUntilNextMinute,
  nextPreviewMode,
} from '../src/utils/lockPreview';

function seededRng(seed = 42) {
  let state = seed % 4294967296;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('Phase D time-aware config', () => {
  test('defaults preserve existing behaviour: off, 22->06, no battery pause', () => {
    const cfg = normalizeAutomation({});
    expect(cfg.timeAware).toBe(false);
    expect(cfg.nightStartHour).toBe(22);
    expect(cfg.nightEndHour).toBe(6);
    expect(cfg.pauseOnBatterySaver).toBe(false);
  });

  test('hours normalize: valid kept, invalid fall back', () => {
    expect(normalizeAutomation({ nightStartHour: 23 }).nightStartHour).toBe(23);
    expect(normalizeAutomation({ nightStartHour: 24 }).nightStartHour).toBe(22);
    expect(normalizeAutomation({ nightEndHour: -1 }).nightEndHour).toBe(6);
    expect(normalizeAutomation({ nightEndHour: 6.5 }).nightEndHour).toBe(6);
    expect(normalizeAutomation({ nightEndHour: '7' }).nightEndHour).toBe(7);
    expect(formatHourLabel(6)).toBe('06:00');
    expect(formatHourLabel(22)).toBe('22:00');
  });

  test('payload carries time-aware fields and snapshot luminance', () => {
    const favs = [
      {
        id: 'dark1',
        source: { originalUrl: 'https://x/dark.jpg' },
        metadata: { dominantColor: '#0A0A0A' },
      },
      {
        id: 'bright1',
        source: { originalUrl: 'https://x/bright.jpg' },
        metadata: { dominantColor: '#F5F5F5' },
      },
      {
        id: 'unknown1',
        source: { originalUrl: 'https://x/unknown.jpg' },
        metadata: { dominantColor: null },
      },
    ];
    const payload = buildAutomationPayload(
      { timeAware: true, nightStartHour: 21, pauseOnBatterySaver: true },
      { favoriteWallpapers: favs },
    );
    expect(payload.timeAware).toBe(true);
    expect(payload.nightStartHour).toBe(21);
    expect(payload.nightEndHour).toBe(6);
    expect(payload.pauseOnBatterySaver).toBe(true);
    expect(payload.snapshotUrls).toEqual([
      'https://x/dark.jpg',
      'https://x/bright.jpg',
      'https://x/unknown.jpg',
    ]);
    expect(payload.snapshotItems[0].luminance).toBeLessThan(0.01);
    expect(payload.snapshotItems[1].luminance).toBeGreaterThan(0.9);
    // Unknown colour stays unknown — never fabricated.
    expect(payload.snapshotItems[2].luminance).toBeNull();
  });

  test('snapshot items dedupe and cap like urls did', () => {
    const favs = Array.from({ length: 60 }, (_, i) => ({
      id: `f${i}`,
      source: { originalUrl: `https://x/${i % 55}.jpg` },
      metadata: {},
    }));
    const items = buildSnapshotItems({}, { favoriteWallpapers: favs });
    expect(items.length).toBeLessThanOrEqual(50);
    expect(new Set(items.map(i => i.url)).size).toBe(items.length);
  });
});

describe('Phase D night window + luminance', () => {
  test('wrap-around window 22->06', () => {
    expect(isNightHour(22, 22, 6)).toBe(true);
    expect(isNightHour(23, 22, 6)).toBe(true);
    expect(isNightHour(0, 22, 6)).toBe(true);
    expect(isNightHour(5, 22, 6)).toBe(true);
    expect(isNightHour(6, 22, 6)).toBe(false);
    expect(isNightHour(12, 22, 6)).toBe(false);
    expect(isNightHour(21, 22, 6)).toBe(false);
  });

  test('same-day window and empty window', () => {
    expect(isNightHour(1, 0, 5)).toBe(true);
    expect(isNightHour(5, 0, 5)).toBe(false);
    expect(isNightHour(22, 22, 22)).toBe(false);
    expect(isNightHour(25, 22, 6)).toBe(false);
  });

  test('luminance from hex; invalid is null, never assumed', () => {
    expect(luminanceFromHex('#000000')).toBe(0);
    expect(luminanceFromHex('#FFFFFF')).toBeCloseTo(1, 5);
    expect(luminanceFromHex('#FFF')).toBeCloseTo(1, 5);
    expect(luminanceFromHex('#101018')).toBeLessThan(0.02);
    expect(luminanceFromHex(null)).toBeNull();
    expect(luminanceFromHex('not-a-color')).toBeNull();
    expect(luminanceFromHex('#12345')).toBeNull();
    expect(isDarkLuminance(0.15)).toBe(true);
    expect(isDarkLuminance(0.16)).toBe(false);
    expect(isDarkLuminance(null)).toBe(false);
  });

  test('preferDarkCandidates falls back to full set when nothing dark', () => {
    const pool = ['a', 'b', 'c'];
    expect(preferDarkCandidates(pool, { a: 0.01, b: 0.9, c: null })).toEqual(['a']);
    expect(preferDarkCandidates(pool, { a: 0.9, b: null })).toEqual(pool);
    expect(preferDarkCandidates(pool, null)).toEqual(pool);
    expect(preferDarkCandidates([], { a: 0 })).toEqual([]);
  });
});

describe('Phase D dark preference composes with modes', () => {
  const candidates = ['bright1', 'dark1', 'bright2', 'dark2'];
  const luminanceByUrl = { bright1: 0.9, dark1: 0.02, bright2: 0.8, dark2: 0.05 };

  test('random at night only picks dark, index is in full list', () => {
    const rng = seededRng(9);
    for (let i = 0; i < 30; i += 1) {
      const pick = pickNextRotation({
        mode: 'random', candidates, preferDark: true, luminanceByUrl, rng,
      });
      expect(['dark1', 'dark2']).toContain(pick.url);
      expect(candidates[pick.index]).toBe(pick.url);
    }
  });

  test('shuffle at night cycles dark subset without repeats, own bag scope', () => {
    const rng = seededRng(11);
    let bag = null;
    let lastUrl = null;
    const picks = [];
    for (let i = 0; i < 2; i += 1) {
      const pick = pickNextRotation({
        mode: 'shuffle', candidates, lastUrl, bag,
        signature: 'favourites|', preferDark: true, luminanceByUrl, rng,
      });
      bag = pick.bag;
      lastUrl = pick.url;
      picks.push(pick.url);
    }
    expect([...picks].sort()).toEqual(['dark1', 'dark2']);
    expect(bag.signature).toBe('favourites||dark');
  });

  test('sequential at night advances within dark subset', () => {
    const first = pickNextRotation({
      mode: 'sequential', candidates, lastIndex: -1, lastUrl: null,
      preferDark: true, luminanceByUrl,
    });
    expect(first.url).toBe('dark1');
    const second = pickNextRotation({
      mode: 'sequential', candidates,
      lastIndex: first.index, lastUrl: first.url,
      preferDark: true, luminanceByUrl,
    });
    expect(second.url).toBe('dark2');
    const third = pickNextRotation({
      mode: 'sequential', candidates,
      lastIndex: second.index, lastUrl: second.url,
      preferDark: true, luminanceByUrl,
    });
    expect(third.url).toBe('dark1');
  });

  test('no dark candidates: every mode still rotates from full set', () => {
    const brightOnly = { bright1: 0.9, dark1: null, bright2: 0.8, dark2: null };
    for (const mode of ['random', 'shuffle', 'sequential']) {
      const pick = pickNextRotation({
        mode, candidates, preferDark: true,
        luminanceByUrl: brightOnly, rng: seededRng(5),
        signature: 'favourites|',
      });
      expect(candidates).toContain(pick.url);
    }
  });

  test('daytime (preferDark false) behaviour unchanged', () => {
    const pick = pickNextRotation({
      mode: 'sequential', candidates, lastIndex: 0, lastUrl: 'bright1',
    });
    expect(pick.url).toBe('dark1');
    expect(pick.index).toBe(1);
  });
});

describe('Phase D lock preview helpers', () => {
  test('mode cycles off -> lock -> home -> off', () => {
    expect(nextPreviewMode('off')).toBe('lock');
    expect(nextPreviewMode('lock')).toBe('home');
    expect(nextPreviewMode('home')).toBe('off');
    expect(nextPreviewMode('bogus')).toBe('lock');
  });

  test('clock formatting is 12-hour without leading zero', () => {
    expect(formatPreviewClock(new Date(2026, 11, 15, 0, 5))).toBe('12:05');
    expect(formatPreviewClock(new Date(2026, 11, 15, 9, 41))).toBe('9:41');
    expect(formatPreviewClock(new Date(2026, 11, 15, 13, 7))).toBe('1:07');
    expect(formatPreviewClock(new Date(2026, 11, 15, 23, 59))).toBe('11:59');
    expect(formatPreviewClock('junk')).toBe('--:--');
  });

  test('date formatting and minute boundary', () => {
    // 15 Dec 2026 is a Tuesday.
    expect(formatPreviewDate(new Date(2026, 11, 15))).toBe('Tuesday, 15 December');
    expect(formatPreviewDate('junk')).toBe('');
    expect(msUntilNextMinute(new Date(2026, 11, 15, 9, 41, 30, 0))).toBe(30_000);
    expect(msUntilNextMinute(new Date(2026, 11, 15, 9, 41, 0, 0))).toBe(60_000);
  });
});
