import { readStoredJSONResult } from '../src/services/storage';
import { createVaultService } from '../src/services/vaultService';

const fav = id => ({
  id,
  source: { provider: 'openverse', originalUrl: `https://x/${id}.jpg`, previewUrl: `https://x/${id}.jpg` },
});
const entry = id => ({
  id, path: `/data/vault/${id}.jpg`, fileUri: `file:///data/vault/${id}.jpg`,
  bytes: 10, downloadedAt: null, sourceUrl: `https://x/${id}.jpg`,
});
function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return { map, getItem: async k => map.get(k) ?? null, setItem: async (k, v) => map.set(k, v) };
}

test('hydration: transient read failure retries then succeeds', async () => {
  let calls = 0;
  const backend = {
    getItem: async () => { calls += 1; if (calls < 3) throw new Error('busy'); return '["a"]'; },
    setItem: async () => {},
  };
  await expect(readStoredJSONResult(backend, 'favs', [], Array.isArray))
    .resolves.toEqual({ value: ['a'], status: 'ready' });
});

test('hydration: persistent read failure reports failed, not empty-ready', async () => {
  const backend = { getItem: async () => { throw new Error('down'); }, setItem: async () => {} };
  const result = await readStoredJSONResult(backend, 'favs', [], Array.isArray);
  expect(result.status).toBe('failed');
});

test('vault: missing file + failed re-download leaves no dangling manifest entry', async () => {
  const storage = fakeStorage({ '@wallsync/vault_manifest_v1': JSON.stringify({ a: entry('a') }) });
  const service = createVaultService({
    storage,
    nativeModule: {
      listVault: async () => [],
      downloadToVault: async () => { throw new Error('HTTP 404'); },
      deleteVaultEntry: async () => true,
    },
  });
  const result = await service.syncVault([fav('a')]);
  expect(result.failed.map(f => f.id)).toEqual(['a']);
  expect(result.manifest).toEqual({});
});

test('vault: failed/false deletions are not counted as pruned and entry is retained', async () => {
  const storage = fakeStorage({
    '@wallsync/vault_manifest_v1': JSON.stringify({ gone: entry('gone'), stuck: entry('stuck') }),
  });
  const service = createVaultService({
    storage,
    nativeModule: {
      listVault: async () => [{ path: '/data/vault/gone.jpg' }, { path: '/data/vault/stuck.jpg' }],
      downloadToVault: async () => { throw new Error('unused'); },
      deleteVaultEntry: async path => {
        if (path.includes('stuck')) return false;
        throw new Error('io error');
      },
    },
  });
  const result = await service.syncVault([]);
  expect(result.pruned).toBe(0);
  expect(result.pruneFailed).toBe(2);
  expect(Object.keys(result.manifest).sort()).toEqual(['gone', 'stuck']);
});
