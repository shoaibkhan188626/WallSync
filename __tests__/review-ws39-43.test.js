/**
 * WS39-43 frontend parts. P0 Unsplash download endpoint untouched.
 * (39) contract fixtures synced (backend-contract.test.js asserts
 *      classification vs every fixture, incl. 503 restart:false)
 * (40) cursor-store unavailable preserves cursor+hasMore for a
 *      same-cursor retry; expired/invalid still restart
 * (42) VaultPanel surfaces load failure as unavailable + retry,
 *      never as an empty vault
 * (43) refresh=1 signal through wallpaperApi, replace only
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { apiRequest } from '../src/services/apiClient';
import {
  fetchDiscoverWallpapers,
  fetchPhotographerWallpapers,
  searchRemoteWallpapers,
} from '../src/services/wallpaperApi';
import { usePaginatedFeed } from '../src/hooks/usePaginatedFeed';
import { cursorErrorFromCode } from '../src/utils/pagination';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { VaultPanel } from '../src/features/vault/components/VaultPanel';
import {
  loadVaultCleanup,
  loadVaultManifest,
} from '../src/services/vaultService';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));
jest.mock('../src/services/vaultService', () => ({
  loadVaultManifest: jest.fn(),
  loadVaultCleanup: jest.fn(async () => []),
  syncVault: jest.fn(),
  clearVault: jest.fn(),
}));
jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => ({ enabled: false })),
  syncAutomation: jest.fn(async () => {}),
}));

function harness(options) {
  const ref = {};
  function Probe() {
    ref.feed = usePaginatedFeed(options);
    return null;
  }
  act(() => {
    TestRenderer.create(<Probe />);
  });
  return ref;
}
const feedPage = (ids, extra = {}) => ({
  items: ids.map(id => ({ id })),
  meta: { hasMore: true },
  fetchFailed: false,
  isOfflineFallback: false,
  ...extra,
});
const load = (ref, args) =>
  act(async () => {
    await ref.feed.loadPage(args);
  });

describe('WS40 cursor retry preserve', () => {
  beforeEach(() => apiRequest.mockReset());

  test('hook: store-unavailable append result preserves grid/page/cursor/hasMore', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
    });
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage([], {
          fetchFailed: true,
          cursor: 'cur-1',
          nextCursor: 'cur-1',
          cursorError: cursorErrorFromCode('CURSOR_STORE_UNAVAILABLE'),
          warning: cursorErrorFromCode('CURSOR_STORE_UNAVAILABLE').message,
          meta: { hasMore: true, nextCursor: 'cur-1' },
        }),
    });
    expect(ref.feed.items.map(i => i.id)).toEqual(['a']);
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.cursorError).toMatchObject({
      code: 'CURSOR_UNAVAILABLE',
      restartRequired: false,
      preserveCursor: true,
    });
    expect(ref.feed.loadMoreError).toMatch(/Your place is kept/);
    // Same-cursor retry delivers and clears the error state.
    const sent = [];
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async (_p, { cursor }) => {
        sent.push(cursor);
        return feedPage(['b'], { meta: { hasMore: false } });
      },
    });
    expect(sent).toEqual(['cur-1']);
    expect(ref.feed.items.map(i => i.id)).toEqual(['a', 'b']);
    expect(ref.feed.cursorError).toBeNull();
  });

  test('hook: preserve result without echoed cursor falls back to stored cursor', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-9' } }),
    });
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage([], {
          fetchFailed: true,
          cursorError: cursorErrorFromCode('CURSOR_STORE_UNAVAILABLE'),
          meta: { hasMore: false },
        }),
    });
    expect(ref.feed.cursor).toBe('cur-9');
    expect(ref.feed.hasMore).toBe(true);
  });

  test('hook: expired/invalid append still clears cursor and ends walk', async () => {
    for (const code of ['CURSOR_EXPIRED', 'INVALID_CURSOR']) {
      const ref = harness();
      await load(ref, {
        fetchPage: async () =>
          feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
      });
      await load(ref, {
        targetPage: 2,
        replace: false,
        fetchPage: async () =>
          feedPage([], {
            fetchFailed: true,
            cursorError: cursorErrorFromCode(code),
            meta: { hasMore: false },
          }),
      });
      expect(ref.feed.cursor).toBeNull();
      expect(ref.feed.hasMore).toBe(false);
      expect(ref.feed.cursorError.restartRequired).toBe(true);
    }
  });

  test('api: photographer 503 store-unavailable preserves cursor+hasMore', async () => {
    const error = new Error('API request failed');
    error.status = 503;
    error.code = 'CURSOR_STORE_UNAVAILABLE';
    error.details = {
      recoverable: true,
      restart: false,
      retryable: true,
      action: 'retry',
    };
    apiRequest.mockRejectedValue(error);
    const r = await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
      page: 2,
      cursor: 'tok-7',
    });
    expect(r.cursor).toBe('tok-7');
    expect(r.hasMore).toBe(true);
    expect(r.meta.hasMore).toBe(true);
    expect(r.cursorError.restartRequired).toBe(false);
    expect(r.warning).toMatch(/Your place is kept/);
  });

  test('api: expired cursor still restarts (cursor cleared, hasMore false)', async () => {
    const error = new Error('API request failed');
    error.status = 400;
    error.code = 'CURSOR_EXPIRED';
    error.details = {
      recoverable: true,
      restart: true,
      retryable: false,
      action: 'restart-feed',
    };
    apiRequest.mockRejectedValue(error);
    const r = await fetchDiscoverWallpapers({ page: 2, cursor: 'tok-1' });
    expect(r.cursor).toBeNull();
    expect(r.meta.hasMore).toBe(false);
    expect(r.cursorError).toMatchObject({
      code: 'CURSOR_EXPIRED',
      restartRequired: true,
      retryable: false,
    });
    expect(r.isOfflineFallback).toBe(false);
  });
});

describe('WS43 refresh signal', () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 20, hasMore: false },
    });
  });
  const lastUrl = () => apiRequest.mock.calls[apiRequest.mock.calls.length - 1][0];

  test('discover: refresh=1 only when requested on replace', async () => {
    await fetchDiscoverWallpapers({});
    expect(lastUrl()).not.toContain('refresh=');
    await fetchDiscoverWallpapers({ refresh: true });
    expect(lastUrl()).toContain('refresh=1');
    // Append continuation never refreshes, even if asked.
    await fetchDiscoverWallpapers({
      page: 2,
      cursor: 'cur-1',
      refresh: true,
    });
    expect(lastUrl()).toContain('cursor=cur-1');
    expect(lastUrl()).not.toContain('refresh=');
  });

  test('search: refresh=1 only when requested on replace', async () => {
    await searchRemoteWallpapers({ query: 'lake' });
    expect(lastUrl()).not.toContain('refresh=');
    await searchRemoteWallpapers({ query: 'lake', refresh: true });
    expect(lastUrl()).toContain('refresh=1');
    await searchRemoteWallpapers({
      query: 'lake',
      page: 2,
      cursor: 'cur-2',
      refresh: true,
    });
    expect(lastUrl()).not.toContain('refresh=');
  });

  test('screens wire pull-to-refresh/retry-complete to refresh, appends do not', () => {
    const discover = fs.readFileSync(
      path.join(
        __dirname,
        '..',
        'src/features/discover/screens/DiscoverScreen.jsx',
      ),
      'utf8',
    );
    const search = fs.readFileSync(
      path.join(
        __dirname,
        '..',
        'src/features/search/screens/SearchScreen.jsx',
      ),
      'utf8',
    );
    // Discover: handleRefresh + handleRetry send refresh; the
    // append retry does not.
    expect(discover).toContain('refresh: refresh && replace');
    expect(discover.match(/refresh: true/g)).toHaveLength(2);
    expect(discover).toContain('onRefresh={handleRefresh}');
    // Search: pull-to-refresh + retry-complete/restart send
    // refresh; appends (replace:false) never carry it.
    expect(search).toContain('refresh: refresh && replace');
    expect(search).toContain('onRefresh={handleRefresh}');
    expect(search).toContain(
      'runSearch({ targetPage: 1, replace: true, refresh: true })',
    );
    for (const appendCall of search.match(/replace: false[^}]*}/g) || []) {
      expect(appendCall).not.toContain('refresh');
    }
  });
});

describe('WS42 vault unreadable', () => {
  beforeEach(() => {
    loadVaultManifest.mockReset();
    loadVaultCleanup.mockReset();
    loadVaultCleanup.mockResolvedValue([]);
  });

  async function renderVault() {
    let renderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <ThemeProvider>
          <FavoritesProvider>
            <VaultPanel />
          </FavoritesProvider>
        </ThemeProvider>,
      );
    });
    return renderer;
  }
  const texts = root =>
    root
      .findAll(node => typeof node.props?.children === 'string')
      .map(node => node.props.children);

  test('load failure surfaces unavailable + retry, not an empty vault; retry recovers', async () => {
    const failure = new Error(
      'Vault storage is temporarily unavailable — nothing was changed. Please retry.',
    );
    failure.code = 'VAULT_STORAGE_UNAVAILABLE';
    loadVaultManifest.mockRejectedValueOnce(failure);
    loadVaultManifest.mockResolvedValue({});

    const renderer = await renderVault();
    const root = renderer.root;
    expect(texts(root)).toContain('Offline vault unavailable');
    expect(
      texts(root).some(t => /0 of \d+ favourites available offline/.test(t)),
    ).toBe(false);

    const retry = root
      .findAllByProps({ accessibilityLabel: 'Retry loading offline vault' })
      .find(node => node.props.onPress);
    expect(retry).toBeTruthy();
    await act(async () => {
      retry.props.onPress();
    });
    expect(loadVaultManifest).toHaveBeenCalledTimes(2);
    expect(texts(root)).not.toContain('Offline vault unavailable');
    expect(
      texts(root).some(t => /favourites available offline/.test(t)),
    ).toBe(true);
    await act(async () => {
      renderer.unmount();
    });
  });

  test('WS53: cleanup journal load failure is unavailable + retry, not an empty journal; retry shows leftover', async () => {
    const failure = new Error(
      'Vault storage is temporarily unavailable — nothing was changed. Please retry.',
    );
    failure.code = 'VAULT_STORAGE_UNAVAILABLE';
    loadVaultManifest.mockResolvedValue({});
    loadVaultCleanup.mockRejectedValueOnce(failure);
    loadVaultCleanup.mockResolvedValue([
      { id: null, path: '/data/vault/a.jpg.backup', message: 'locked' },
    ]);

    const renderer = await renderVault();
    const root = renderer.root;
    // Not ready/empty: no stats line, no hidden-retry empty state.
    expect(texts(root)).toContain('Offline vault unavailable');
    expect(
      texts(root).some(t => /favourites available offline/.test(t)),
    ).toBe(false);
    expect(texts(root)).not.toContain('Retry vault cleanup');

    const retry = root
      .findAllByProps({ accessibilityLabel: 'Retry loading offline vault' })
      .find(node => node.props.onPress);
    expect(retry).toBeTruthy();
    await act(async () => {
      retry.props.onPress();
    });
    expect(loadVaultCleanup).toHaveBeenCalledTimes(2);
    expect(texts(root)).not.toContain('Offline vault unavailable');
    expect(
      texts(root).some(t => /1 leftover vault file/.test(t)),
    ).toBe(true);
    expect(texts(root)).toContain('Retry vault cleanup');
    await act(async () => {
      renderer.unmount();
    });
  });

  test('successful empty load still reads as an empty vault', async () => {
    loadVaultManifest.mockResolvedValue({});
    const renderer = await renderVault();
    expect(texts(renderer.root)).not.toContain('Offline vault unavailable');
    expect(
      texts(renderer.root).some(t => /favourites available offline/.test(t)),
    ).toBe(true);
    await act(async () => {
      renderer.unmount();
    });
  });
});
