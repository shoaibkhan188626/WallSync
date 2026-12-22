import {
  isPlainStoredObject,
  quarantineKeyFor,
  readStoredJSON,
  storage,
  writeStoredJSON,
} from '../src/services/storage';
import { createHistoryService } from '../src/services/historyService';
import { createAutomationService } from '../src/services/automationService';
import { createVaultService } from '../src/services/vaultService';

function fakeBackend(seed = {}) {
  const map = new Map(Object.entries(seed));
  const writes = [];
  return {
    map,
    writes,
    getItem: async key => map.get(key) ?? null,
    setItem: async (key, value) => {
      writes.push(key);
      map.set(key, value);
    },
  };
}

describe('quarantine-before-overwrite', () => {
  test('corrupt favourites payload is quarantined on read, before empty overwrite', async () => {
    const key = '@test/favorites_corrupt';
    await storage.setItem(key, '{not json');
    await expect(storage.getJSON(key, [], Array.isArray)).resolves.toEqual([]);
    // Backup exists before any overwrite happens.
    await expect(storage.getItem(quarantineKeyFor(key))).resolves.toBe(
      '{not json',
    );
    await storage.setJSON(key, [], Array.isArray);
    expect(JSON.parse(await storage.getItem(key))).toEqual({
      v: 1,
      data: [],
    });
    await expect(storage.getItem(quarantineKeyFor(key))).resolves.toBe(
      '{not json',
    );
  });

  test('wrong-shape collections payload is quarantined, not sanitized away', async () => {
    const backend = fakeBackend({ cols: '{"id":"x"}' });
    await expect(
      readStoredJSON(backend, 'cols', [], Array.isArray),
    ).resolves.toEqual([]);
    expect(backend.map.get(quarantineKeyFor('cols'))).toBe('{"id":"x"}');
    await writeStoredJSON(backend, 'cols', [], Array.isArray);
    expect(backend.map.get(quarantineKeyFor('cols'))).toBe('{"id":"x"}');
  });

  test('unknown envelope version is unreadable and quarantined', async () => {
    const raw = JSON.stringify({ v: 99, data: ['a'] });
    const backend = fakeBackend({ favs: raw });
    await expect(
      readStoredJSON(backend, 'favs', [], Array.isArray),
    ).resolves.toEqual([]);
    expect(backend.map.get(quarantineKeyFor('favs'))).toBe(raw);
  });

  test('write without a prior read quarantines corrupt payload first', async () => {
    const backend = fakeBackend({ favs: 'corrupt!' });
    await writeStoredJSON(backend, 'favs', [], Array.isArray);
    // Quarantine copy lands before the main-key overwrite.
    expect(backend.writes).toEqual([quarantineKeyFor('favs'), 'favs']);
    expect(backend.map.get(quarantineKeyFor('favs'))).toBe('corrupt!');
    expect(JSON.parse(backend.map.get('favs'))).toEqual({ v: 1, data: [] });
  });

  test('valid payload is not quarantined on a normal overwrite', async () => {
    const backend = fakeBackend({
      favs: JSON.stringify({ v: 1, data: ['a'] }),
    });
    await expect(
      readStoredJSON(backend, 'favs', [], Array.isArray),
    ).resolves.toEqual(['a']);
    await writeStoredJSON(backend, 'favs', [], Array.isArray);
    expect(backend.map.has(quarantineKeyFor('favs'))).toBe(false);
  });

  test('unreadable payload: failed load, then empty write quarantines it first', async () => {
    const map = new Map([['favs', JSON.stringify(['keep-me'])]]);
    let failReads = true;
    const backend = {
      getItem: async key => {
        if (failReads && key === 'favs') {
          throw new Error('storage unavailable');
        }
        return map.get(key) ?? null;
      },
      setItem: async (key, value) => map.set(key, value),
    };
    await expect(
      readStoredJSON(backend, 'favs', [], Array.isArray),
    ).resolves.toEqual([]);
    failReads = false;
    // The empty state from the failed load may only overwrite after
    // the payload it never saw is backed up.
    await writeStoredJSON(backend, 'favs', [], Array.isArray);
    expect(map.get(quarantineKeyFor('favs'))).toBe('["keep-me"]');
    expect(JSON.parse(map.get('favs'))).toEqual({ v: 1, data: [] });
  });

  test('write is refused while the existing payload cannot be read', async () => {
    const backend = {
      getItem: async () => {
        throw new Error('storage unavailable');
      },
      setItem: jest.fn(async () => {}),
    };
    await expect(
      writeStoredJSON(backend, 'favs', [], Array.isArray),
    ).rejects.toThrow('storage unavailable');
    expect(backend.setItem).not.toHaveBeenCalled();
  });

  test('write is refused when the quarantine copy fails', async () => {
    const map = new Map([['favs', 'corrupt!']]);
    const backend = {
      getItem: async key => map.get(key) ?? null,
      setItem: async key => {
        if (key === quarantineKeyFor('favs')) {
          throw new Error('disk full');
        }
        map.set(key, 'overwritten');
      },
    };
    await expect(
      writeStoredJSON(backend, 'favs', [], Array.isArray),
    ).rejects.toThrow('disk full');
    expect(map.get('favs')).toBe('corrupt!');
  });
});

describe('history/automation/vault versioned envelope', () => {
  test('history reads legacy raw JSON and writes the envelope', async () => {
    const legacy = [
      { id: 'h1', url: 'https://x/1.jpg', appliedAt: 1000, origin: 'manual' },
    ];
    const backend = fakeBackend({
      '@wallsync/history_v1': JSON.stringify(legacy),
    });
    const svc = createHistoryService({ storage: backend, now: () => 2000 });
    await expect(svc.loadHistory()).resolves.toHaveLength(1);
    await svc.recordApply({ url: 'https://x/2.jpg', target: 'home' });
    const stored = JSON.parse(backend.map.get('@wallsync/history_v1'));
    expect(stored.v).toBe(1);
    expect(stored.data).toHaveLength(2);
    await expect(svc.loadHistory()).resolves.toHaveLength(2);
  });

  test('corrupt history is quarantined before the next record overwrites it', async () => {
    const backend = fakeBackend({ '@wallsync/history_v1': '{broken' });
    const svc = createHistoryService({ storage: backend, now: () => 2000 });
    await expect(svc.loadHistory()).resolves.toEqual([]);
    expect(backend.map.get('@wallsync/history_v1.quarantine')).toBe('{broken');
    await svc.recordApply({ url: 'https://x/2.jpg', target: 'home' });
    expect(backend.map.get('@wallsync/history_v1.quarantine')).toBe('{broken');
    expect(JSON.parse(backend.map.get('@wallsync/history_v1')).v).toBe(1);
  });

  test('automation reads legacy raw JSON and writes the envelope', async () => {
    const backend = fakeBackend({
      '@wallsync/automation_v1': JSON.stringify({
        enabled: true,
        intervalHours: 6,
        sourceType: 'favourites',
      }),
    });
    const svc = createAutomationService({ storage: backend });
    await expect(svc.loadAutomation()).resolves.toMatchObject({
      enabled: true,
      intervalHours: 6,
    });
    await svc.saveAutomation({ enabled: false });
    const stored = JSON.parse(backend.map.get('@wallsync/automation_v1'));
    expect(stored.v).toBe(1);
    expect(stored.data.enabled).toBe(false);
    await expect(svc.loadAutomation()).resolves.toMatchObject({
      enabled: false,
    });
  });

  test('vault manifest reads legacy raw JSON and writes the envelope', async () => {
    const entry = {
      id: 'a',
      path: '/data/vault/a.jpg',
      fileUri: 'file:///data/vault/a.jpg',
      bytes: 10,
      downloadedAt: '2026-12-15T00:00:00.000Z',
      sourceUrl: 'https://x/a.jpg',
    };
    const backend = fakeBackend({
      '@wallsync/vault_manifest_v1': JSON.stringify({ a: entry }),
    });
    const svc = createVaultService({ storage: backend });
    await expect(svc.loadManifest()).resolves.toEqual({
      a: { ...entry, width: null, height: null },
    });
    await svc.saveManifest({});
    expect(JSON.parse(backend.map.get('@wallsync/vault_manifest_v1'))).toEqual({
      v: 1,
      data: {},
    });
    // A valid legacy manifest cleared on purpose is not quarantined.
    expect(backend.map.has('@wallsync/vault_manifest_v1.quarantine')).toBe(
      false,
    );
  });

  test('corrupt vault manifest is quarantined before clear overwrites it', async () => {
    const backend = fakeBackend({
      '@wallsync/vault_manifest_v1': 'not-json',
    });
    const svc = createVaultService({ storage: backend });
    await expect(svc.loadManifest()).resolves.toEqual({});
    await svc.clearVault();
    expect(backend.map.get('@wallsync/vault_manifest_v1.quarantine')).toBe(
      'not-json',
    );
    expect(JSON.parse(backend.map.get('@wallsync/vault_manifest_v1'))).toEqual({
      v: 1,
      data: {},
    });
  });

  test('isPlainStoredObject rejects arrays and null', () => {
    expect(isPlainStoredObject({})).toBe(true);
    expect(isPlainStoredObject([])).toBe(false);
    expect(isPlainStoredObject(null)).toBe(false);
  });
});
