import { NativeModules, Platform } from 'react-native';
import {
  isPlainStoredObject,
  readStoredJSON,
  readStoredJSONResult,
  storage as defaultStorage,
  writeStoredJSON,
} from './storage';
import { API_BASE_URL } from '../config/api';
import {
  buildAutomationPayload,
  normalizeAutomation,
  validateAutomation,
} from '../utils/automation';

export const AUTOMATION_STORAGE_KEY = '@wallsync/automation_v1';
export const AUTOMATION_CATEGORY_LAST_GOOD_KEY =
  '@wallsync/automation_category_last_good_v1';
export const AUTOMATION_SUSPENDED_KEY = '@wallsync/automation_suspended_v1';
export const AUTOMATION_PENDING_CANCELLATION_KEY =
  '@wallsync/automation_pending_cancellation_v1';

// Factory for unit tests; default instance below binds the storage module, the
// real native module and the API base URL from JS config.
export function createAutomationService({
  storage,
  nativeModule,
  platformOS = 'android',
  apiBaseUrl = '',
} = {}) {
  async function loadAutomation() {
    // Versioned envelope with legacy raw-JSON fallback; a corrupt
    // payload is quarantined before the default config can be
    // saved back over it (see storage.js).
    const stored = await readStoredJSON(
      storage,
      AUTOMATION_STORAGE_KEY,
      {},
      isPlainStoredObject,
    );
    return normalizeAutomation(stored);
  }

  // Status-aware load for hydration (WS76): a backend read failure
  // ('failed') must be explicit so callers never persist the
  // default config over data they never saw. 'recovered' means a
  // corrupt payload was quarantined and defaults are safe to use.
  async function loadAutomationResult() {
    const result = await readStoredJSONResult(
      storage,
      AUTOMATION_STORAGE_KEY,
      {},
      isPlainStoredObject,
    );
    return {
      config: normalizeAutomation(result.value),
      status: result.status,
      error: result.error || null,
    };
  }

  async function saveAutomation(config) {
    const cfg = normalizeAutomation(config);
    await writeStoredJSON(
      storage,
      AUTOMATION_STORAGE_KEY,
      cfg,
      isPlainStoredObject,
    );
    return cfg;
  }

  // Last-known-good live-category items, keyed by
  // `category|provider` (WS80). Persisted so a settings change
  // made offline — or after an app restart — can still install
  // the requested config with that selection's own snapshot
  // instead of suspending native work until the network returns.
  // Only the fields the payload builder needs are kept, and only
  // items with a usable image URL survive a round-trip.
  function sanitizeCategoryItems(items) {
    if (!Array.isArray(items)) {
      return [];
    }
    return items
      .filter(
        item =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          item.source &&
          typeof item.source === 'object' &&
          (typeof item.source.originalUrl === 'string' ||
            typeof item.source.previewUrl === 'string'),
      )
      .slice(0, 20)
      .map(item => ({
        id: item.id,
        source: {
          provider:
            typeof item.source.provider === 'string'
              ? item.source.provider
              : null,
          previewUrl:
            typeof item.source.previewUrl === 'string'
              ? item.source.previewUrl
              : null,
          originalUrl:
            typeof item.source.originalUrl === 'string'
              ? item.source.originalUrl
              : null,
        },
        license:
          item.license && typeof item.license === 'object'
            ? item.license
            : null,
        metadata:
          item.metadata && typeof item.metadata === 'object'
            ? {
                title:
                  typeof item.metadata.title === 'string'
                    ? item.metadata.title
                    : null,
                dominantColor:
                  typeof item.metadata.dominantColor === 'string'
                    ? item.metadata.dominantColor
                    : null,
              }
            : null,
      }));
  }

  async function loadCategoryLastGood() {
    const stored = await readStoredJSON(
      storage,
      AUTOMATION_CATEGORY_LAST_GOOD_KEY,
      {},
      isPlainStoredObject,
    );
    const out = {};
    for (const [key, items] of Object.entries(stored || {})) {
      const sanitized = sanitizeCategoryItems(items);
      if (sanitized.length > 0) {
        out[key] = sanitized;
      }
    }
    return out;
  }

  async function saveCategoryLastGood(lastGoodByKey) {
    const out = {};
    for (const [key, items] of Object.entries(lastGoodByKey || {})) {
      const sanitized = sanitizeCategoryItems(items);
      if (sanitized.length > 0) {
        out[key] = sanitized;
      }
    }
    await writeStoredJSON(
      storage,
      AUTOMATION_CATEGORY_LAST_GOOD_KEY,
      out,
      isPlainStoredObject,
    );
    return out;
  }

  // Persisted suspension marker (config signature native work was
  // confirmed-cancelled for) so a restart still reports the
  // schedule as paused instead of "keeping the previous list".
  async function loadAutomationSuspended() {
    const stored = await readStoredJSON(
      storage,
      AUTOMATION_SUSPENDED_KEY,
      {},
      isPlainStoredObject,
    );
    return typeof stored?.signature === 'string' ? stored.signature : null;
  }

  async function saveAutomationSuspended(signature) {
    await writeStoredJSON(
      storage,
      AUTOMATION_SUSPENDED_KEY,
      { signature: signature || null },
      isPlainStoredObject,
    );
  }

  // Pending-cancellation marker (WS90): persisted BEFORE a native
  // cancel is attempted (disable, invalid config, or suspending an
  // obsolete schedule) and cleared only once cancellation is
  // confirmed — or a later sync installs the requested config. If
  // the cancel fails, or the app dies mid-attempt, the marker
  // survives restart so hydration can restore the explicit
  // unconfirmed state and retry, instead of the old schedule
  // silently continuing behind a saved config that says otherwise.
  // `signature` is the requested config the cancellation was for;
  // `enabled` distinguishes disable (config saved off) from
  // suspend/invalid (config saved on, schedule must pause/stop).
  async function loadAutomationPendingCancellation() {
    const stored = await readStoredJSON(
      storage,
      AUTOMATION_PENDING_CANCELLATION_KEY,
      {},
      isPlainStoredObject,
    );
    return typeof stored?.signature === 'string'
      ? { signature: stored.signature, enabled: stored.enabled === true }
      : null;
  }

  async function saveAutomationPendingCancellation(marker) {
    await writeStoredJSON(
      storage,
      AUTOMATION_PENDING_CANCELLATION_KEY,
      marker
        ? { signature: marker.signature, enabled: marker.enabled === true }
        : { signature: null, enabled: false },
      isPlainStoredObject,
    );
  }

  const nativeReady = () =>
    platformOS === 'android' &&
    nativeModule &&
    typeof nativeModule.schedule === 'function';

  // Persist + push the config (with offline snapshot URLs and the API base
  // URL) to native, where WorkManager owns the schedule. Disabled or
  // invalid configs cancel any existing periodic work.
  async function syncAutomation(config, context = {}) {
    const cfg = await saveAutomation(config);
    const payload = buildAutomationPayload(cfg, { ...context, apiBaseUrl });
    const validation = validateAutomation(cfg, payload);
    if (!nativeReady()) {
      return { config: cfg, payload, validation, synced: false, reason: 'native-unavailable' };
    }
    if (cfg.enabled && validation.valid) {
      await nativeModule.schedule(JSON.stringify(payload));
      return { config: cfg, payload, validation, synced: true };
    }
    await nativeModule.cancel();
    return {
      config: cfg,
      payload,
      validation,
      synced: false,
      reason: cfg.enabled ? 'invalid' : 'disabled',
    };
  }

  // Suspend native periodic work without touching saved prefs
  // (WS80): a settings change whose category snapshot is not
  // ready yet must not leave the previous, now-obsolete config
  // executing. The requested config stays saved and is installed
  // once its snapshot is ready. Cancellation is separate from
  // snapshot readiness (WS81) — this never reads or writes config.
  async function cancelAutomation() {
    if (!nativeReady() || typeof nativeModule.cancel !== 'function') {
      return { cancelled: false, reason: 'native-unavailable' };
    }
    await nativeModule.cancel();
    return { cancelled: true };
  }

  // Rotate once, right now, using the current config even if periodic
  // rotation is disabled. Native stores the payload first so the one-time
  // worker sees the same snapshot/API URL.
  async function rotateNow(config, context = {}) {
    const cfg = await saveAutomation(config);
    const payload = buildAutomationPayload(cfg, { ...context, apiBaseUrl });
    const validation = validateAutomation(cfg, payload);
    if (!validation.valid) {
      const error = new Error(validation.errors[0]);
      error.code = 'AUTOMATION_INVALID';
      throw error;
    }
    if (!nativeReady() || typeof nativeModule.rotateNow !== 'function') {
      throw new Error(
        'Native WallSyncAutomation module is not linked. Rebuild the Android app.',
      );
    }
    await nativeModule.rotateNow(JSON.stringify(payload));
    return { config: cfg, payload, validation };
  }

  async function getAutomationStatus() {
    if (!nativeReady() || typeof nativeModule.getStatus !== 'function') {
      return null;
    }
    try {
      return await nativeModule.getStatus();
    } catch {
      return null;
    }
  }

  return {
    loadAutomation,
    loadAutomationResult,
    saveAutomation,
    syncAutomation,
    cancelAutomation,
    loadCategoryLastGood,
    saveCategoryLastGood,
    loadAutomationSuspended,
    saveAutomationSuspended,
    loadAutomationPendingCancellation,
    saveAutomationPendingCancellation,
    rotateNow,
    getAutomationStatus,
  };
}

const defaultService = createAutomationService({
  storage: defaultStorage,
  nativeModule: NativeModules.WallSyncAutomation,
  platformOS: Platform.OS,
  apiBaseUrl: API_BASE_URL,
});

export const loadAutomation = defaultService.loadAutomation;
export const loadAutomationResult = defaultService.loadAutomationResult;
export const saveAutomation = defaultService.saveAutomation;
export const syncAutomation = defaultService.syncAutomation;
export const cancelAutomation = defaultService.cancelAutomation;
export const loadCategoryLastGood = defaultService.loadCategoryLastGood;
export const saveCategoryLastGood = defaultService.saveCategoryLastGood;
export const loadAutomationSuspended = defaultService.loadAutomationSuspended;
export const saveAutomationSuspended = defaultService.saveAutomationSuspended;
export const loadAutomationPendingCancellation =
  defaultService.loadAutomationPendingCancellation;
export const saveAutomationPendingCancellation =
  defaultService.saveAutomationPendingCancellation;
export const rotateNow = defaultService.rotateNow;
export const getAutomationStatus = defaultService.getAutomationStatus;
