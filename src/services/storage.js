import AsyncStorage from '@react-native-async-storage/async-storage';

// Single storage entry point. JSON values are wrapped in a versioned
// envelope ({ v, data }) so a future schema change can migrate on
// read instead of silently misreading old payloads; legacy raw-JSON
// values (written before the envelope) are still read transparently.
// Keys keep their existing names, so no data moves. getItem/setItem/
// removeItem pass through raw strings for callers (and injected test
// doubles) that already manage their own serialization.
//
// Quarantine-before-overwrite: a payload that cannot be read back
// (corrupt JSON, an envelope from an unknown version, the wrong
// shape for its key, or a backend read failure) must never be
// silently replaced by the empty fallback state the caller falls
// back to. The exact raw string is first copied to
// `<key>.quarantine`; only then may the main key be overwritten.
// If the quarantine copy itself fails — or the existing payload
// still cannot be read at write time — the write is refused and
// the original payload stays in place.
export const STORAGE_ENVELOPE_VERSION = 1;

export function quarantineKeyFor(key) {
  return `${key}.quarantine`;
}

export const isPlainStoredObject = value =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function encodeStoredValue(value) {
  return JSON.stringify({ v: STORAGE_ENVELOPE_VERSION, data: value });
}

// Distinguishes "nothing stored" and "stored but unreadable" from a
// usable value; decodeStoredValue below collapses both to fallback.
function parseStoredValue(raw) {
  if (raw == null || raw === '') {
    return { ok: true, empty: true, value: undefined };
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      isPlainStoredObject(parsed) &&
      typeof parsed.v === 'number' &&
      'data' in parsed
    ) {
      // An envelope this build does not understand is unreadable,
      // not legacy data to guess at.
      return parsed.v === STORAGE_ENVELOPE_VERSION
        ? { ok: true, value: parsed.data }
        : { ok: false };
    }
    // Legacy value written before the envelope existed.
    return { ok: true, value: parsed };
  } catch {
    return { ok: false };
  }
}

export function decodeStoredValue(raw, fallback) {
  const parsed = parseStoredValue(raw);
  return parsed.ok && !parsed.empty ? parsed.value : fallback;
}

function isValidValue(validate, value) {
  if (!validate) {
    return true;
  }
  try {
    return Boolean(validate(value));
  } catch {
    return false;
  }
}

// Keys whose payload failed to load (or whose quarantine copy
// failed) in this session, per backend. A later write to such a key
// must quarantine whatever raw payload is there at write time
// before overwriting it — including a payload that reads fine by
// then, because the caller's state came from the failed load, not
// from that payload (the empty-overwrite case).
const pendingQuarantineByBackend = new WeakMap();

function pendingQuarantine(backend) {
  let keys = pendingQuarantineByBackend.get(backend);
  if (!keys) {
    keys = new Set();
    pendingQuarantineByBackend.set(backend, keys);
  }
  return keys;
}

async function quarantineRaw(backend, key, raw) {
  const quarantineKey = quarantineKeyFor(key);
  const existing = await backend.getItem(quarantineKey);
  if (existing !== raw) {
    await backend.setItem(quarantineKey, raw);
  }
}

// Read a JSON value from any { getItem, setItem } backend (the real
// storage module or an injected test double). Corrupt, wrong-shape
// or unknown-version payloads are quarantined before the fallback
// is returned, so the caller's next save cannot destroy the only
// copy. A backend read failure returns the fallback too, but marks
// the key so the next write quarantines before overwriting.
// Status-aware read for hydration: callers that persist state back
// must distinguish a successful load ('ready'/'empty') and a
// quarantined corrupt payload ('recovered') from a backend read
// failure ('failed'), where the fallback must never be saved over
// data that was never seen. Transient read failures are retried.
export async function readStoredJSONResult(
  backend,
  key,
  fallback,
  validate,
  retries = 2,
) {
  let raw;
  for (let attempt = 0; ; attempt += 1) {
    try {
      raw = await backend.getItem(key);
      break;
    } catch (error) {
      if (attempt >= retries) {
        pendingQuarantine(backend).add(key);
        return { value: fallback, status: 'failed', error };
      }
    }
  }
  const parsed = parseStoredValue(raw);
  if (parsed.empty) {
    return { value: fallback, status: 'empty' };
  }
  if (!parsed.ok || !isValidValue(validate, parsed.value)) {
    try {
      await quarantineRaw(backend, key, raw);
      pendingQuarantine(backend).delete(key);
      return { value: fallback, status: 'recovered' };
    } catch (error) {
      pendingQuarantine(backend).add(key);
      return { value: fallback, status: 'failed', error };
    }
  }
  return { value: parsed.value, status: 'ready' };
}

export async function readStoredJSON(backend, key, fallback, validate) {
  const result = await readStoredJSONResult(backend, key, fallback, validate);
  return result.value;
}

// Write a JSON value in the versioned envelope. The existing
// payload is inspected first: if it is corrupt/wrong-shape, or its
// load failed earlier this session, it is quarantined before the
// overwrite. If the existing payload cannot be read, or the
// quarantine copy fails, this throws and nothing is overwritten.
export async function writeStoredJSON(backend, key, value, validate) {
  const pending = pendingQuarantine(backend);
  let raw;
  try {
    raw = await backend.getItem(key);
  } catch (error) {
    pending.add(key);
    throw error;
  }
  if (raw != null && raw !== '') {
    const parsed = parseStoredValue(raw);
    const needsQuarantine =
      pending.has(key) || !parsed.ok || !isValidValue(validate, parsed.value);
    if (needsQuarantine) {
      await quarantineRaw(backend, key, raw);
    }
  }
  pending.delete(key);
  await backend.setItem(key, encodeStoredValue(value));
}

export const storage = {
  getItem: key => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: key => AsyncStorage.removeItem(key),
  getJSON: (key, fallback, validate) =>
    readStoredJSON(AsyncStorage, key, fallback, validate),
  getJSONResult: (key, fallback, validate) =>
    readStoredJSONResult(AsyncStorage, key, fallback, validate),
  setJSON: (key, value, validate) =>
    writeStoredJSON(AsyncStorage, key, value, validate),
  getString: key => AsyncStorage.getItem(key),
  setString: (key, value) => AsyncStorage.setItem(key, value),
};
