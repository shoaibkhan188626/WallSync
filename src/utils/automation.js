// Wallpaper auto-rotation config (Phase 7). Pure logic only — persistence
// and the native WorkManager bridge live in services/automationService.js,
// scheduling itself is native (WallpaperRotationWorker).
import { WALLPAPER_CATEGORIES } from './constants';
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
});

const CATEGORY_IDS = WALLPAPER_CATEGORIES.map(c => c.id);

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
  };
}

export function wallpaperImageUrl(wallpaper) {
  const url = wallpaper?.source?.originalUrl || wallpaper?.source?.previewUrl;
  return typeof url === 'string' && /^(https?|file):\/\//i.test(url) ? url : null;
}

// Offline snapshot: URLs the native worker can use without the API (and as a
// fallback when a live category fetch fails). For 'category' there is no
// local list, so the snapshot is whatever the caller passes as last-known
// items for that category (may be empty — the worker then relies on the API).
export function buildSnapshotUrls(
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
  const urls = [];
  for (const item of items) {
    // Phase C: prefer the offline vault copy so rotation works with no
    // network at all. Manifest only ever contains favourited items, so
    // a pruned/unfavourited wallpaper cannot leave a dangling file URL.
    const url = vaultFileUriFor(vaultManifest, item.id) || wallpaperImageUrl(item);
    if (url && !urls.includes(url)) {
      urls.push(url);
    }
    if (urls.length >= MAX_SNAPSHOT_URLS) {
      break;
    }
  }
  return urls;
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
  return {
    ...cfg,
    apiBaseUrl: typeof context.apiBaseUrl === 'string' ? context.apiBaseUrl : '',
    snapshotUrls: buildSnapshotUrls(cfg, context),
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
    errors.push(
      cfg.sourceType === 'favourites'
        ? 'Add at least one favourite wallpaper first.'
        : 'That collection has no wallpapers yet.',
    );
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
  return `${cfg.sourceType}|${scope}`;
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
} = {}) {
  const pool = [...new Set(candidates || [])];
  if (pool.length === 0) {
    return { url: null, index: -1, bag };
  }
  const normalizedMode = AUTOMATION_MODES.includes(mode) ? mode : 'sequential';

  if (normalizedMode === 'random') {
    const choices = pool.length > 1 ? pool.filter(url => url !== lastUrl) : pool;
    const url = choices[Math.min(choices.length - 1, Math.floor(rng() * choices.length))];
    return { url, index: pool.indexOf(url), bag };
  }

  if (normalizedMode === 'shuffle') {
    let nextBag = reconcileShuffleBag(bag, pool, signature, rng);
    if (nextBag.queue.length === 0) {
      const queue = shuffleUrls(pool, rng);
      // Fresh cycle must not open with the wallpaper already on screen.
      if (queue.length > 1 && queue[0] === lastUrl) {
        [queue[0], queue[1]] = [queue[1], queue[0]];
      }
      nextBag = { signature, queue, seen: [] };
    }
    const [url, ...rest] = nextBag.queue;
    return {
      url,
      index: pool.indexOf(url),
      bag: { signature, queue: rest, seen: [...nextBag.seen, url] },
    };
  }

  // Sequential: existing behaviour, including stepping past lastUrl when
  // the candidate list changed under the stored index.
  let index = nextRotationIndex(pool.length, lastIndex);
  if (pool.length > 1 && pool[index] === lastUrl) {
    index = (index + 1) % pool.length;
  }
  return { url: pool[index], index, bag };
}
