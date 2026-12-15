import AsyncStorage from '@react-native-async-storage/async-storage';

// Single storage entry point. JSON values are wrapped in a versioned
// envelope ({ v, data }) so a future schema change can migrate on
// read instead of silently misreading old payloads; legacy raw-JSON
// values (written before the envelope) are still read transparently.
// Keys keep their existing names, so no data moves. getItem/setItem/
// removeItem pass through raw strings for callers (and injected test
// doubles) that already manage their own serialization.
export const STORAGE_ENVELOPE_VERSION = 1;

export function encodeStoredValue(value) {
  return JSON.stringify({ v: STORAGE_ENVELOPE_VERSION, data: value });
}

export function decodeStoredValue(raw, fallback) {
  if (raw == null) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof parsed.v === 'number' &&
      'data' in parsed
    ) {
      return parsed.data;
    }
    // Legacy value written before the envelope existed.
    return parsed;
  } catch {
    return fallback;
  }
}

export const storage = {
  getItem: key => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: key => AsyncStorage.removeItem(key),
  async getJSON(key, fallback) {
    return decodeStoredValue(await AsyncStorage.getItem(key), fallback);
  },
  async setJSON(key, value) {
    await AsyncStorage.setItem(key, encodeStoredValue(value));
  },
  getString: key => AsyncStorage.getItem(key),
  setString: (key, value) => AsyncStorage.setItem(key, value),
};
