// Applied-wallpaper history (Phase A). Pure logic only — persistence
// lives in services/historyService.js.
//
// Undo semantics: undoing reapplies the previous entry AND records that
// reapply as a new history head, so undoing again returns to the
// wallpaper you undid from. No pointer state to keep in sync.
import { normalizeEdits } from './customization';

export const MAX_HISTORY_ENTRIES = 30;
export const HISTORY_TARGETS = ['home', 'lock', 'both'];
export const HISTORY_ORIGINS = ['manual', 'rotation'];

const clamp = (v, min, max) =>
  Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));

export function normalizeHistoryCrop(crop = {}) {
  const source = crop && typeof crop === 'object' ? crop : {};
  return {
    scale: clamp(source.scale ?? 1, 1, 4),
    offsetX: clamp(source.offsetX ?? 0, -0.5, 0.5),
    offsetY: clamp(source.offsetY ?? 0, -0.5, 0.5),
  };
}

function httpUrl(value) {
  return typeof value === 'string' && /^(https?|file):\/\//i.test(value)
    ? value
    : null;
}

// Accepts either a full wallpaper object (manual apply from Details) or
// a bare URL (rotation sync — native only knows the applied URL, so the
// entry stays minimal instead of inventing title/provider metadata).
export function normalizeHistoryEntry(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const wallpaper =
    source.wallpaper && typeof source.wallpaper === 'object'
      ? source.wallpaper
      : null;
  const url =
    httpUrl(source.url) ||
    httpUrl(wallpaper?.source?.originalUrl) ||
    httpUrl(wallpaper?.source?.previewUrl);
  if (!url) {
    return null;
  }
  const appliedAt = Number(source.appliedAt);
  return {
    id: typeof source.id === 'string' && source.id ? source.id : null,
    wallpaperId:
      typeof source.wallpaperId === 'string' && source.wallpaperId
        ? source.wallpaperId
        : typeof wallpaper?.id === 'string'
          ? wallpaper.id
          : null,
    wallpaper,
    url,
    previewUrl:
      httpUrl(source.previewUrl) || httpUrl(wallpaper?.source?.previewUrl) || url,
    title:
      typeof source.title === 'string' && source.title
        ? source.title
        : typeof wallpaper?.metadata?.title === 'string'
          ? wallpaper.metadata.title
          : null,
    provider:
      typeof source.provider === 'string' && source.provider
        ? source.provider
        : typeof wallpaper?.source?.provider === 'string'
          ? wallpaper.source.provider
          : null,
    target: HISTORY_TARGETS.includes(source.target) ? source.target : 'both',
    crop: normalizeHistoryCrop(source.crop),
    edits: normalizeEdits(source.edits),
    appliedAt: Number.isFinite(appliedAt) && appliedAt > 0 ? appliedAt : null,
    origin: HISTORY_ORIGINS.includes(source.origin) ? source.origin : 'manual',
  };
}

export function normalizeHistory(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  return entries
    .map(normalizeHistoryEntry)
    .filter(Boolean)
    .slice(0, MAX_HISTORY_ENTRIES);
}

// Newest first. Consecutive applies of the same wallpaper to the same
// target collapse into one entry (freshest timestamp/crop/edits win),
// so re-applying after a tweak doesn't flood the list.
export function appendHistory(entries, entry) {
  const normalized = normalizeHistoryEntry(entry);
  const current = normalizeHistory(entries);
  if (!normalized) {
    return current;
  }
  // Reapplying a minimal rotation entry (URL only) must not lose
  // metadata an earlier entry for the same wallpaper already has.
  const prior = current.find(
    e =>
      (normalized.wallpaperId && e.wallpaperId === normalized.wallpaperId) ||
      e.url === normalized.url,
  );
  if (prior) {
    normalized.title = normalized.title || prior.title;
    normalized.provider = normalized.provider || prior.provider;
    normalized.wallpaperId = normalized.wallpaperId || prior.wallpaperId;
    normalized.wallpaper = normalized.wallpaper || prior.wallpaper;
    if (!normalized.previewUrl || normalized.previewUrl === normalized.url) {
      normalized.previewUrl = prior.previewUrl || normalized.previewUrl;
    }
  }
  const head = current[0];
  const sameAsHead =
    head &&
    head.target === normalized.target &&
    ((normalized.wallpaperId && head.wallpaperId === normalized.wallpaperId) ||
      head.url === normalized.url);
  const next = sameAsHead
    ? [normalized, ...current.slice(1)]
    : [normalized, ...current];
  return next.slice(0, MAX_HISTORY_ENTRIES);
}

// The entry "Undo last change" reapplies: the one before the current
// head. Null when there is nothing to go back to.
export function undoHistoryTarget(entries) {
  const current = normalizeHistory(entries);
  return current.length > 1 ? current[1] : null;
}

// Has this native rotation result already been synced into history?
// Native status carries lastUrl + lastRunAt; that pair is the identity.
export function hasRotationEntry(entries, { url, appliedAt } = {}) {
  return normalizeHistory(entries).some(
    entry =>
      entry.origin === 'rotation' &&
      entry.url === url &&
      entry.appliedAt === appliedAt,
  );
}
