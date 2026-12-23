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
  loadAutomationPendingCancellation,
  loadAutomationResult,
  loadAutomationSuspended,
  loadCategoryLastGood,
  rotateNow,
  saveAutomation,
  saveAutomationPendingCancellation,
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
import { AccessibilityInfo, AppState } from 'react-native';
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
// WS90 persisted pending-cancellation marker stand-in.
const mockPendingCancellation = { marker: null };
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
  loadAutomationPendingCancellation: jest.fn(
    async () => mockPendingCancellation.marker,
  ),
  saveAutomationPendingCancellation: jest.fn(async marker => {
    mockPendingCancellation.marker = marker;
  }),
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

function favoritesValue(ids, collections = []) {
  const map = Object.fromEntries(ids.map(id => [id, wallpaper(id)]));
  return {
    favoriteIds: ids,
    collections,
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

async function renderTree(ids, panelMounted = true, collections = []) {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <FavoritesContext.Provider value={favoritesValue(ids, collections)}>
        <AutomationSyncProvider>
          <Capture />
          {panelMounted ? <PanelStub /> : null}
        </AutomationSyncProvider>
      </FavoritesContext.Provider>,
    );
  });
  return renderer;
}

async function updateTree(renderer, ids, panelMounted, collections = []) {
  await ReactTestRenderer.act(async () => {
    renderer.update(
      <FavoritesContext.Provider value={favoritesValue(ids, collections)}>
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
    mockPendingCancellation.marker = null;
    loadAutomationPendingCancellation.mockImplementation(
      async () => mockPendingCancellation.marker,
    );
    saveAutomationPendingCancellation.mockImplementation(async marker => {
      mockPendingCancellation.marker = marker;
    });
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
    const announceSpy = jest.spyOn(
      AccessibilityInfo,
      'announceForAccessibility',
    );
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
    // Single AccessibilityInfo announcement on finish — no live
    // regions (the old panel + hidden Settings regions could
    // double-announce expanded and stay silent collapsed).
    expect(announceSpy).toHaveBeenCalledTimes(1);
    expect(announceSpy).toHaveBeenCalledWith(
      expect.stringMatching(/Downloaded 1/),
    );
    expect(
      renderer.root.findAllByProps({ accessibilityLiveRegion: 'polite' }),
    ).toHaveLength(0);
    announceSpy.mockRestore();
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

  // --- WS88: native failure is explicit and retry-eligible ---
  test('WS88 native schedule failure retries on foreground and installs', async () => {
    const fg = captureForeground();
    syncAutomation.mockRejectedValueOnce(new Error('WorkManager failed'));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.status).toBe('failed');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(syncApi.message).toMatch(/Could not sync auto-rotation yet/);

    await fg.foreground();
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.syncState.status).toBe('synced');
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS89: confirmed cancellation invalidates both signatures ---
  test('WS89 removing sole favourite then restoring it reinstalls identical payload', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.payload.snapshotUrls).toEqual([
      'https://example.org/a-full.jpg',
    ]);

    await updateTree(renderer, [], false);
    await advance(700);
    // Invalid config: native schedule confirmed-cancelled.
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);

    await updateTree(renderer, ['a'], false);
    await advance(700);
    // Identical payload must reinstall, not dedupe against the
    // cancelled schedule's signature.
    expect(mockScheduler.installed).not.toBeNull();
    expect(mockScheduler.installed.payload.snapshotUrls).toEqual([
      'https://example.org/a-full.jpg',
    ]);
    expect(syncApi.syncState.status).toBe('synced');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS89 emptying then restoring a collection reinstalls identical payload', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: { ...mockConfig, sourceType: 'collection', collectionId: 'c1' },
      status: 'ready',
      error: null,
    });
    const withItem = [{ id: 'c1', wallpaperIds: ['a'] }];
    const renderer = await renderTree(['a'], false, withItem);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('collection');

    await updateTree(renderer, ['a'], false, [
      { id: 'c1', wallpaperIds: [] },
    ]);
    await advance(700);
    expect(mockScheduler.installed).toBeNull();

    await updateTree(renderer, ['a'], false, withItem);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    expect(mockScheduler.installed.config.sourceType).toBe('collection');
    expect(syncApi.syncState.status).toBe('synced');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS90: pending-cancellation marker across restart ---
  test('WS90 disable failure persists marker before attempt; remount retries and clears', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    syncAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    // Marker persisted before the cancel attempt, kept on failure.
    expect(mockPendingCancellation.marker).toEqual({
      signature: expect.any(String),
      enabled: false,
    });
    const markerOrder =
      saveAutomationPendingCancellation.mock.invocationCallOrder.at(-1);
    const syncOrder = syncAutomation.mock.invocationCallOrder.at(-1);
    expect(markerOrder).toBeLessThan(syncOrder);
    await ReactTestRenderer.act(async () => renderer.unmount());

    // Restart with the saved disabled config + surviving marker:
    // hydration restores unconfirmed and retries the cancel.
    loadAutomationResult.mockResolvedValueOnce({
      config: { ...mockConfig, enabled: false },
      status: 'ready',
      error: null,
    });
    const renderer2 = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState).toEqual({
      status: 'disabled',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer2.unmount());
  });

  test('WS90 incompatible-change cancel failure survives restart and re-suspends', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(mockPendingCancellation.marker.enabled).toBe(true);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    await ReactTestRenderer.act(async () => renderer.unmount());

    loadCategory();
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer2 = await renderTree(['a'], false);
    await advance(700);
    // Hydration retry confirmed the suspension; old favourites
    // schedule no longer executes, marker cleared.
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer2.unmount());
  });

  test('WS90 confirmed suspension survives restart with no marker or re-cancel', async () => {
    const { enabled, ...rest } = normalizeAutomation(categoryConfig());
    loadAutomationSuspended.mockResolvedValueOnce(JSON.stringify(rest));
    loadCategory();
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(cancelAutomation).not.toHaveBeenCalled();
    expect(mockPendingCancellation.marker).toBeNull();
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: true,
      cancellationUnconfirmed: false,
    });
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS90 recovery install clears a restored pending marker', async () => {
    const { enabled, ...rest } = normalizeAutomation(categoryConfig());
    mockPendingCancellation.marker = {
      signature: JSON.stringify(rest),
      enabled: true,
    };
    loadCategory();
    fetchDiscoverWallpapers.mockResolvedValueOnce(okFetch(['cat1']));
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('category');
    expect(syncApi.syncState.status).toBe('synced');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS91: formatter names the specific failure ---
  test('WS91 formatter distinguishes invalid favourites/collection from category load', () => {
    const suspendedFailed = { status: 'failed', nativeSuspended: true };
    expect(
      formatAutomationStatus({
        config: { ...mockConfig, sourceType: 'favourites' },
        syncState: suspendedFailed,
      }),
    ).toMatch(/add at least one favourite/);
    expect(
      formatAutomationStatus({
        config: { ...mockConfig, sourceType: 'collection', collectionId: 'c1' },
        syncState: suspendedFailed,
      }),
    ).toMatch(/collection has no wallpapers/);
    expect(
      formatAutomationStatus({
        config: categoryConfig(),
        syncState: suspendedFailed,
      }),
    ).toMatch(/could not load category wallpapers/);
    // Validation error wins over the generic source copy.
    expect(
      formatAutomationStatus({
        config: { ...mockConfig, sourceType: 'favourites', provider: 'nasa' },
        syncState: suspendedFailed,
        validation: {
          valid: false,
          errors: ['No favourites from NASA to rotate from.'],
        },
      }),
    ).toMatch(/No favourites from NASA/);
    // Native sync failure for a local source never claims the
    // previous category list is being kept.
    const localFailed = formatAutomationStatus({
      config: { ...mockConfig, sourceType: 'favourites' },
      syncState: { status: 'failed', nativeSuspended: false },
    });
    expect(localFailed).toMatch(/Could not sync yet/);
    expect(localFailed).not.toMatch(/previous rotation list/);
  });

  // --- WS93: native-unavailable disable/invalid confirms nothing ---
  const nativeUnavailable = (config, validation) => ({
    config,
    payload: {},
    validation:
      validation || { valid: true, errors: [], warnings: [] },
    synced: false,
    reason: 'native-unavailable',
  });

  test('WS93 native-unavailable disable keeps marker, never shows off; remount retry survives, confirmed retry clears', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    const disabled = { ...mockConfig, enabled: false };
    syncAutomation.mockResolvedValueOnce(nativeUnavailable(disabled));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(disabled);
    });
    // Nothing reached native: schedule still installed, marker
    // kept, explicit unconfirmed — not "off".
    expect(mockScheduler.installed).not.toBeNull();
    expect(mockPendingCancellation.marker).toEqual({
      signature: expect.any(String),
      enabled: false,
    });
    expect(syncApi.syncState).toEqual({
      status: 'failed',
      nativeSuspended: false,
      cancellationUnconfirmed: true,
    });
    expect(syncApi.message).toMatch(
      /could not confirm the previous schedule stopped/,
    );
    expect(syncApi.message).not.toBe('Auto-rotation is off.');
    await ReactTestRenderer.act(async () => renderer.unmount());

    // Remount retry still native-unavailable: marker survives the
    // hydration retry instead of being cleared into "off".
    loadAutomationResult.mockResolvedValueOnce({
      config: disabled,
      status: 'ready',
      error: null,
    });
    syncAutomation.mockResolvedValueOnce(nativeUnavailable(disabled));
    const renderer2 = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    expect(mockPendingCancellation.marker).not.toBeNull();
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.syncState.status).not.toBe('disabled');

    // Native back: foreground retry confirms the cancellation,
    // only then does the marker clear and state become off.
    await fg.foreground();
    await advance(700);
    expect(mockScheduler.installed).toBeNull();
    expect(mockPendingCancellation.marker).toBeNull();
    expect(syncApi.syncState).toEqual({
      status: 'disabled',
      nativeSuspended: false,
      cancellationUnconfirmed: false,
    });
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer2.unmount());
  });

  test('WS93 native-unavailable invalid config keeps marker and unconfirmed state', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    const invalid = {
      ...mockConfig,
      sourceType: 'collection',
      collectionId: 'missing',
    };
    syncAutomation.mockResolvedValueOnce(
      nativeUnavailable(invalid, {
        valid: false,
        errors: ['That collection has no wallpapers yet.'],
        warnings: [],
      }),
    );
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(invalid);
    });
    expect(mockScheduler.installed).not.toBeNull();
    expect(mockPendingCancellation.marker).toEqual({
      signature: expect.any(String),
      enabled: true,
    });
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.syncState.nativeSuspended).toBe(false);
    expect(syncApi.message).toMatch(
      /Could not confirm the previous schedule stopped/,
    );
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS94: obligation persisted before incompatible config ---
  test('WS94 termination after incompatible config persisted, before cancel: marker-first, restart re-suspends', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    saveAutomation.mockClear();
    saveAutomationPendingCancellation.mockClear();
    deferredFetch();
    // Cancel never settles: process death after the config was
    // persisted, before cancellation could confirm. Every cancel
    // attempt hangs (applyConfig's and the debounced effect's),
    // as none can complete in a dead process.
    cancelAutomation.mockImplementation(() => new Promise(() => {}));
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig(categoryConfig());
    });
    await advance(50);
    // Config persisted, obligation persisted BEFORE it, old
    // schedule still installed at "death".
    expect(saveAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'category' }),
    );
    expect(mockPendingCancellation.marker).toEqual({
      signature: expect.any(String),
      enabled: true,
    });
    const markerOrder =
      saveAutomationPendingCancellation.mock.invocationCallOrder[0];
    const saveOrder = saveAutomation.mock.invocationCallOrder[0];
    expect(markerOrder).toBeLessThan(saveOrder);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    await ReactTestRenderer.act(async () => renderer.unmount());
    cancelAutomation.mockImplementation(async () => {
      mockScheduler.installed = null;
      mockScheduler.cancels += 1;
      return { cancelled: true };
    });

    // Restart with the persisted category config + marker: the
    // obligation is restored and the old schedule is suspended,
    // marker cleared only on that confirmation.
    loadCategory();
    fetchDiscoverWallpapers.mockRejectedValueOnce(new Error('offline'));
    const renderer2 = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer2.unmount());
  });
  // --- WS95: marker persistence failure is explicit ---
  test('WS95 marker rejects but cancel confirms: config durable only after cancel', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    saveAutomation.mockClear();
    cancelAutomation.mockClear();
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    // Cancel confirmed first, only then was the category config
    // saved; old schedule gone, explicit suspended state.
    expect(cancelAutomation).toHaveBeenCalledTimes(1);
    expect(
      cancelAutomation.mock.invocationCallOrder[0],
    ).toBeLessThan(saveAutomation.mock.invocationCallOrder[0]);
    expect(saveAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'category' }),
    );
    expect(syncApi.config.sourceType).toBe('category');
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS95 marker and cancel both fail: previous config preserved, restart consistent', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    saveAutomation.mockClear();
    syncAutomation.mockClear();
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    // Nothing durable changed: no save, no sync, in-memory and
    // native still on the previous config, failure explicit.
    expect(saveAutomation).not.toHaveBeenCalled();
    expect(syncAutomation).not.toHaveBeenCalled();
    expect(syncApi.config.sourceType).toBe('favourites');
    expect(syncApi.config.enabled).toBe(true);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.message).toMatch(/previous settings are kept/);
    await ReactTestRenderer.act(async () => renderer.unmount());

    // Restart loads the preserved config with no marker and the
    // matching schedule — no phantom category config.
    const renderer2 = await renderTree(['a'], false);
    await advance(700);
    expect(syncApi.config.sourceType).toBe('favourites');
    expect(mockPendingCancellation.marker).toBeNull();
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    await ReactTestRenderer.act(async () => renderer2.unmount());
  });

  test('WS95 transient marker failure retries requested config on foreground', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    expect(syncApi.config.sourceType).toBe('favourites');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);

    // Storage/native back: foreground applies the preserved
    // requested config, not the old one.
    await fg.foreground();
    await advance(700);
    expect(syncApi.config.sourceType).toBe('category');
    expect(saveAutomation).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'category' }),
    );
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.nativeSuspended).toBe(true);
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    expect(mockPendingCancellation.marker).toBeNull();
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS95 marker rejects, cancel confirms, replacement installs', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    cancelAutomation.mockClear();
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, intervalHours: 12 });
    });
    expect(cancelAutomation).toHaveBeenCalledTimes(1);
    expect(syncApi.config.intervalHours).toBe(12);
    expect(mockScheduler.installed.config.intervalHours).toBe(12);
    expect(syncApi.syncState.status).toBe('synced');
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS95 disable with marker+cancel failure keeps previous config until foreground', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    // Disabled config never became durable or in-memory.
    expect(syncAutomation).not.toHaveBeenCalled();
    expect(syncApi.config.enabled).toBe(true);
    expect(mockScheduler.installed).not.toBeNull();
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.message).toMatch(/previous settings are kept/);

    await fg.foreground();
    await advance(700);
    expect(syncApi.config.enabled).toBe(false);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.status).toBe('disabled');
    expect(mockPendingCancellation.marker).toBeNull();
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS95 invalid debounced sync with marker+cancel failure never saves, foreground confirms', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    await updateTree(renderer, [], false);
    await advance(700);
    // syncAutomation (which persists before cancelling) was not
    // called; old schedule explicit-unconfirmed, not silently on.
    expect(syncAutomation).not.toHaveBeenCalled();
    expect(mockScheduler.installed).not.toBeNull();
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.message).toMatch(/previous settings are kept/);

    await fg.foreground();
    await advance(700);
    expect(mockScheduler.installed).toBeNull();
    expect(mockPendingCancellation.marker).toBeNull();
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS96: native mutations are serialised ---
  test('WS96 deferred install completes before queued disable starts', async () => {
    let resolveSync;
    syncAutomation.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveSync = resolve;
        }),
    );
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(syncAutomation).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    await advance(50);
    // Disable has not started: no second sync, no marker write,
    // config not yet flipped.
    expect(syncAutomation).toHaveBeenCalledTimes(1);
    expect(saveAutomationPendingCancellation).not.toHaveBeenCalled();
    expect(syncApi.config.enabled).toBe(true);

    mockScheduler.installed = { config: mockConfig, payload: {} };
    await ReactTestRenderer.act(async () => {
      resolveSync({
        config: mockConfig,
        payload: {},
        validation: { valid: true, errors: [], warnings: [] },
        synced: true,
      });
    });
    await advance(50);
    expect(syncAutomation).toHaveBeenCalledTimes(2);
    expect(syncAutomation.mock.calls[1][0].enabled).toBe(false);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.status).toBe('disabled');
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS96 deferred suspend cancel cannot kill queued replacement install', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();
    let resolveCancel;
    cancelAutomation.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveCancel = resolve;
        }),
    );
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig(categoryConfig());
    });
    await advance(50);
    expect(cancelAutomation).toHaveBeenCalledTimes(1);
    expect(syncApi.config.sourceType).toBe('category');

    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig({ ...mockConfig });
    });
    await advance(50);
    // Replacement install waits behind the in-flight cancel.
    expect(syncAutomation).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      resolveCancel({ cancelled: true });
    });
    await advance(50);
    expect(syncAutomation).toHaveBeenCalledTimes(1);
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.syncState.status).toBe('synced');
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS96 deferred disable completion does not clear queued enable', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();
    let resolveSync;
    syncAutomation.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveSync = resolve;
        }),
    );
    const disabled = { ...mockConfig, enabled: false };
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig(disabled);
    });
    await advance(50);
    expect(syncAutomation).toHaveBeenCalledTimes(1);
    expect(mockPendingCancellation.marker.enabled).toBe(false);

    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig({ ...mockConfig, intervalHours: 12 });
    });
    await advance(50);
    expect(syncAutomation).toHaveBeenCalledTimes(1);
    expect(syncApi.config.enabled).toBe(false);
    expect(mockPendingCancellation.marker.enabled).toBe(false);

    mockScheduler.installed = null;
    await ReactTestRenderer.act(async () => {
      resolveSync({
        config: disabled,
        payload: {},
        validation: { valid: true, errors: [], warnings: [] },
        synced: false,
        reason: 'disabled',
      });
    });
    await advance(50);
    expect(syncAutomation).toHaveBeenCalledTimes(2);
    expect(mockScheduler.installed.config.intervalHours).toBe(12);
    expect(syncApi.syncState.status).toBe('synced');
    expect(mockPendingCancellation.marker).toBeNull();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS96 deferred rotate completes before queued disable', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    syncAutomation.mockClear();
    let resolveRotate;
    rotateNow.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveRotate = resolve;
        }),
    );
    await ReactTestRenderer.act(async () => {
      syncApi.handleRotateNow();
    });
    await advance(50);
    expect(rotateNow).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    await advance(50);
    expect(syncAutomation).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      resolveRotate({});
    });
    await advance(50);
    expect(syncAutomation).toHaveBeenCalledTimes(1);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.syncState.status).toBe('disabled');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS97: preserved request is an independent obligation ---
  test('WS97 pending request survives unrelated syncNow success, foreground retries it', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    deferredFetch();
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig(categoryConfig());
    });
    expect(syncApi.pendingRequestedConfig.sourceType).toBe('category');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);

    // Unrelated vault-style resync of the preserved old config
    // succeeds — it must not discharge the category request.
    await ReactTestRenderer.act(async () => {
      await syncApi.syncNow();
    });
    expect(mockScheduler.installed.config.sourceType).toBe('favourites');
    expect(syncApi.pendingRequestedConfig.sourceType).toBe('category');
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);
    expect(syncApi.message).toMatch(/previous settings are kept/);

    await fg.foreground();
    await advance(700);
    expect(syncApi.config.sourceType).toBe('category');
    expect(syncApi.pendingRequestedConfig).toBeNull();
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(false);
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS97 pending disable survives intervening favourite sync, foreground applies it', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    expect(syncApi.pendingRequestedConfig.enabled).toBe(false);

    // Favourite change debounced-syncs the still-enabled old
    // config successfully in the meantime.
    await updateTree(renderer, ['a', 'b'], false);
    await advance(700);
    expect(mockScheduler.installed).not.toBeNull();
    expect(syncApi.pendingRequestedConfig.enabled).toBe(false);
    expect(syncApi.syncState.cancellationUnconfirmed).toBe(true);

    await fg.foreground();
    await advance(700);
    expect(syncApi.config.enabled).toBe(false);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.pendingRequestedConfig).toBeNull();
    expect(syncApi.syncState.status).toBe('disabled');
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS98: queued debounced sync rebuilds at execution ---
  test('WS98 queued empty-favourites debounce rebuilds A-empty-A to final A payload', async () => {
    const renderer = await renderTree(['a'], false);
    await advance(700);
    expect(mockScheduler.installed.payload.snapshotUrls).toHaveLength(1);
    syncAutomation.mockClear();
    let resolveRotate;
    rotateNow.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveRotate = resolve;
        }),
    );
    await ReactTestRenderer.act(async () => {
      syncApi.handleRotateNow();
    });
    await advance(50);
    // Empty favourites debounce fires and queues behind rotate.
    await updateTree(renderer, [], false);
    await advance(700);
    expect(syncAutomation).not.toHaveBeenCalled();
    // Restored before the queued sync executes.
    await updateTree(renderer, ['a'], false);
    await ReactTestRenderer.act(async () => {
      resolveRotate({});
    });
    await advance(50);
    // Final native payload is A; the stale empty payload never
    // cancelled the schedule.
    expect(mockScheduler.installed).not.toBeNull();
    expect(
      mockScheduler.installed.payload.snapshotUrls[0],
    ).toMatch(/a-full/);
    const cancelled = syncAutomation.mock.calls.some(
      ([cfg, ctx]) => ctx.favoriteWallpapers.length === 0,
    );
    expect(cancelled).toBe(false);
    await advance(700);
    expect(mockScheduler.installed.payload.snapshotUrls).toHaveLength(1);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS98 queued collection debounce rebuilds to final collection payload', async () => {
    loadAutomationResult.mockResolvedValueOnce({
      config: {
        ...mockConfig,
        sourceType: 'collection',
        collectionId: 'c1',
      },
      status: 'ready',
      error: null,
    });
    const renderer = await renderTree(['a', 'b'], false, [
      { id: 'c1', wallpaperIds: ['a'] },
    ]);
    await advance(700);
    expect(mockScheduler.installed.payload.snapshotUrls[0]).toMatch(/a-full/);
    syncAutomation.mockClear();
    let resolveRotate;
    rotateNow.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveRotate = resolve;
        }),
    );
    await ReactTestRenderer.act(async () => {
      syncApi.handleRotateNow();
    });
    await advance(50);
    await updateTree(renderer, ['a', 'b'], false, [
      { id: 'c1', wallpaperIds: [] },
    ]);
    await advance(700);
    expect(syncAutomation).not.toHaveBeenCalled();
    await updateTree(renderer, ['a', 'b'], false, [
      { id: 'c1', wallpaperIds: ['b'] },
    ]);
    await ReactTestRenderer.act(async () => {
      resolveRotate({});
    });
    await advance(50);
    expect(mockScheduler.installed.payload.snapshotUrls).toHaveLength(1);
    expect(mockScheduler.installed.payload.snapshotUrls[0]).toMatch(/b-full/);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  // --- WS99: automatic retry never overrides newer explicit ---
  test('WS99 retained enable retry queued after explicit disable stands down', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, intervalHours: 12 });
    });
    expect(syncApi.pendingRequestedConfig.intervalHours).toBe(12);

    // Slow mutation occupies the queue; explicit disable queues
    // behind it, then foreground queues the older 12h retry
    // after the disable. Enqueue order must not resurrect 12h.
    let resolveRotate;
    rotateNow.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveRotate = resolve;
        }),
    );
    await ReactTestRenderer.act(async () => {
      syncApi.handleRotateNow();
    });
    await advance(50);
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    await fg.foreground();
    await fg.foreground();
    await ReactTestRenderer.act(async () => {
      resolveRotate({});
    });
    await advance(700);
    expect(syncApi.config.enabled).toBe(false);
    expect(mockScheduler.installed).toBeNull();
    expect(syncApi.pendingRequestedConfig).toBeNull();
    expect(syncApi.syncState.status).toBe('disabled');
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('WS99 retained disable retry queued after explicit enable stands down', async () => {
    const fg = captureForeground();
    const renderer = await renderTree(['a'], false);
    await advance(700);
    saveAutomationPendingCancellation.mockRejectedValueOnce(
      new Error('storage down'),
    );
    cancelAutomation.mockRejectedValueOnce(new Error('native down'));
    await ReactTestRenderer.act(async () => {
      await syncApi.applyConfig({ ...mockConfig, enabled: false });
    });
    expect(syncApi.pendingRequestedConfig.enabled).toBe(false);

    let resolveRotate;
    rotateNow.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveRotate = resolve;
        }),
    );
    await ReactTestRenderer.act(async () => {
      syncApi.handleRotateNow();
    });
    await advance(50);
    await ReactTestRenderer.act(async () => {
      syncApi.applyConfig({ ...mockConfig, intervalHours: 12 });
    });
    await fg.foreground();
    await ReactTestRenderer.act(async () => {
      resolveRotate({});
    });
    await advance(700);
    expect(syncApi.config.enabled).toBe(true);
    expect(syncApi.config.intervalHours).toBe(12);
    expect(mockScheduler.installed.config.intervalHours).toBe(12);
    expect(syncApi.pendingRequestedConfig).toBeNull();
    expect(syncApi.syncState.status).toBe('synced');
    fg.spy.mockRestore();
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

});
