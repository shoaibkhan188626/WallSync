/**
 * WS62 regression: automation synchronisation is owned by the
 * always-mounted AutomationSyncProvider, not by the Settings
 * panel. Collapsing/unmounting the panel UI must not stop native
 * snapshot sync when favourites, vault manifest, or the live
 * category snapshot change.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { FavoritesContext } from '../src/app/providers/FavoritesProvider';
import {
  AutomationSyncProvider,
  useAutomationSync,
} from '../src/features/automation/AutomationSyncProvider';
import {
  loadAutomationResult,
  saveAutomation,
  syncAutomation,
} from '../src/services/automationService';
import {
  subscribeVaultManifest,
  syncVault,
} from '../src/services/vaultService';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { VaultPanel } from '../src/features/vault/components/VaultPanel';
import { fetchDiscoverWallpapers } from '../src/services/wallpaperApi';

const mockConfig = {
  enabled: true,
  target: 'both',
  intervalHours: 24,
  sourceType: 'favourites',
  collectionId: null,
  category: 'nature',
  wifiOnly: false,
  chargingOnly: false,
  mode: 'sequential',
  timeAware: false,
  nightStartHour: 22,
  nightEndHour: 6,
  pauseOnBatterySaver: false,
  provider: 'all',
};

jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => ({ ...mockConfig })),
  loadAutomationResult: jest.fn(async () => ({
    config: { ...mockConfig },
    status: 'ready',
    error: null,
  })),
  saveAutomation: jest.fn(async config => config),
  syncAutomation: jest.fn(async (config, context) => {
    const { buildAutomationPayload } = require('../src/utils/automation');
    const { API_BASE_URL } = require('../src/config/api');
    return {
      config,
      payload: buildAutomationPayload(config, {
        ...context,
        apiBaseUrl: API_BASE_URL,
      }),
      validation: { valid: true, errors: [], warnings: [] },
      synced: true,
    };
  }),
  rotateNow: jest.fn(async () => ({})),
  getAutomationStatus: jest.fn(async () => null),
}));

jest.mock('../src/services/vaultService', () => ({
  loadVaultManifest: jest.fn(async () => ({})),
  loadVaultCleanup: jest.fn(async () => []),
  subscribeVaultManifest: jest.fn(() => () => {}),
  syncVault: jest.fn(async () => ({
    manifest: {},
    downloaded: 0,
    failed: [],
    pruned: 0,
    pruneFailed: 0,
  })),
  clearVault: jest.fn(async () => ({})),
  VAULT_CLEAR_PENDING_PATH: '__clear_pending__',
}));

jest.mock('../src/services/wallpaperApi', () => ({
  fetchDiscoverWallpapers: jest.fn(async () => ({
    items: [],
    isOfflineFallback: false,
    fetchFailed: false,
  })),
}));

const wallpaper = id => ({
  id,
  source: {
    provider: 'nasa',
    previewUrl: `https://example.org/${id}.jpg`,
    originalUrl: `https://example.org/${id}-full.jpg`,
    photographer: 'Jane Doe',
  },
  license: { type: 'CC0', attributionRequired: false },
  metadata: { title: id, categories: ['nature'], tags: [] },
});

function favoritesValue(ids) {
  const map = Object.fromEntries(ids.map(id => [id, wallpaper(id)]));
  return {
    favoriteIds: ids,
    collections: [],
    savedWallpapersMap: map,
    getSavedWallpaperById: id => map[id] || null,
    isReady: true,
  };
}

// Stands in for the Settings panel controls: mounting/unmounting
// it simulates expanding/collapsing the section.
let syncApi = null;
function PanelStub() {
  syncApi = useAutomationSync();
  return null;
}
function Capture() {
  syncApi = useAutomationSync();
  return null;
}

async function renderTree(ids, panelMounted = true) {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <FavoritesContext.Provider value={favoritesValue(ids)}>
        <AutomationSyncProvider>
          <Capture />
          {panelMounted ? <PanelStub /> : null}
        </AutomationSyncProvider>
      </FavoritesContext.Provider>,
    );
  });
  return renderer;
}

async function updateTree(renderer, ids, panelMounted) {
  await ReactTestRenderer.act(async () => {
    renderer.update(
      <FavoritesContext.Provider value={favoritesValue(ids)}>
        <AutomationSyncProvider>
          <Capture />
          {panelMounted ? <PanelStub /> : null}
        </AutomationSyncProvider>
      </FavoritesContext.Provider>,
    );
  });
}

const advance = async ms => {
  await ReactTestRenderer.act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

describe('WS62 automation sync survives panel collapse', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    syncApi = null;
    subscribeVaultManifest.mockImplementation(() => () => {});
    loadAutomationResult.mockImplementation(async () => ({
      config: { ...mockConfig },
      status: 'ready',
      error: null,
    }));
    fetchDiscoverWallpapers.mockImplementation(async () => ({
      items: [],
      isOfflineFallback: false,
      fetchFailed: false,
    }));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('favourites change while collapsed syncs after debounce', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();

    await updateTree(renderer, ['a', 'b'], false);
    await advance(700);

    expect(syncAutomation).toHaveBeenCalled();
    const context = syncAutomation.mock.calls.at(-1)[1];
    expect(context.favoriteWallpapers.map(w => w.id)).toEqual(['a', 'b']);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('collapse before the 600ms debounce does not cancel sync', async () => {
    const renderer = await renderTree(['a'], true);
    await advance(700);
    syncAutomation.mockClear();

    await updateTree(renderer, ['a', 'b'], true);
    // Collapse (unmount panel) before the debounce fires.
    await updateTree(renderer, ['a', 'b'], false);
    await advance(700);

    expect(syncAutomation).toHaveBeenCalled();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('vault manifest change while collapsed syncs', async () => {
    let manifestListener;
    subscribeVaultManifest.mockImplementation(listener => {
      manifestListener = listener;
      return () => {};
    });
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();

    await ReactTestRenderer.act(async () => {
      manifestListener({
        a: { path: '/vault/a.jpg', fileUri: 'file:///vault/a.jpg' },
      });
    });
    await advance(700);

    expect(syncAutomation).toHaveBeenCalled();
    const context = syncAutomation.mock.calls.at(-1)[1];
    expect(context.vaultManifest.a.fileUri).toBe('file:///vault/a.jpg');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('category snapshot resolving after collapse still syncs', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: { ...mockConfig, sourceType: 'category' },
      status: 'ready',
      error: null,
    });
    let resolveFetch;
    fetchDiscoverWallpapers.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve;
        }),
    );
    const renderer = await renderTree(['a'], true);
    // Collapse while the category fetch is in flight.
    await updateTree(renderer, ['a'], false);
    syncAutomation.mockClear();

    await ReactTestRenderer.act(async () => {
      resolveFetch({
        items: [wallpaper('cat1')],
        isOfflineFallback: false,
        fetchFailed: false,
      });
    });
    await advance(700);

    expect(syncAutomation).toHaveBeenCalled();
    const context = syncAutomation.mock.calls.at(-1)[1];
    expect(context.categoryWallpapers.map(w => w.id)).toEqual(['cat1']);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS72: cold-start empty snapshot / readiness / last-good ---
  const categoryConfig = (overrides = {}) => ({
    ...mockConfig,
    sourceType: 'category',
    ...overrides,
  });
  const loadCategory = (overrides = {}) =>
    loadAutomationResult.mockResolvedValueOnce({
      config: categoryConfig(overrides),
      status: 'ready',
      error: null,
    });
  const okFetch = ids => ({
    items: ids.map(wallpaper),
    isOfflineFallback: false,
    fetchFailed: false,
  });

  test('WS72 slow category fetch (>600ms) never pushes empty snapshot', async () => {
    loadCategory();
    let resolveFetch;
    fetchDiscoverWallpapers.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve;
        }),
    );
    const renderer = await renderTree(['a'], false);
    await advance(5000);
    expect(syncAutomation).not.toHaveBeenCalled();
    expect(syncApi.categorySnapshotStatus).toBe('pending');

    await ReactTestRenderer.act(async () => resolveFetch(okFetch(['cat1'])));
    await advance(700);
    expect(syncAutomation).toHaveBeenCalled();
    expect(
      syncAutomation.mock.calls.at(-1)[1].categoryWallpapers.map(w => w.id),
    ).toEqual(['cat1']);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS72 failed cold fetch preserves native payload; refresh retries', async () => {
    loadCategory();
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer = await renderTree(['a'], false);
    await advance(5000);
    expect(syncAutomation).not.toHaveBeenCalled();
    expect(syncApi.categorySnapshotStatus).toBe('failed');

    // Refresh: re-applying the category config retries the fetch.
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['cat2']));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    await advance(700);
    expect(syncAutomation).toHaveBeenCalled();
    expect(
      syncAutomation.mock.calls.at(-1)[1].categoryWallpapers.map(w => w.id),
    ).toEqual(['cat2']);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS72 category switch never reuses previous category items', async () => {
    loadCategory();
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['nature1']));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(syncAutomation).toHaveBeenCalled();
    syncAutomation.mockClear();

    let resolveSpace;
    fetchDiscoverWallpapers.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveSpace = resolve;
        }),
    );
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ category: 'space' }));
    });
    await advance(5000);
    // No empty push, and no nature items under the space config.
    expect(syncAutomation).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => resolveSpace(okFetch(['space1'])));
    await advance(700);
    expect(syncAutomation).toHaveBeenCalled();
    const [cfg, ctx] = syncAutomation.mock.calls.at(-1);
    expect(cfg.category).toBe('space');
    expect(ctx.categoryWallpapers.map(w => w.id)).toEqual(['space1']);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS72 disable during in-flight fetch is not undone by resolution', async () => {
    loadCategory();
    let resolveFetch;
    fetchDiscoverWallpapers.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve;
        }),
    );
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ enabled: false }));
    });
    expect(syncAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
      expect.anything(),
    );
    syncAutomation.mockClear();
    await ReactTestRenderer.act(async () => resolveFetch(okFetch(['cat1'])));
    await advance(5000);
    expect(syncAutomation).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS72 failed refresh keeps last-good category list', async () => {
    loadCategory();
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['cat1']));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    // Switch away and back with a failing fetch: last-good wins.
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, sourceType: 'favourites' });
    });
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    syncAutomation.mockClear();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    await advance(2000);
    expect(syncApi.categorySnapshotStatus).toBe('failed');
    const categoryCalls = syncAutomation.mock.calls.filter(
      ([cfg]) => cfg.sourceType === 'category',
    );
    expect(categoryCalls.length).toBeGreaterThan(0);
    for (const [, ctx] of categoryCalls) {
      expect(ctx.categoryWallpapers.map(w => w.id)).toEqual(['cat1']);
    }
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS71 vault mutation final payload retains category candidates', async () => {
    loadCategory();
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['cat1', 'cat2']));
    syncVault.mockResolvedValueOnce({
      manifest: { a: { path: '/vault/a.jpg', fileUri: 'file:///vault/a.jpg' } },
      downloaded: 1,
      failed: [],
      pruned: 0,
      pruneFailed: 0,
    });
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <FavoritesContext.Provider value={favoritesValue(['a'])}>
            <AutomationSyncProvider>
              <Capture />
              <VaultPanel />
            </AutomationSyncProvider>
          </FavoritesContext.Provider>
        </ThemeProvider>,
      );
    });
    await advance(700);
    syncAutomation.mockClear();
    const download = renderer.root
      .findAllByProps({
        accessibilityLabel: 'Download favourites for offline use',
      })
      .find(node => node.props.onPress);
    expect(download).toBeTruthy();
    await ReactTestRenderer.act(async () => {
      download.props.onPress();
    });
    await advance(700);
    expect(syncVault).toHaveBeenCalled();
    expect(syncAutomation).toHaveBeenCalled();
    const finalContext = syncAutomation.mock.calls.at(-1)[1];
    expect(finalContext.categoryWallpapers.map(w => w.id)).toEqual([
      'cat1',
      'cat2',
    ]);
    expect(finalContext.vaultManifest.a.fileUri).toBe('file:///vault/a.jpg');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS76 hydration ---
  test('WS76 controls/persist blocked until hydration completes', async () => {
    let resolveLoad;
    loadAutomationResult.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveLoad = resolve;
        }),
    );
    const renderer = await renderTree(['a'], false);
    expect(syncApi.loaded).toBe(false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    expect(saveAutomation).not.toHaveBeenCalled();
    expect(syncAutomation).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      resolveLoad({ config: { ...mockConfig }, status: 'ready', error: null });
    });
    expect(syncApi.loaded).toBe(true);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS76 read failure is explicit and never persists defaults', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: { ...mockConfig, enabled: false },
      status: 'failed',
      error: new Error('storage unavailable'),
    });
    const renderer = await renderTree(['a'], false);
    await advance(2000);
    expect(syncApi.loaded).toBe(false);
    expect(syncApi.loadError).toMatch(/Could not load auto-rotation/);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: true });
    });
    expect(saveAutomation).not.toHaveBeenCalled();
    expect(syncAutomation).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
