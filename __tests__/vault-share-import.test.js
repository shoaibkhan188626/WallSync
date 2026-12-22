import {
  normalizeVaultManifest,
  planVaultSync,
  vaultStats,
  formatBytes,
  vaultFileUriFor,
} from '../src/utils/vault';
import {
  buildShareText,
  validateImport,
  buildImportedWallpaper,
  MAX_IMPORT_BYTES,
} from '../src/utils/share';
import { buildSnapshotUrls } from '../src/utils/automation';
import { createVaultService } from '../src/services/vaultService';
import { createShareService } from '../src/services/shareService';

const fav = (id, url = `https://example.com/${id}.jpg`) => ({
  id,
  source: { provider: 'openverse', originalUrl: url, previewUrl: url },
  metadata: { title: id },
});
const entry = (id, extra = {}) => ({
  id,
  path: `/data/vault/${id}.jpg`,
  fileUri: `file:///data/vault/${id}.jpg`,
  bytes: 1000,
  downloadedAt: '2026-12-14T00:00:00.000Z',
  sourceUrl: `https://example.com/${id}.jpg`,
  ...extra,
});

test('vault manifest normalization drops malformed entries', () => {
  const manifest = normalizeVaultManifest({
    a: entry('a'),
    b: { path: '/x.jpg', fileUri: 'https://not-a-file.jpg' },
    c: null,
    d: { fileUri: 'file:///x.jpg' },
  });
  expect(Object.keys(manifest)).toEqual(['a']);
  expect(normalizeVaultManifest(null)).toEqual({});
  expect(normalizeVaultManifest([entry('a')])).toEqual({});
});

test('vault stats + byte formatting', () => {
  const manifest = { a: entry('a'), b: entry('b', { bytes: 2048 }) };
  expect(vaultStats(manifest, ['a', 'c'])).toEqual({
    count: 2,
    totalBytes: 3048,
    offlineFavorites: 1,
    totalFavorites: 2,
  });
  expect(formatBytes(512)).toBe('512 B');
  expect(formatBytes(1536)).toBe('1.5 KB');
  expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
});

test('vault sync plan: download missing, skip present, prune unfavourited', () => {
  const plan = planVaultSync({
    favoriteWallpapers: [fav('a'), fav('b')],
    manifest: { a: entry('a'), gone: entry('gone') },
    sourceUrlFor: item => item.source.originalUrl,
  });
  expect(plan.alreadyOffline).toEqual(['a']);
  expect(plan.toDownload.map(i => i.id)).toEqual(['b']);
  expect(plan.toPrune.map(e => e.id)).toEqual(['gone']);
});

test('vault sync plan: vanished file and changed source re-download', () => {
  const plan = planVaultSync({
    favoriteWallpapers: [fav('a'), fav('b', 'https://example.com/new-b.jpg')],
    manifest: { a: entry('a'), b: entry('b') },
    nativeFiles: [{ path: '/data/vault/b.jpg', bytes: 1000 }],
    sourceUrlFor: item => item.source.originalUrl,
  });
  expect(plan.alreadyOffline).toEqual([]);
  expect(plan.toDownload.map(i => i.id).sort()).toEqual(['a', 'b']);
});

test('snapshot URLs prefer vault file copies, no dangling after prune', () => {
  const manifest = { a: entry('a') };
  expect(vaultFileUriFor(manifest, 'a')).toBe('file:///data/vault/a.jpg');
  expect(vaultFileUriFor(manifest, 'b')).toBeNull();
  const urls = buildSnapshotUrls(
    { sourceType: 'favourites' },
    { favoriteWallpapers: [fav('a'), fav('b')], vaultManifest: manifest },
  );
  expect(urls).toEqual([
    'file:///data/vault/a.jpg',
    'https://example.com/b.jpg',
  ]);
  // After clear/prune the manifest is empty: remote URL again.
  const cleared = buildSnapshotUrls(
    { sourceType: 'favourites' },
    { favoriteWallpapers: [fav('a')], vaultManifest: {} },
  );
  expect(cleared).toEqual(['https://example.com/a.jpg']);
});

function fakeStorage() {
  const map = new Map();
  return {
    getItem: async k => map.get(k) ?? null,
    setItem: async (k, v) => map.set(k, v),
  };
}

test('vault service sync: per-item failure does not abort batch, prune runs', async () => {
  const storage = fakeStorage();
  await storage.setItem(
    '@wallsync/vault_manifest_v1',
    JSON.stringify({ gone: entry('gone') }),
  );
  const deleted = [];
  const service = createVaultService({
    storage,
    nativeModule: {
      downloadToVault: async (id, url) => {
        if (id === 'bad') throw new Error('HTTP 404');
        return { path: `/data/vault/${id}.jpg`, fileUri: `file:///data/vault/${id}.jpg`, bytes: 10, width: 1080, height: 1920 };
      },
      listVault: async () => [{ path: '/data/vault/gone.jpg', bytes: 5 }],
      deleteVaultEntry: async path => deleted.push(path),
      clearVault: async () => {},
    },
  });
  const progress = [];
  const result = await service.syncVault([fav('ok'), fav('bad')], {
    onProgress: p => progress.push(p),
  });
  expect(result.downloaded).toBe(1);
  expect(result.failed.map(f => f.id)).toEqual(['bad']);
  expect(result.pruned).toBe(1);
  expect(deleted).toEqual(['/data/vault/gone.jpg']);
  expect(Object.keys(result.manifest)).toEqual(['ok']);
  expect(progress).toEqual([
    { done: 1, total: 2 },
    { done: 2, total: 2 },
  ]);
  const cleared = await service.clearVault();
  expect(cleared).toEqual({});
});

test('share text always carries attribution for CC BY items', () => {
  const text = buildShareText({
    metadata: { title: 'Owl at dusk' },
    source: {
      provider: 'inaturalist',
      photographer: 'Jane Doe',
      attributionUrl: 'https://www.inaturalist.org/observations/1',
    },
    license: { type: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attributionRequired: true },
  });
  expect(text).toContain('Owl at dusk');
  expect(text).toContain('by Jane Doe');
  expect(text).toContain('via iNaturalist');
  expect(text).toContain('Licence: CC BY 4.0');
  expect(text).toContain('https://www.inaturalist.org/observations/1');
});

test('share text for imported images invents nothing', () => {
  const text = buildShareText(buildImportedWallpaper({ fileUri: 'file:///x.jpg' }, 42));
  expect(text).toContain('Imported');
  expect(text).not.toContain('Licence:');
});

test('import validation: mime and size gates', () => {
  expect(validateImport({ mimeType: 'image/jpeg', bytes: 100 }).valid).toBe(true);
  expect(validateImport({ mimeType: 'application/pdf', bytes: 100 }).valid).toBe(false);
  expect(validateImport({ mimeType: 'image/png', bytes: MAX_IMPORT_BYTES + 1 }).valid).toBe(false);
  expect(validateImport({ mimeType: 'image/png', bytes: 0 }).valid).toBe(false);
  expect(validateImport({}).valid).toBe(false);
});

test('imported wallpaper snapshot is honestly labelled', () => {
  const wp = buildImportedWallpaper(
    { fileUri: 'file:///data/imports/a.jpg', width: 1080, height: 1920 },
    123,
  );
  expect(wp.id).toBe('imported_123');
  expect(wp.source.provider).toBe('imported');
  expect(wp.source.originalUrl).toBe('file:///data/imports/a.jpg');
  expect(wp.license.type).toContain('licence unknown');
  expect(wp.license.redistributionAllowed).toBe(false);
  expect(buildImportedWallpaper({})).toBeNull();
});

test('share service falls back to text share with attribution intact', async () => {
  const fallbackPayloads = [];
  const service = createShareService({
    nativeModule: {
      shareWallpaper: async () => {
        throw new Error('no activity');
      },
    },
    shareFallback: async payload => fallbackPayloads.push(payload),
  });
  const result = await service.shareWallpaper({
    metadata: { title: 'Peak' },
    source: {
      provider: 'wikimedia',
      photographer: 'Al',
      originalUrl: 'https://example.com/peak.jpg',
      attributionUrl: 'https://commons.wikimedia.org/wiki/File:Peak.jpg',
    },
    license: { type: 'CC BY-SA 4.0', attributionRequired: true },
  });
  expect(result.via).toBe('text');
  expect(fallbackPayloads[0].message).toContain('by Al');
  expect(fallbackPayloads[0].message).toContain('CC BY-SA 4.0');
});

test('share service pending import validates native result', async () => {
  const bad = createShareService({
    nativeModule: {
      getPendingImport: async () => ({ mimeType: 'text/plain', bytes: 10, path: '/x' }),
    },
  });
  expect((await bad.getPendingImport()).error).toBeTruthy();
  const none = createShareService({
    nativeModule: { getPendingImport: async () => null },
  });
  expect(await none.getPendingImport()).toBeNull();
});
