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
import { syncAutomation } from '../src/services/automationService';
import { subscribeVaultManifest } from '../src/services/vaultService';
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
  subscribeVaultManifest: jest.fn(() => () => {}),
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
function PanelStub() {
  useAutomationSync();
  return null;
}

async function renderTree(ids, panelMounted = true) {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <FavoritesContext.Provider value={favoritesValue(ids)}>
        <AutomationSyncProvider>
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
    subscribeVaultManifest.mockImplementation(() => () => {});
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
    const { loadAutomation } = require('../src/services/automationService');
    loadAutomation.mockResolvedValueOnce({
      ...mockConfig,
      sourceType: 'category',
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
});
