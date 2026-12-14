// Wallpaper auto-rotation config (Phase 7). Pure logic only — persistence
// and the native WorkManager bridge live in services/automationService.js,
// scheduling itself is native (WallpaperRotationWorker).
import { WALLPAPER_CATEGORIES } from './constants';

export const AUTOMATION_INTERVALS_HOURS = [1, 6, 12, 24];
export const AUTOMATION_TARGETS = ['home', 'lock', 'both'];
export const AUTOMATION_SOURCES = ['favourites', 'collection', 'category'];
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
  { favoriteWallpapers = [], collections = [], savedWallpapersMap = {}, categoryWallpapers = [] } = {},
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
    const url = wallpaperImageUrl(item);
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
