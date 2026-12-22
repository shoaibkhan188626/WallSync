// Wallpaper auto-rotation config (Phase 7). Pure logic only — persistence
// and the native WorkManager bridge live in services/automationService.js,
// scheduling itself is native (WallpaperRotationWorker).
import { WALLPAPER_CATEGORIES, WALLPAPER_PROVIDERS } from './constants';
import { vaultFileUriFor } from './vault';

export const AUTOMATION_INTERVALS_HOURS = [1, 6, 12, 24];
export const AUTOMATION_TARGETS = ['home', 'lock', 'both'];
export const AUTOMATION_SOURCES = ['favourites', 'collection', 'category'];
// Phase A rotation modes. 'sequential' is the pre-Phase-A behaviour and
// stays the default, so existing configs (no mode field) upgrade without
// any behaviour change until the user picks otherwise.
export const AUTOMATION_MODES = ['shuffle', 'random', 'sequential'];
export const AUTOMATION_MODE_OPTIONS = [
  {
    key: 'shuffle',
    label: 'Shuffle',
    description: 'Every wallpaper once before any repeat.',
  },
  {
    key: 'random',
    label: 'Random',
    description: 'Complete randomness — repeats are possible.',
  },
  {
    key: 'sequential',
    label: 'Sequential',
    description: 'In order, one after the next.',
  },
];
export const MAX_SNAPSHOT_URLS = 50;
// Rotation provider filter: 'all' (every source, the pre-existing
// behaviour) or one of the seven backend providers. Mirrored in
// Kotlin (RotationPicker.normalizeProvider) — keep in sync.
export const AUTOMATION_PROVIDERS = WALLPAPER_PROVIDERS.map(p => p.id);

export function normalizeAutomationProvider(provider) {
  const id = String(provider || 'all').toLowerCase();
  return AUTOMATION_PROVIDERS.includes(id) ? id : 'all';
}

export function automationProviderLabel(provider) {
  const id = normalizeAutomationProvider(provider);
  return WALLPAPER_PROVIDERS.find(p => p.id === id)?.label || 'All Sources';
}

export const DEFAULT_AUTOMATION = Object.freeze({
  enabled: false,
  target: 'both',
  intervalHours: 24,
  sourceType: 'favourites',
  collectionId: null,
  category: 'nature',
  wifiOnly: false,
  chargingOnly: false,
  mode: 'sequential',
  // Phase D time-aware rotation. Default off: existing configs keep
  // behaving exactly as before until the user opts in.
  timeAware: false,
  nightStartHour: 22,
  nightEndHour: 6,
  // Independent of timeAware (battery saver is about power, not time
  // of day) and default off for the same upgrade-safety reason.
  // Manual Rotate Now / widget / tile always bypass it (native side).
  pauseOnBatterySaver: false,
  // Provider filter for rotation. Default 'all': existing configs
  // (no provider field) and old native payloads keep rotating from
  // every source exactly as before.
  provider: 'all',
});

const CATEGORY_IDS = WALLPAPER_CATEGORIES.map(c => c.id);

function normalizeHour(value, fallback) {
  const hour = Number(value);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : fallback;
}

export function formatHourLabel(hour) {
  const normalized = normalizeHour(hour, 0);
  return `${String(normalized).padStart(2, '0')}:00`;
}

export function normalizeAutomation(config = {}) {
  const source = config && typeof config === 'object' ? config : {};
  const sourceTypeRaw = String(source.sourceType || '').toLowerCase();
  const sourceType =
    sourceTypeRaw === 'favorites'
      ? 'favourites'
      : AUTOMATION_SOURCES.includes(sourceTypeRaw)
        ? sourceTypeRaw
        : DEFAULT_AUTOMATION.sourceType;
  const interval = Number(source.intervalHours);
  return {
    enabled: Boolean(source.enabled),
    target: AUTOMATION_TARGETS.includes(source.target)
      ? source.target
      : DEFAULT_AUTOMATION.target,
    intervalHours: AUTOMATION_INTERVALS_HOURS.includes(interval)
      ? interval
      : DEFAULT_AUTOMATION.intervalHours,
    sourceType,
    collectionId:
      typeof source.collectionId === 'string' && source.collectionId
        ? source.collectionId
        : null,
    category: CATEGORY_IDS.includes(source.category)
      ? source.category
      : DEFAULT_AUTOMATION.category,
    wifiOnly: Boolean(source.wifiOnly),
    chargingOnly: Boolean(source.chargingOnly),
    mode: AUTOMATION_MODES.includes(String(source.mode || '').toLowerCase())
      ? String(source.mode).toLowerCase()
      : DEFAULT_AUTOMATION.mode,
    timeAware: Boolean(source.timeAware),
    nightStartHour: normalizeHour(
      source.nightStartHour,
      DEFAULT_AUTOMATION.nightStartHour,
    ),
    nightEndHour: normalizeHour(source.nightEndHour, DEFAULT_AUTOMATION.nightEndHour),
    pauseOnBatterySaver: Boolean(source.pauseOnBatterySaver),
    provider: normalizeAutomationProvider(source.provider),
  };
}

export function wallpaperImageUrl(wallpaper) {
  const url = wallpaper?.source?.originalUrl || wallpaper?.source?.previewUrl;
  return typeof url === 'string' && /^(https?|file):\/\//i.test(url) ? url : null;
}

// ---------------------------------------------------------------------------
// Phase D time-aware helpers. Mirrored in Kotlin (RotationPicker.kt /
// WallpaperRotationWorker.kt) — keep the two in sync.
// ---------------------------------------------------------------------------

// Same "dark" threshold the backend tone filter uses (Phase B), so a
// wallpaper the feed calls dark is dark for rotation too.
export const DARK_LUMINANCE_MAX = 0.15;

/**
 * WCAG relative luminance (0..1) from a #RGB / #RRGGBB hex colour.
 * Returns null for anything unparseable — unknown stays unknown, the
 * caller must never treat null as dark or bright.
 */
export function luminanceFromHex(hex) {
  if (typeof hex !== 'string') {
    return null;
  }
  let digits = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(digits)) {
    digits = digits.split('').map(ch => ch + ch).join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(digits)) {
    return null;
  }
  const channel = offset => {
    const srgb = parseInt(digits.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function isDarkLuminance(luminance) {
  return (
    typeof luminance === 'number' &&
    Number.isFinite(luminance) &&
    luminance <= DARK_LUMINANCE_MAX
  );
}

/**
 * Is `hour` (0-23) inside the night window [start, end)? Windows may
 * wrap past midnight (22 -> 6). start === end is an empty window
 * (never night), not a 24h night.
 */
export function isNightHour(hour, startHour, endHour) {
  const h = normalizeHour(hour, -1);
  const start = normalizeHour(startHour, -1);
  const end = normalizeHour(endHour, -1);
  if (h < 0 || start < 0 || end < 0 || start === end) {
    return false;
  }
  return start < end ? h >= start && h < end : h >= start || h < end;
}

function luminanceLookup(luminanceByUrl, url) {
  if (!luminanceByUrl) {
    return null;
  }
  const value =
    typeof luminanceByUrl.get === 'function'
      ? luminanceByUrl.get(url)
      : luminanceByUrl[url];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Dark subset of candidates, or the full set when nothing is known
 * dark. Rotation must never fail just because nothing is dark, and
 * unknown-luminance items are neutral: they only rotate at night via
 * this fallback, never by being assumed dark.
 */
export function preferDarkCandidates(candidates, luminanceByUrl) {
  const pool = [...new Set(candidates || [])];
  const dark = pool.filter(url => isDarkLuminance(luminanceLookup(luminanceByUrl, url)));
  return dark.length > 0 ? dark : pool;
}

// Offline snapshot: URLs the native worker can use without the API (and as a
// fallback when a live category fetch fails). For 'category' there is no
// local list, so the snapshot is whatever the caller passes as last-known
// items for that category (may be empty — the worker then relies on the API).
// Phase D: each item also carries its known luminance (from the
// backend's real-or-null dominantColor) so the worker can prefer dark
// wallpapers at night without the API. Unknown colour -> null.
export function buildSnapshotItems(
  config,
  {
    favoriteWallpapers = [],
    collections = [],
    savedWallpapersMap = {},
    categoryWallpapers = [],
    vaultManifest = null,
  } = {},
) {
  const cfg = normalizeAutomation(config);
  let items = [];
  if (cfg.sourceType === 'favourites') {
    items = favoriteWallpapers;
  } else if (cfg.sourceType === 'collection') {
    const collection = collections.find(c => c.id === cfg.collectionId);
    items = (collection?.wallpaperIds || [])
      .map(id => savedWallpapersMap[id])
      .filter(Boolean);
  } else {
    items = categoryWallpapers;
  }
  // Provider filter applies to every source: favourites/collection
  // items carry source.provider in their saved snapshot, and any
  // category items the caller fetched are re-checked here so an
  // unfiltered list can never leak other providers into rotation.
  // Imported favourites (provider 'imported') only rotate under
  // 'all' — they have no provider to match.
  const providerItems =
    cfg.provider === 'all'
      ? items
      : items.filter(
          item =>
            String(item?.source?.provider || '').toLowerCase() === cfg.provider,
        );
  const snapshot = [];
  const seenUrls = new Set();
  for (const item of providerItems) {
    // Phase C: prefer the offline vault copy so rotation works with no
    // network at all. Manifest only ever contains favourited items, so
    // a pruned/unfavourited wallpaper cannot leave a dangling file URL.
    const url = vaultFileUriFor(vaultManifest, item.id) || wallpaperImageUrl(item);
    if (url && !seenUrls.has(url)) {
      seenUrls.add(url);
      snapshot.push({
        url,
        luminance: luminanceFromHex(item?.metadata?.dominantColor),
        // Captured so the native worker can re-check the provider
        // filter against the stored snapshot (and so a payload built
        // for one provider can never rotate another's wallpapers).
        provider:
          typeof item?.source?.provider === 'string'
            ? item.source.provider.toLowerCase()
            : null,
        // Identity for history: native stores these on apply so a
        // rotation entry (and undo back to it) keeps its real
        // title instead of degrading to "Wallpaper".
        wallpaperId: typeof item?.id === 'string' ? item.id : null,
        title:
          typeof item?.metadata?.title === 'string'
            ? item.metadata.title
            : null,
        previewUrl:
          typeof item?.source?.previewUrl === 'string'
            ? item.source.previewUrl
            : null,
      });
    }
    if (snapshot.length >= MAX_SNAPSHOT_URLS) {
      break;
    }
  }
  return snapshot;
}

export function buildSnapshotUrls(config, context = {}) {
  return buildSnapshotItems(config, context).map(item => item.url);
}

export function isPlaceholderApiBaseUrl(apiBaseUrl) {
  return (
    !apiBaseUrl ||
    typeof apiBaseUrl !== 'string' ||
    apiBaseUrl.includes('YOUR-WALLSYNC-API') ||
    apiBaseUrl.includes('example.com')
  );
}

// Payload handed to the native module and stored in SharedPreferences so the
// worker can run with the JS runtime dead. apiBaseUrl comes from JS config
// (src/config/api.js) — native code never hardcodes it.
export function buildAutomationPayload(config, context = {}) {
  const cfg = normalizeAutomation(config);
  const snapshotItems = buildSnapshotItems(cfg, context);
  return {
    // cfg carries provider (normalized, 'all' default) — the native
    // worker reads it for the live category fetch and snapshot
    // filtering; payloads from older versions lack it and default
    // to 'all' there.
    ...cfg,
    apiBaseUrl: typeof context.apiBaseUrl === 'string' ? context.apiBaseUrl : '',
    // snapshotUrls kept for older native readers (widget); snapshotItems
    // adds per-item luminance for Phase D night preference.
    snapshotUrls: snapshotItems.map(item => item.url),
    snapshotItems,
  };
}

export function validateAutomation(config, payload) {
  const cfg = normalizeAutomation(config);
  const snapshotUrls = payload?.snapshotUrls || [];
  const errors = [];
  const warnings = [];
  if (cfg.sourceType === 'collection' && !cfg.collectionId) {
    errors.push('Pick a collection to rotate from.');
  }
  if (cfg.sourceType !== 'category' && snapshotUrls.length === 0) {
    if (cfg.provider !== 'all') {
      const label = automationProviderLabel(cfg.provider);
      errors.push(
        cfg.sourceType === 'favourites'
          ? `No favourites from ${label} to rotate from. Add one or choose All Sources.`
          : `That collection has no ${label} wallpapers to rotate from. Choose All Sources or another provider.`,
      );
    } else {
      errors.push(
        cfg.sourceType === 'favourites'
          ? 'Add at least one favourite wallpaper first.'
          : 'That collection has no wallpapers yet.',
      );
    }
  }
  if (cfg.sourceType === 'category' && isPlaceholderApiBaseUrl(payload?.apiBaseUrl)) {
    if (snapshotUrls.length === 0) {
      errors.push(
        'Live category rotation needs the production API URL, which is not set yet.',
      );
    } else {
      warnings.push('Production API URL is not set; rotation will use the offline snapshot.');
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

// Sequential rotation: always advance, wrap around, never repeat the same
// image twice in a row when there is a choice.
export function nextRotationIndex(count, lastIndex) {
  if (!Number.isInteger(count) || count <= 0) {
    return -1;
  }
  if (count === 1) {
    return 0;
  }
  const last = Number.isInteger(lastIndex) ? lastIndex : -1;
  return (last + 1) % count;
}

// ---------------------------------------------------------------------------
// Phase A pick logic. This is mirrored faithfully in Kotlin
// (RotationPicker.kt) because the WorkManager worker runs with the JS
// runtime dead; keep the two in sync when changing either.
// ---------------------------------------------------------------------------

// Scope for the shuffle bag. Deliberately NOT a hash of the candidate
// URLs: collection edits and live-category churn are reconciled against
// the bag instead of resetting it (see reconcileShuffleBag).
export function rotationSourceSignature(config) {
  const cfg = normalizeAutomation(config);
  const scope =
    cfg.sourceType === 'collection'
      ? cfg.collectionId || ''
      : cfg.sourceType === 'category'
        ? cfg.category
        : '';
  // Provider rescopes the shuffle bag, so switching provider starts
  // a fresh no-repeat cycle for that provider's pool. 'all' adds no
  // suffix: pre-provider configs keep their existing bag (and
  // signature) untouched, and returning to All Sources resumes it.
  const providerSuffix = cfg.provider === 'all' ? '' : `|${cfg.provider}`;
  return `${cfg.sourceType}|${scope}${providerSuffix}`;
}

export function shuffleUrls(urls, rng = Math.random) {
  const out = [...new Set(urls || [])];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Bag state: { signature, queue: [urls not yet shown this cycle],
// seen: [urls already shown this cycle] }. `seen` is what lets
// reconciliation tell a genuinely new URL apart from one already shown.
export function reconcileShuffleBag(bag, candidates, signature, rng = Math.random) {
  const pool = [...new Set(candidates || [])];
  if (!bag || bag.signature !== signature || !Array.isArray(bag.queue)) {
    return { signature, queue: shuffleUrls(pool, rng), seen: [] };
  }
  const queue = bag.queue.filter(url => pool.includes(url));
  const seen = (Array.isArray(bag.seen) ? bag.seen : []).filter(
    url => pool.includes(url) && !queue.includes(url),
  );
  const fresh = pool.filter(url => !queue.includes(url) && !seen.includes(url));
  // New arrivals join this cycle at shuffled positions, not the end.
  for (const url of shuffleUrls(fresh, rng)) {
    const at = Math.min(queue.length, Math.floor(rng() * (queue.length + 1)));
    queue.splice(at, 0, url);
  }
  return { signature, queue, seen };
}

/**
 * Pick the next rotation URL for a mode.
 * Returns { url, index, bag } — index is the position in candidates
 * (for the native lastIndex record), bag is the updated shuffle bag
 * (unchanged input bag for random/sequential). url is null when there
 * are no candidates.
 */
export function pickNextRotation({
  mode,
  candidates,
  lastIndex = -1,
  lastUrl = null,
  bag = null,
  signature = '',
  rng = Math.random,
  // Phase D: at night, restrict the pool to known-dark candidates
  // when any exist (preferDarkCandidates falls back to the full set).
  preferDark = false,
  luminanceByUrl = null,
} = {}) {
  const all = [...new Set(candidates || [])];
  if (all.length === 0) {
    return { url: null, index: -1, bag };
  }
  const pool = preferDark ? preferDarkCandidates(all, luminanceByUrl) : all;
  // Night shuffle gets its own bag scope so day/night cycles don't
  // consume each other's turns. Only when the dark subset actually
  // restricted the pool — otherwise it is the same bag as daytime.
  const bagSignature =
    preferDark && pool.length < all.length ? `${signature}|dark` : signature;
  const normalizedMode = AUTOMATION_MODES.includes(mode) ? mode : 'sequential';

  if (normalizedMode === 'random') {
    const choices = pool.length > 1 ? pool.filter(url => url !== lastUrl) : pool;
    const url = choices[Math.min(choices.length - 1, Math.floor(rng() * choices.length))];
    return { url, index: all.indexOf(url), bag };
  }

  if (normalizedMode === 'shuffle') {
    let nextBag = reconcileShuffleBag(bag, pool, bagSignature, rng);
    if (nextBag.queue.length === 0) {
      const queue = shuffleUrls(pool, rng);
      // Fresh cycle must not open with the wallpaper already on screen.
      if (queue.length > 1 && queue[0] === lastUrl) {
        [queue[0], queue[1]] = [queue[1], queue[0]];
      }
      nextBag = { signature: bagSignature, queue, seen: [] };
    }
    const [url, ...rest] = nextBag.queue;
    return {
      url,
      index: all.indexOf(url),
      bag: { signature: bagSignature, queue: rest, seen: [...nextBag.seen, url] },
    };
  }

  // Sequential: existing behaviour, including stepping past lastUrl when
  // the candidate list changed under the stored index. With a dark
  // subset, advance within the subset: after lastUrl if it is in the
  // subset, else the first subset item after the stored position.
  if (pool.length === all.length) {
    let index = nextRotationIndex(pool.length, lastIndex);
    if (pool.length > 1 && pool[index] === lastUrl) {
      index = (index + 1) % pool.length;
    }
    return { url: pool[index], index, bag };
  }
  const lastInPool = pool.indexOf(lastUrl);
  let poolIndex;
  if (lastInPool >= 0) {
    poolIndex = (lastInPool + 1) % pool.length;
  } else {
    const after = pool.findIndex(url => all.indexOf(url) > lastIndex);
    poolIndex = after >= 0 ? after : 0;
  }
  if (pool.length > 1 && pool[poolIndex] === lastUrl) {
    poolIndex = (poolIndex + 1) % pool.length;
  }
  const url = pool[poolIndex];
  return { url, index: all.indexOf(url), bag };
}
