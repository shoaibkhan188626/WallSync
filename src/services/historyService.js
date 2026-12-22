import {
  readStoredJSON,
  storage as defaultStorage,
  writeStoredJSON,
} from './storage';
import {
  appendHistory,
  hasRotationEntry,
  normalizeHistory,
  normalizeHistoryEntry,
} from '../utils/history';

export const HISTORY_STORAGE_KEY = '@wallsync/history_v1';

// Factory for unit tests; default instance below binds the storage module.
export function createHistoryService({ storage, now = Date.now } = {}) {
  async function loadHistory() {
    // Versioned envelope with legacy raw-JSON fallback; a corrupt
    // payload is quarantined before the empty fallback can be
    // saved back over it (see storage.js).
    const stored = await readStoredJSON(
      storage,
      HISTORY_STORAGE_KEY,
      [],
      Array.isArray,
    );
    return normalizeHistory(stored);
  }

  async function saveHistory(entries) {
    const normalized = normalizeHistory(entries);
    await writeStoredJSON(storage, HISTORY_STORAGE_KEY, normalized, Array.isArray);
    return normalized;
  }

  async function recordApply(input = {}) {
    const appliedAt = Number(input.appliedAt) || now();
    const entry = normalizeHistoryEntry({
      ...input,
      appliedAt,
      id: input.id || `h_${appliedAt.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    });
    if (!entry) {
      return loadHistory();
    }
    const current = await loadHistory();
    return saveHistory(appendHistory(current, entry));
  }

  // Native rotation applies happen with JS dead; the worker records
  // lastUrl/lastRunAt/target in SharedPreferences (getAutomationStatus).
  // On next load we fold that result into history. Native knows only
  // the URL, so the entry is minimal — no fabricated title/provider —
  // but it still reapplies and undoes correctly. Only the most recent
  // rotation can be recovered this way; runs that happened while the
  // app stayed closed for several cycles collapse to the latest.
  async function syncRotationHistory(status) {
    const current = await loadHistory();
    const url = status?.lastUrl;
    const appliedAt = Number(status?.lastRunAt) || null;
    if (!url || !appliedAt || status?.lastError) {
      return current;
    }
    if (hasRotationEntry(current, { url, appliedAt })) {
      return current;
    }
    // Don't shadow a manual apply of the same image at a later time.
    if (current[0] && current[0].appliedAt >= appliedAt) {
      return current;
    }
    return recordApply({
      url,
      wallpaperId: status.lastWallpaperId || null,
      title: status.lastTitle || null,
      provider: status.lastProvider || null,
      previewUrl: status.lastPreviewUrl || null,
      target: status.target,
      appliedAt,
      origin: 'rotation',
    });
  }

  return { loadHistory, recordApply, syncRotationHistory };
}

const defaultService = createHistoryService({ storage: defaultStorage });

export const loadHistory = defaultService.loadHistory;
export const recordApply = defaultService.recordApply;
export const syncRotationHistory = defaultService.syncRotationHistory;
