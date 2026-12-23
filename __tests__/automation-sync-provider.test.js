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
  cancelAutomation,
  loadAutomationResult,
  loadAutomationSuspended,
  loadCategoryLastGood,
  rotateNow,
  saveAutomation,
  saveAutomationSuspended,
  saveCategoryLastGood,
  syncAutomation,
} from '../src/services/automationService';
import {
  subscribeVaultManifest,
  syncVault,
} from '../src/services/vaultService';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { VaultPanel } from '../src/features/vault/components/VaultPanel';
import { fetchDiscoverWallpapers } from '../src/services/wallpaperApi';
import { AppState } from 'react-native';
import { formatAutomationStatus } from '../src/features/automation/automationStatus';
import { normalizeAutomation } from '../src/utils/automation';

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

// Stateful native-scheduler stand-in (WS80): syncAutomation
// installs/cancels exactly like the real service, and
// cancelAutomation suspends periodic work without touching
// saved prefs. Tests assert what native would execute.
const mockScheduler = { installed: null, cancels: 0 };
jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => ({ ...mockConfig })),
  loadAutomationResult: jest.fn(async () => ({
    config: { ...mockConfig },
    status: 'ready',
    error: null,
  })),
  saveAutomation: jest.fn(async config => config),
  syncAutomation: jest.fn(async (config, context) => {
    // WS85: reproduce real validation/install semantics.
    const {
      buildAutomationPayload,
      validateAutomation,
    } = require('../src/utils/automation');
    const { API_BASE_URL } = require('../src/config/api');
    const payload = buildAutomationPayload(config, {
      ...context,
      apiBaseUrl: API_BASE_URL,
    });
    const validation = validateAutomation(config, payload);
    if (config.enabled && validation.valid) {
      mockScheduler.installed = { config, payload };
      return { config, payload, validation, synced: true };
    }
    mockScheduler.installed = null;
    mockScheduler.cancels += 1;
    return {
      config,
      payload,
      validation,
      synced: false,
      reason: config.enabled ? 'invalid' : 'disabled',
    };
  }),
  cancelAutomation: jest.fn(async () => {
    mockScheduler.installed = null;
    mockScheduler.cancels += 1;
    return { cancelled: true };
  }),
  loadCategoryLastGood: jest.fn(async () => ({})),
  loadAutomationSuspended: jest.fn(async () => null),
  saveAutomationSuspended: jest.fn(async () => {}),
  saveCategoryLastGood: jest.fn(async () => ({})),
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
    mockScheduler.installed = null;
    mockScheduler.cancels = 0;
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
    // Claude minor: finish message sits in a polite live region
    // so TalkBack announces vault completion.
    const liveRegions = renderer.root.findAllByProps({
      accessibilityLiveRegion: 'polite',
    });
    expect(liveRegions.length).toBeGreaterThan(0);
    const liveText = liveRegions
      .flatMap(node =>
        node.findAll(child => typeof child.props?.children === 'string'),
      )
      .map(node => node.props.children)
      .join(' ');
    expect(liveText).toMatch(/Downloaded 1/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });


  // --- WS80: incompatible change while pending/failed suspends native ---
  const deferredFetch = () => {
    let resolve;
    let reject;
    fetchDiscoverWallpapers.mockImplementationOnce(
      () =>
        new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        }),
    );
    return {
      resolve: value => resolve(value),
      reject: error => reject(error),
    };
  };

  test('WS80 favourites -> failing category suspends, recovery installs requested', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');

    const pending = deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    // Obsolete favourites schedule cancelled immediately; saved
    // prefs carry the requested config; explicit pending state.
    expect(cancelAutomation).toHaveBeenCalled();
    expect(mockScheduler.installed).toBeNull();
    expect(saveAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'category', enabled: true }),
    );
    expect(syncApi.syncState).toEqual({
      status: 'pending',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });

    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });
    expect(syncApi.message).toMatch(/previous schedule stays paused/);
    expect(mockScheduler.installed).toBeNull();

    // Recovery: re-applying retries; success installs requested
    // config and reconciles the message (WS82).
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['cat9']));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('category');
    expect(mockScheduler.installed.payload.snapshotUrls).toEqual([
      'https://example.org/cat9-full.jpg',
    ]);
    expect(syncApi.syncState).toEqual({
      status: 'synced',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });
    expect(syncApi.message).toMatch(/Auto-rotation synced/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 category A -> failing B suspends A, recovery installs B', async () => {
    loadCategory();
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['nature1']));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.category).toBe('nature');

    const pending = deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ category: 'space' }));
    });
    expect(mockScheduler.installed).toBeNull();
    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(mockScheduler.installed).toBeNull();

    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['space1']));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ category: 'space' }));
    });
    await advance(700);
    expect(mockScheduler.installed.config.category).toBe('space');
    expect(mockScheduler.installed.payload.snapshotUrls).toEqual([
      'https://example.org/space1-full.jpg',
    ]);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 target both -> home-only while pending suspends and installs home', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    // Cold start, same saved config: native preserved, not suspended.
    expect(cancelAutomation).not.toHaveBeenCalled();
    expect(syncApi.syncState).toEqual({
      status: 'pending',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });

    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ target: 'home' }));
    });
    expect(cancelAutomation).toHaveBeenCalled();
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);

    await ReactTestRenderer.act(async () => pending.resolve(okFetch(['cat1'])));
    await advance(700);
    expect(mockScheduler.installed.config.target).toBe('home');
    expect(syncApi.syncState.status).toBe('synced');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 wifi/charging constraint change while pending suspends', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(
        categoryConfig({ wifiOnly: true, chargingOnly: true }),
      );
    });
    expect(cancelAutomation).toHaveBeenCalled();
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState).toEqual({
      status: 'pending',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });

    await ReactTestRenderer.act(async () => pending.resolve(okFetch(['cat1'])));
    await advance(700);
    expect(mockScheduler.installed.config).toMatchObject({
      wifiOnly: true,
      chargingOnly: true,
    });
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 first enable with failing category suspends and stays pending', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: { ...mockConfig, enabled: false },
      status: 'ready',
      error: null,
    });
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).toBeNull();

    const pending = deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ enabled: true }));
    });
    expect(cancelAutomation).toHaveBeenCalled();
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });
    expect(mockScheduler.installed).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 same-config refresh preserves native while pending/failed', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    // Cold start with the saved config: preserved, not suspended.
    expect(cancelAutomation).not.toHaveBeenCalled();
    expect(syncApi.syncState).toEqual({
      status: 'pending',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });

    // Re-applying the exact same config is a refresh, not an
    // incompatible change: native keeps executing this config.
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    expect(cancelAutomation).not.toHaveBeenCalled();
    expect(syncApi.syncState.nativeSuspended).toBe(false);

    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(cancelAutomation).not.toHaveBeenCalled();
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });
    expect(syncApi.message).toMatch(/keeping the previous rotation list/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 disable cancels immediately even while fetch pending', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ enabled: false }));
    });
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState).toEqual({
      status: 'disabled',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });
    expect(syncApi.message).toMatch(/Auto-rotation is off/);
    await ReactTestRenderer.act(async () => pending.resolve(okFetch(['cat1'])));
    await advance(2000);
    expect(mockScheduler.installed).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 persisted last-good installs offline settings after restart', async () => {
    loadCategory();
    loadCategoryLastGood.mockResolvedValueOnce({
      'nature|all': [wallpaper('saved1')],
    });
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('category');
    expect(mockScheduler.installed.payload.snapshotUrls).toEqual([
      'https://example.org/saved1-full.jpg',
    ]);
    expect(cancelAutomation).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS80 successful fetch persists last-good for offline restart', async () => {
    loadCategory();
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['cat7']));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(saveCategoryLastGood).toHaveBeenCalledWith(
      expect.objectContaining({
        'nature|all': [expect.objectContaining({ id: 'cat7' })],
      }),
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS81 Rotate Now readiness regardless of enabled ---
  test('WS81 Rotate Now blocked while category pending even when disabled', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: categoryConfig({ enabled: false }),
      status: 'ready',
      error: null,
    });
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.handleRotateNow();
    });
    expect(rotateNow).not.toHaveBeenCalled();
    expect(syncApi.message).toMatch(/still loading/);

    await ReactTestRenderer.act(async () => pending.resolve(okFetch(['cat1'])));
    await ReactTestRenderer.act(async () => {
      await syncApi.handleRotateNow();
    });
    expect(rotateNow).toHaveBeenCalled();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS81 Rotate Now blocked on failed category even when disabled', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: categoryConfig({ enabled: false }),
      status: 'ready',
      error: null,
    });
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer = await renderTree(['a'], false);
    await advance(100);
    expect(syncApi.categorySnapshotStatus).toBe('failed');
    fetchDiscoverWallpapers.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    await ReactTestRenderer.act(async () => {
      await syncApi.handleRotateNow();
    });
    expect(rotateNow).not.toHaveBeenCalled();
    expect(syncApi.message).toMatch(/Could not load category/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });


  // --- WS84 transactional cancellation ---
  const captureForeground = () => {
    let handler;
    const spy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((event, cb) => {
        if (event === 'change') handler = cb;
        return { remove: jest.fn() };
      });
    return {
      spy,
      foreground: async () => {
        await ReactTestRenderer.act(async () => {
          handler?.('active');
        });
        await advance(50);
      },
    };
  };

  test('WS84 cancel rejection preserves installed, unconfirmed, foreground retry succeeds', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    // Not confirmed: installed preserved, explicit unconfirmed.
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: false,
      cancellationUnconfirmed: true,
    });
    expect(syncApi.message).toMatch(/Could not confirm the previous schedule paused/);
    expect(saveAutomationSuspended).not.toHaveBeenCalledWith(
      expect.any(String),
    );

    deferredFetch(); // foreground fetch retry stays pending
    await fg.foreground();
    expect(cancelAutomation.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(saveAutomationSuspended).toHaveBeenCalledWith(expect.any(String));
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS84 cancelled:false preserves installed and stays retry-eligible while unavailable', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    cancelAutomation.mockResolvedValue({ cancelled: false });
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.syncState.nativeSuspended).toBe(false);

    deferredFetch();
    await fg.foreground();
    // Still unavailable: still unconfirmed, still retry-eligible.
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    cancelAutomation.mockImplementation(async () => {
      mockScheduler.installed = null;
      mockScheduler.cancels += 1;
      return { cancelled: true };
    });
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS84 disable failure is explicit and foreground retry confirms off', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    syncAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.message).toMatch(/could not confirm the previous schedule stopped/);
    expect(mockScheduler.installed).not.toBeNull();

    await fg.foreground();
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState).toEqual({
      status: 'disabled',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS85 invalid empty-favourites payload never promoted via dedupe on foreground', async () => {
    const fg = captureForeground();
    const renderer = await renderTree([], false);
    await advance(700);
    expect(syncAutomation).toHaveBeenCalled();
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.status).toBe('failed');
    const callsBefore = syncAutomation.mock.calls.length;
    await fg.foreground();
    await advance(700);
    // Retried, still invalid — never reconciled as synced.
    expect(syncAutomation.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(syncApi.syncState.status).toBe('failed');
    expect(mockScheduler.installed).toBeNull();
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS86 markFailed reads latest config ---
  test('WS86 disable during fetch then rejection keeps disabled state', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ enabled: false }));
    });
    expect(syncApi.syncState.status).toBe('disabled');
    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(syncApi.syncState.status).toBe('disabled');
    expect(syncApi.message).toMatch(/Auto-rotation is off/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS86 target change during fetch then rejection reports paused', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ target: 'home' }));
    });
    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });
    expect(syncApi.message).toMatch(/previous schedule stays paused/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS86 constraint change during fetch then rejection reports paused', async () => {
    loadCategory();
    const pending = deferredFetch();
    const renderer = await renderTree(['a'], false);
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig({ wifiOnly: true }));
    });
    await ReactTestRenderer.act(async () =>
      pending.reject(new Error('offline')),
    );
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(syncApi.message).toMatch(/previous schedule stays paused/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('suspended state persists across restart for same saved config', async () => {
    const { enabled, ...rest } = normalizeAutomation(categoryConfig());
    loadAutomationSuspended.mockResolvedValueOnce(JSON.stringify(rest));
    loadCategory();
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(cancelAutomation).not.toHaveBeenCalled();
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });
    expect(syncApi.message).toMatch(/previous schedule stays paused/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS87 shared formatter covers suspended/paused/unconfirmed', () => {
    const cfg = categoryConfig();
    expect(
      formatAutomationStatus({
        config: cfg,
        syncState: { status: 'failed', nativeSuspended: true },
      }),
    ).toMatch(/Previous schedule paused/);
    expect(
      formatAutomationStatus({
        config: cfg,
        syncState: {
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        },
      }),
    ).toMatch(/could not confirm the previous schedule paused/);
    expect(
      formatAutomationStatus({
        config: { ...cfg, enabled: false },
        syncState: { status: 'failed', cancellationUnconfirmed: true },
        prefix: true,
      }),
    ).toMatch(/could not confirm the previous schedule stopped/);
    expect(
      formatAutomationStatus({
        config: cfg,
        syncState: { status: 'pending', nativeSuspended: false },
        prefix: true,
      }),
    ).toMatch(/Auto-rotation on/);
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
