/**
 * WS33-38 + Arena frontend parts. P0 Unsplash download endpoint
 * untouched; Kotlin uncompiled (source-shape assertions only).
 * (33) expired cursor: clear + restart; 503-KV cursor:
 *      preserve cursor + hasMore, same-cursor retry (WS40)
 * (34) complete failure is not progress (no empty-append advance,
 *      no Load More past an unanswered page)
 * (35) cache/partial semantics consistent + sticky across appends
 * (36) vault concurrency: clear/prune/download serialized
 * (37) native clear structured per-file result + JS handling
 * (38) photographer append cursorError reaches footer restart
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { apiRequest } from '../src/services/apiClient';
import {
  classifyPartialResponse,
  fetchDiscoverWallpapers,
  fetchPhotographerWallpapers,
} from '../src/services/wallpaperApi';
import { usePaginatedFeed } from '../src/hooks/usePaginatedFeed';
import { resolveEmptyFeedState } from '../src/utils/feedState';
import {
  cursorErrorFromCode,
  resolveFeedContinuation,
  resolveHasMore,
} from '../src/utils/pagination';
import { normalizePhotographerResponse } from '../src/utils/photographer';
import {
  createVaultService,
  normalizeNativeClearResult,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = id => ({
  id,
  source: { provider: 'openverse', photographer: 'Someone' },
  metadata: { title: id, tags: [], categories: [] },
});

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

describe('WS33/WS40 cursor expiry restart vs 503 KV preserve', () => {
  beforeEach(() => apiRequest.mockReset());

  test('code aliases + status shapes: expired restarts, store-unavailable preserves', () => {
    expect(cursorErrorFromCode('CURSOR_EXPIRED').code).toBe('CURSOR_EXPIRED');
    expect(cursorErrorFromCode('CURSOR_NOT_FOUND').code).toBe('CURSOR_EXPIRED');
    expect(cursorErrorFromCode('CURSOR_STORE_UNAVAILABLE').code).toBe(
      'CURSOR_UNAVAILABLE',
    );
    expect(cursorErrorFromCode('KV_UNAVAILABLE').code).toBe(
      'CURSOR_UNAVAILABLE',
    );
    expect(
      cursorErrorFromCode('API_ERROR', { status: 503, hadCursor: true }).code,
    ).toBe('CURSOR_UNAVAILABLE');
    expect(
      cursorErrorFromCode('API_ERROR', { status: 410, hadCursor: true }).code,
    ).toBe('CURSOR_EXPIRED');
    // Provider 503 is not a cursor failure: cursor preserved.
    expect(
      cursorErrorFromCode('ALL_PROVIDERS_FAILED', {
        status: 503,
        hadCursor: true,
      }),
    ).toBeNull();
    // No cursor carried: generic 503 stays a generic failure.
    expect(cursorErrorFromCode('API_ERROR', { status: 503 })).toBeNull();
    expect(cursorErrorFromCode('CURSOR_EXPIRED')).toMatchObject({
      restart: true,
      restartRequired: true,
      retryable: false,
      preserveCursor: false,
      action: 'restart-feed',
    });
    expect(cursorErrorFromCode('CURSOR_STORE_UNAVAILABLE')).toMatchObject({
      code: 'CURSOR_UNAVAILABLE',
      restart: false,
      restartRequired: false,
      retryable: true,
      preserveCursor: true,
      action: 'retry',
    });
    expect(cursorErrorFromCode('INVALID_CURSOR')).toMatchObject({
      code: 'CURSOR_INVALID',
      restartRequired: true,
      preserveCursor: false,
    });
  });

  test('api: 503 KV cursor on append preserves cursor+hasMore, no offline fallback', async () => {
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
    const r = await fetchDiscoverWallpapers({ page: 2, cursor: 'tok-1' });
    expect(r.fetchFailed).toBe(true);
    expect(r.isOfflineFallback).toBe(false);
    // Same-cursor retry: cursor echoed back, hasMore kept.
    expect(r.cursor).toBe('tok-1');
    expect(r.meta.nextCursor).toBe('tok-1');
    expect(r.meta.hasMore).toBe(true);
    expect(r.cursorError).toMatchObject({
      code: 'CURSOR_UNAVAILABLE',
      restart: false,
      restartRequired: false,
      retryable: true,
      preserveCursor: true,
    });
    expect(r.warning).toMatch(/Your place is kept/);
    expect(r.items).toEqual([]);
  });

  test('api: generic 503 with cursor preserves it; provider 503 is not a cursor error', async () => {
    const generic = new Error('API request failed');
    generic.status = 503;
    generic.code = 'API_ERROR';
    apiRequest.mockRejectedValue(generic);
    const dead = await fetchDiscoverWallpapers({ page: 2, cursor: 'tok-1' });
    expect(dead.cursorError.code).toBe('CURSOR_UNAVAILABLE');
    expect(dead.cursorError.restartRequired).toBe(false);
    expect(dead.cursor).toBe('tok-1');
    expect(dead.meta.hasMore).toBe(true);

    const provider = new Error('API request failed');
    provider.status = 503;
    provider.code = 'ALL_PROVIDERS_FAILED';
    apiRequest.mockRejectedValue(provider);
    const retryable = await fetchDiscoverWallpapers({
      page: 2,
      cursor: 'tok-1',
    });
    expect(retryable.cursorError).toBeNull();
    expect(retryable.fetchFailed).toBe(true);
  });

  test('api: photographer expired cursor maps the same way', async () => {
    const error = new Error('API request failed');
    error.status = 410;
    error.code = 'CURSOR_EXPIRED';
    apiRequest.mockRejectedValue(error);
    const r = await fetchPhotographerWallpapers({
      provider: 'nasa',
      id: 'nasa',
      page: 2,
      cursor: 'tok-1',
    });
    expect(r.cursorError.code).toBe('CURSOR_EXPIRED');
    expect(r.hasMore).toBe(false);
    expect(r.warning).toMatch(/expired/);
  });

  test('stopReason cursor-expired is terminal restart; cursor-unavailable preserves', () => {
    const expired = resolveFeedContinuation({
      meta: { hasMore: true, nextCursor: 'stale', stopReason: 'cursor-expired' },
      items: [item('a')],
      pageSize: 20,
      page: 2,
    });
    expect(expired.hasMore).toBe(false);
    expect(expired.cursor).toBeNull();
    expect(expired.cursorError.code).toBe('CURSOR_EXPIRED');
    expect(expired.terminal).toBe(true);
    const expiredEmpty = resolveEmptyFeedState({
      cursorError: expired.cursorError,
      hasMore: true,
      cursor: 'stale',
    });
    expect(expiredEmpty.showLoadMore).toBe(false);
    expect(expiredEmpty.showRetry).toBe(true);
    expect(expiredEmpty.showRestart).toBe(true);

    const unavailable = resolveFeedContinuation({
      meta: {
        hasMore: true,
        nextCursor: 'kept',
        stopReason: 'cursor-unavailable',
      },
      items: [item('a')],
      pageSize: 20,
      page: 2,
    });
    expect(unavailable.hasMore).toBe(true);
    expect(unavailable.cursor).toBe('kept');
    expect(unavailable.cursorError.code).toBe('CURSOR_UNAVAILABLE');
    expect(unavailable.cursorError.restartRequired).toBe(false);
    expect(unavailable.terminal).toBe(false);
    const unavailableEmpty = resolveEmptyFeedState({
      cursorError: unavailable.cursorError,
      hasMore: true,
      cursor: 'kept',
    });
    expect(unavailableEmpty.showLoadMore).toBe(true);
    expect(unavailableEmpty.showRetry).toBe(true);
    expect(unavailableEmpty.showRestart).toBe(false);
  });

  test('hook: expired-cursor append clears cursor/hasMore, restart only', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
    });
    expect(ref.feed.cursor).toBe('cur-1');
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage([], {
          fetchFailed: true,
          cursorError: cursorErrorFromCode('CURSOR_EXPIRED'),
          meta: { hasMore: false },
        }),
    });
    expect(ref.feed.items.map(i => i.id)).toEqual(['a']);
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.cursor).toBeNull();
    expect(ref.feed.hasMore).toBe(false);
    expect(ref.feed.cursorError.code).toBe('CURSOR_EXPIRED');
    expect(ref.feed.loadMoreError).toMatch(/expired/);
    // Restart sends no cursor.
    const sent = [];
    await load(ref, {
      targetPage: 1,
      replace: true,
      fetchPage: async (_p, { cursor }) => {
        sent.push(cursor);
        return feedPage(['b'], { meta: { hasMore: false } });
      },
    });
    expect(sent).toEqual([null]);
    expect(ref.feed.cursorError).toBeNull();
  });

  test('hook: thrown 503 on cursor append preserves cursor+hasMore for same-cursor retry', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
    });
    const error = new Error('API request failed');
    error.status = 503;
    error.code = 'API_ERROR';
    await act(async () => {
      await expect(
        ref.feed.loadPage({
          targetPage: 2,
          replace: false,
          fetchPage: async () => {
            throw error;
          },
        }),
      ).rejects.toThrow();
    });
    // Preserved, not cleared: retry re-sends the same cursor.
    expect(ref.feed.items.map(i => i.id)).toEqual(['a']);
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.cursorError.code).toBe('CURSOR_UNAVAILABLE');
    expect(ref.feed.cursorError.restartRequired).toBe(false);
    expect(ref.feed.loadMoreError).toMatch(/Your place is kept/);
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
    expect(ref.feed.loadMoreError).toBeNull();
  });

  test('WS38 hook: onResult=false (photographer) still ends dead-cursor walk', async () => {
    const ref = harness({ onResult: () => false });
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
    });
    // Replace path stored the cursor even though onResult skipped
    // the default update; the failed append must still clear it.
    expect(ref.feed.cursor).toBe('cur-1');
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage([], {
          fetchFailed: true,
          cursorError: cursorErrorFromCode('CURSOR_EXPIRED'),
          meta: { hasMore: false },
        }),
    });
    expect(ref.feed.cursor).toBeNull();
    expect(ref.feed.hasMore).toBe(false);
    expect(ref.feed.cursorError.code).toBe('CURSOR_EXPIRED');
    expect(ref.feed.loadMoreError).toMatch(/expired/);
  });
});

describe('WS34 complete failure is not progress', () => {
  test('empty all-providers-failed append does not advance page/cursor', async () => {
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
          partial: true,
          allProvidersFailed: true,
          serviceUnavailable: true,
          warning:
            'Wallpaper sources are temporarily unavailable — please retry.',
          meta: { hasMore: true, nextCursor: 'cur-2', stopReason: 'budget' },
        }),
    });
    // Grid/page/cursor preserved for a same-page retry.
    expect(ref.feed.items.map(i => i.id)).toEqual(['a']);
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.loadMoreError).toMatch(/unavailable/);
    // Retry of the same continuation can then deliver.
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
  });

  test('feedState/resolveHasMore: complete failure offers Retry, never Load More', () => {
    for (const flags of [
      { serviceUnavailable: true },
      { allProvidersFailed: true },
    ]) {
      const state = resolveEmptyFeedState({
        fetchFailed: true,
        partial: true,
        hasMore: true,
        cursor: 'cur-1',
        page: 1,
        ...flags,
      });
      expect(state.kind).toBe('service-unavailable');
      expect(state.showRetry).toBe(true);
      expect(state.showLoadMore).toBe(false);
    }
    expect(
      resolveHasMore({
        meta: { hasMore: true, nextCursor: 'cur-1' },
        items: [],
        pageSize: 20,
        page: 1,
        partial: true,
        allProvidersFailed: true,
      }),
    ).toBe(false);
    // Partial-empty (some answered) keeps its continuation.
    const partialEmpty = resolveEmptyFeedState({
      fetchFailed: true,
      partial: true,
      hasMore: true,
      cursor: 'cur-1',
      page: 1,
    });
    expect(partialEmpty.showLoadMore).toBe(true);
  });
});

describe('WS35 cache/partial semantics consistent', () => {
  beforeEach(() => apiRequest.mockReset());

  test('classify: explicit cachePartial implies cached+partial everywhere', () => {
    const c = classifyPartialResponse({
      data: [item('a')],
      meta: { cachePartial: true, cached: false, partial: false },
    });
    expect(c).toMatchObject({
      cached: true,
      partial: true,
      cachePartial: true,
    });
    const top = classifyPartialResponse({
      data: [item('a')],
      cachePartial: true,
      meta: {},
    });
    expect(top).toMatchObject({
      cached: true,
      partial: true,
      cachePartial: true,
    });
    const normalized = normalizePhotographerResponse(
      { data: [item('a')], meta: { cachePartial: true } },
      { id: 'nasa', provider: 'nasa' },
    );
    expect(normalized).toMatchObject({
      cached: true,
      partial: true,
      cachePartial: true,
    });
  });

  test('classify: explicit complete failure is partial, never complete', () => {
    const all = classifyPartialResponse({
      data: [],
      meta: { allProvidersFailed: true, partial: false },
    });
    expect(all.partial).toBe(true);
    expect(all.allProvidersFailed).toBe(true);
    expect(all.serviceUnavailable).toBe(true);
    const svc = classifyPartialResponse({
      data: [],
      meta: { serviceUnavailable: true },
    });
    expect(svc.partial).toBe(true);
    expect(svc.serviceUnavailable).toBe(true);
  });

  test('api: cached-partial empty + complete failure reads service-unavailable', async () => {
    apiRequest.mockResolvedValue({
      data: [],
      meta: {
        page: 1,
        pageSize: 20,
        hasMore: true,
        cached: true,
        partial: true,
        providersAttempted: ['nasa'],
        providersFailed: ['nasa'],
      },
    });
    const r = await fetchDiscoverWallpapers({});
    expect(r.cachePartial).toBe(true);
    expect(r.serviceUnavailable).toBe(true);
    expect(r.warning).toMatch(/temporarily unavailable/);
    const state = resolveEmptyFeedState({
      fetchFailed: r.fetchFailed,
      partial: r.partial,
      serviceUnavailable: r.serviceUnavailable,
      allProvidersFailed: r.allProvidersFailed,
      cached: r.cached,
      cachePartial: r.cachePartial,
      hasMore: true,
      page: 1,
    });
    expect(state.kind).toBe('service-unavailable');
    expect(state.showLoadMore).toBe(false);
  });

  test('hook: partial/cachePartial sticky across appends, reset on replace', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], {
          partial: true,
          cached: true,
          cachePartial: true,
          warning: 'cached partial',
          meta: {
            hasMore: true,
            nextCursor: 'cur-1',
            cached: true,
            cachePartial: true,
          },
        }),
    });
    expect(ref.feed.partial).toBe(true);
    expect(ref.feed.cachePartial).toBe(true);
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage(['b'], { meta: { hasMore: false, stopReason: 'exhausted' } }),
    });
    // A complete append does not upgrade the incomplete first page.
    expect(ref.feed.partial).toBe(true);
    expect(ref.feed.cachePartial).toBe(true);
    expect(ref.feed.cached).toBe(true);
    await load(ref, {
      targetPage: 1,
      replace: true,
      fetchPage: async () =>
        feedPage(['c'], { meta: { hasMore: false, stopReason: 'exhausted' } }),
    });
    expect(ref.feed.partial).toBe(false);
    expect(ref.feed.cachePartial).toBe(false);
    expect(ref.feed.cached).toBe(false);
  });

  test('hook: failed append preserves loaded feed flags', async () => {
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
          partial: true,
          cached: true,
          cachePartial: true,
          warning: 'boom',
          meta: { hasMore: false },
        }),
    });
    expect(ref.feed.partial).toBe(false);
    expect(ref.feed.cachePartial).toBe(false);
    expect(ref.feed.cached).toBe(false);
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.loadMoreError).toBe('boom');
  });
});

// --- Vault -------------------------------------------------------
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
const fav = id => ({
  id,
  source: {
    provider: 'openverse',
    originalUrl: `https://example.com/${id}.jpg`,
    previewUrl: `https://example.com/${id}.jpg`,
  },
  metadata: { title: id },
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
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('WS36 vault concurrency serialized', () => {
  test('clear queued behind in-flight sync download: no resurrection', async () => {
    const storage = fakeStorage();
    const events = [];
    let releaseDownload;
    const downloadGate = new Promise(resolve => {
      releaseDownload = resolve;
    });
    let files = [];
    const nativeModule = {
      downloadToVault: async id => {
        events.push(`download-start:${id}`);
        await downloadGate;
        files.push(`/data/vault/${id}.jpg`);
        events.push(`download-end:${id}`);
        return {
          path: `/data/vault/${id}.jpg`,
          fileUri: `file:///data/vault/${id}.jpg`,
          bytes: 10,
          width: 1080,
          height: 1920,
        };
      },
      listVault: async () => files.map(filePath => ({ path: filePath, bytes: 5 })),
      deleteVaultEntry: async filePath => {
        files = files.filter(f => f !== filePath);
        return true;
      },
      clearVault: async () => {
        events.push('clear');
        const deleted = [...files];
        files = [];
        return { deleted, failed: [], complete: true };
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const syncPromise = svc.syncVault([fav('a')]);
    await tick();
    await tick();
    const clearPromise = svc.clearVault();
    await tick();
    // Clear must not interleave with the download.
    expect(events).toEqual(['download-start:a']);
    releaseDownload();
    const syncResult = await syncPromise;
    expect(Object.keys(syncResult.manifest)).toEqual(['a']);
    await expect(clearPromise).resolves.toEqual({});
    expect(events).toEqual(['download-start:a', 'download-end:a', 'clear']);
    await expect(svc.loadManifest()).resolves.toEqual({});
    expect(files).toEqual([]);
  });

  test('sync queued behind clear runs after, in call order', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const events = [];
    let releaseClear;
    const clearGate = new Promise(resolve => {
      releaseClear = resolve;
    });
    const nativeModule = {
      downloadToVault: async id => {
        events.push(`download:${id}`);
        return {
          path: `/data/vault/${id}.jpg`,
          fileUri: `file:///data/vault/${id}.jpg`,
          bytes: 10,
          width: 1080,
          height: 1920,
        };
      },
      listVault: async () => [],
      deleteVaultEntry: async () => true,
      clearVault: async () => {
        events.push('clear-start');
        await clearGate;
        events.push('clear-end');
        return { deleted: ['/data/vault/a.jpg'], failed: [], complete: true };
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const clearPromise = svc.clearVault();
    await tick();
    await tick();
    const syncPromise = svc.syncVault([fav('b')]);
    await tick();
    expect(events).toEqual(['clear-start']);
    releaseClear();
    await clearPromise;
    const syncResult = await syncPromise;
    expect(events).toEqual(['clear-start', 'clear-end', 'download:b']);
    expect(Object.keys(syncResult.manifest)).toEqual(['b']);
  });

  test('a rejected operation does not block the queue', async () => {
    const storage = fakeStorage();
    const nativeModule = {
      downloadToVault: async () => {
        throw new Error('nope');
      },
      listVault: async () => [],
      deleteVaultEntry: async () => true,
      clearVault: async () => ({ deleted: [], failed: [], complete: true }),
    };
    const svc = createVaultService({ storage, nativeModule });
    // syncVault collects per-item failures; force a queue-level
    // rejection via a native-less service sharing the same shape.
    const broken = createVaultService({ storage, nativeModule: null });
    await expect(broken.syncVault([fav('a')])).rejects.toThrow(/not linked/);
    await expect(broken.clearVault()).resolves.toEqual({});
    await expect(svc.clearVault()).resolves.toEqual({});
  });
});

describe('WS37 native clear structured result', () => {
  test('normalizeNativeClearResult: structured vs legacy', () => {
    expect(normalizeNativeClearResult(true)).toBeNull();
    expect(normalizeNativeClearResult(undefined)).toBeNull();
    expect(normalizeNativeClearResult({})).toBeNull();
    expect(
      normalizeNativeClearResult({
        deleted: ['/data/vault/a.jpg'],
        failed: [{ path: '/data/vault/b.jpg', error: 'locked' }],
        complete: false,
      }),
    ).toEqual({
      deleted: ['/data/vault/a.jpg'],
      failed: [{ path: '/data/vault/b.jpg', message: 'locked' }],
      complete: false,
      enumerationError: null,
    });
  });

  test('companion (.backup) failure is partial even though listVault is empty', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let backupDeleteFails = true;
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: backupDeleteFails
          ? [{ path: '/data/vault/a.jpg.backup', error: 'locked' }]
          : [],
        deletedCount: 1,
        failedCount: backupDeleteFails ? 1 : 0,
        complete: !backupDeleteFails,
      }),
      // Mains are gone; the surviving backup is invisible here.
      listVault: async () => [],
      deleteVaultEntry: async filePath => {
        if (filePath.endsWith('.backup') && backupDeleteFails) return false;
        return true;
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.failures).toEqual([
      { id: null, path: '/data/vault/a.jpg.backup', message: 'locked' },
    ]);
    expect(error.deleted).toEqual(['/data/vault/a.jpg']);
    // Main entry is cleared + tombstoned; retry clears the backup.
    await expect(svc.loadManifest()).resolves.toEqual({});
    backupDeleteFails = false;
    await expect(svc.clearVault()).resolves.toEqual({});
  });

  test('structured complete clear resolves {} without listVault', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg', '/data/vault/a.jpg.backup'],
        failed: [],
        complete: true,
      }),
      deleteVaultEntry: async () => true,
      // no listVault at all
    };
    const svc = createVaultService({ storage, nativeModule });
    await expect(svc.clearVault()).resolves.toEqual({});
    await expect(svc.loadManifest()).resolves.toEqual({});
  });

  test('structured failure retried per-file can still fully clear', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a'), b: entry('b') }),
    });
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => ({
        deleted: ['/data/vault/a.jpg'],
        failed: [{ path: '/data/vault/b.jpg', error: 'busy' }],
        complete: false,
      }),
      listVault: async () => [{ path: '/data/vault/b.jpg', bytes: 5 }],
      deleteVaultEntry: async () => true,
    };
    const svc = createVaultService({ storage, nativeModule });
    await expect(svc.clearVault()).resolves.toEqual({});
    await expect(svc.loadManifest()).resolves.toEqual({});
  });

  test('Kotlin bridge returns structured result (uncompiled source check)', () => {
    const engine = fs.readFileSync(
      path.join(
        __dirname,
        '..',
        'android/app/src/main/java/com/wallsync/wallpaper/WallpaperEngine.kt',
      ),
      'utf8',
    );
    const module = fs.readFileSync(
      path.join(
        __dirname,
        '..',
        'android/app/src/main/java/com/wallsync/wallpaper/WallSyncWallpaperModule.kt',
      ),
      'utf8',
    );
    expect(engine).toContain('data class VaultClearResult');
    expect(engine).toContain(
      'fun clearVault(context: Context): VaultClearResult',
    );
    expect(module).toContain('putArray(');
    expect(module).toContain('"deleted"');
    expect(module).toContain('"failed"');
    expect(module).toContain('"complete"');
  });
});
