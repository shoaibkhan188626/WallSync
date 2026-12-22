/**
 * WS47: companion-file (.backup) clear failure must stay
 * retryable even though the manifest empties — unresolved paths
 * are journaled, survive a service restart, and clear on retry.
 */
import fs from 'fs';
import path from 'path';
import {
  createVaultService,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';

const entry = id => ({
  id,
  path: `/data/vault/${id}.jpg`,
  fileUri: `file:///data/vault/${id}.jpg`,
  bytes: 1000,
  width: 1080,
  height: 1920,
  downloadedAt: '2026-12-14T00:00:00.000Z',
  sourceUrl: `https://example.com/${id}.jpg`,
});
const envelope = data => JSON.stringify({ v: 1, data });
function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: async k => map.get(k) ?? null,
    setItem: async (k, v) => map.set(k, v),
  };
}

describe('WS47 vault cleanup retry', () => {
  test('companion-only failure: manifest empties but cleanup journal keeps retry, restart sees it, retry clears it', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let backupDeletable = false;
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: [
          { path: '/data/vault/a.jpg.backup', error: 'locked' },
        ],
        complete: false,
      }),
      listVault: async () => [],
      deleteVaultEntry: async target => {
        if (target.endsWith('.backup')) return backupDeletable;
        return true;
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.manifest).toEqual({});
    expect(error.cleanupPending.map(f => f.path)).toEqual([
      '/data/vault/a.jpg.backup',
    ]);
    expect(error.message).toMatch(/Retry vault cleanup/);
    await expect(svc.loadManifest()).resolves.toEqual({});
    await expect(svc.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg.backup' },
    ]);

    // Simulated app restart: a fresh service over the same
    // storage still sees the journaled leftover.
    const restarted = createVaultService({ storage, nativeModule });
    await expect(restarted.loadCleanup()).resolves.toMatchObject([
      { path: '/data/vault/a.jpg.backup' },
    ]);

    backupDeletable = true;
    await expect(restarted.clearVault()).resolves.toEqual({});
    await expect(restarted.loadCleanup()).resolves.toEqual([]);
  });

  test('panel renders retry from cleanupPending even when stats.count is 0', () => {
    const panel = fs.readFileSync(
      path.join(
        __dirname,
        '..',
        'src/features/vault/components/VaultPanel.jsx',
      ),
      'utf8',
    );
    expect(panel).toContain('cleanupPending.length > 0');
    expect(panel).toContain("'Retry vault cleanup'");
    expect(panel).toContain('loadVaultCleanup');
  });
});
