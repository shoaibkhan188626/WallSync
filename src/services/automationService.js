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
export const rotateNow = defaultService.rotateNow;
export const getAutomationStatus = defaultService.getAutomationStatus;
