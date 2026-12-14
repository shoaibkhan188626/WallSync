import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from '../config/api';
import {
  buildAutomationPayload,
  normalizeAutomation,
  validateAutomation,
} from '../utils/automation';

export const AUTOMATION_STORAGE_KEY = '@wallsync/automation_v1';

// Factory for unit tests; default instance below binds AsyncStorage, the
// real native module and the API base URL from JS config.
export function createAutomationService({
  storage,
  nativeModule,
  platformOS = 'android',
  apiBaseUrl = '',
} = {}) {
  async function loadAutomation() {
    try {
      const raw = await storage.getItem(AUTOMATION_STORAGE_KEY);
      return normalizeAutomation(raw ? JSON.parse(raw) : {});
    } catch {
      return normalizeAutomation({});
    }
  }

  async function saveAutomation(config) {
    const cfg = normalizeAutomation(config);
    await storage.setItem(AUTOMATION_STORAGE_KEY, JSON.stringify(cfg));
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

  return { loadAutomation, saveAutomation, syncAutomation, rotateNow, getAutomationStatus };
}

const defaultService = createAutomationService({
  storage: AsyncStorage,
  nativeModule: NativeModules.WallSyncAutomation,
  platformOS: Platform.OS,
  apiBaseUrl: API_BASE_URL,
});

export const loadAutomation = defaultService.loadAutomation;
export const saveAutomation = defaultService.saveAutomation;
export const syncAutomation = defaultService.syncAutomation;
export const rotateNow = defaultService.rotateNow;
export const getAutomationStatus = defaultService.getAutomationStatus;
