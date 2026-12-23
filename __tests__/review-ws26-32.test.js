/**
 * WS26-32 frontend parts. P0 Unsplash download endpoint untouched.
 * (1) cursor limit (8192 after WS46) + short server token fallback
 * (2) oversized cursor explicit state, no silent restart
 * (3) photographer continuable via cursor like Discover
 * (4) empty budget append advances, bounded, no infinite loop
 * (5) vault clear partial failures reported + retryable
 * (6) cached partial shown partial with retry, not complete
 * (7) contract fixtures: see backend-contract.test.js (pending sync)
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
  MAX_CURSOR_LENGTH,
  extractCursor,
  extractCursorResult,
  normalizeCursor,
  resolveFeedContinuation,
} from '../src/utils/pagination';
import { normalizePhotographerResponse } from '../src/utils/photographer';
import {
  createVaultService,
  VAULT_MANIFEST_KEY,
} from '../src/services/vaultService';

jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));

const item = id => ({
  id,
  source: { provider: 'openverse', photographer: 'Someone' },
  metadata: { title: id, tags: [], categories: [] },
});
const paramsOfCall = call => new URLSearchParams(call[0].split('?')[1]);

describe('WS26 cursor limit + short server token fallback', () => {
  beforeEach(() => apiRequest.mockReset());

  test('limit aligns to backend 8192; 8193 rejected (WS46)', () => {
    expect(MAX_CURSOR_LENGTH).toBe(8192);
    expect(normalizeCursor('x'.repeat(4097))).toHaveLength(4097);
    expect(normalizeCursor('x'.repeat(8192))).toHaveLength(8192);
    expect(normalizeCursor('x'.repeat(8193))).toBeNull();
  });

  test('short opaque tokens accepted equally, any spelling', async () => {
    for (const meta of [
      { nextCursor: 't1' },
      { cursor: 'x' },
      { cursorToken: 'srv_9' },
      { nextCursorToken: 'tok-2' },
      { token: 'abc' },
    ]) {
      expect(extractCursor({ meta })).toBe(Object.values(meta)[0]);
    }
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: { page: 1, pageSize: 20, hasMore: false, cursorToken: 'srv_9', stopReason: 'budget' },
    });
    const first = await fetchDiscoverWallpapers({});
    expect(first.cursor).toBe('srv_9');
    apiRequest.mockResolvedValue({
      data: [item('b')],
      meta: { page: 2, pageSize: 20, hasMore: false, stopReason: 'exhausted' },
    });
    await fetchDiscoverWallpapers({ page: 2, cursor: first.cursor });
    expect(paramsOfCall(apiRequest.mock.calls.at(-1)).get('cursor')).toBe('srv_9');
  });

  test('short token wins alongside oversized state cursor', () => {
    const result = extractCursorResult({
      meta: { nextCursor: 'x'.repeat(40000), cursorToken: 'srv_1' },
    });
    expect(result).toEqual({ cursor: 'srv_1', cursorError: null });
  });
});

describe('WS27 oversized cursor explicit, no silent restart', () => {
  beforeEach(() => apiRequest.mockReset());
  const oversized = 'x'.repeat(MAX_CURSOR_LENGTH + 1);

  test('extract/continuation surface cursorError, hasMore false', () => {
    const { cursor, cursorError } = extractCursorResult({
      meta: { nextCursor: oversized, hasMore: true },
    });
    expect(cursor).toBeNull();
    expect(cursorError).toMatchObject({
      code: 'CURSOR_TOO_LARGE',
      retryable: false,
      restart: true,
      restartRequired: true,
      action: 'restart-feed',
    });
    const cont = resolveFeedContinuation({
      meta: { nextCursor: oversized, hasMore: true },
      items: [item('a')],
      pageSize: 20,
      page: 1,
    });
    expect(cont.hasMore).toBe(false);
    expect(cont.cursor).toBeNull();
    expect(cont.cursorError.code).toBe('CURSOR_TOO_LARGE');
    const empty = resolveEmptyFeedState({ cursorError: cont.cursorError, hasMore: true });
    expect(empty.kind).toBe('cursor-too-large');
    expect(empty.showRetry).toBe(true);
    expect(empty.showLoadMore).toBe(false);
  });

  test('api: oversized response cursor is explicit partial + warning', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: { page: 1, pageSize: 20, hasMore: true, nextCursor: oversized },
    });
    const r = await fetchDiscoverWallpapers({});
    expect(r.cursor).toBeNull();
    expect(r.cursorError.code).toBe('CURSOR_TOO_LARGE');
    expect(r.meta.hasMore).toBe(false);
    expect(r.partial).toBe(true);
    expect(r.warning).toMatch(/continuation token was too large/);
  });

  test('api: sending oversized cursor fails explicitly, no page-only restart request', async () => {
    const r = await fetchDiscoverWallpapers({ page: 2, cursor: oversized });
    expect(apiRequest).not.toHaveBeenCalled();
    expect(r.fetchFailed).toBe(true);
    expect(r.cursorError.code).toBe('CURSOR_TOO_LARGE');
    expect(r.warning).toMatch(/too large/);
  });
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

describe('WS28 photographer cursor continuation', () => {
  beforeEach(() => apiRequest.mockReset());

  test('budget page hasMore=false + cursor still continuable (api + normalize)', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: { page: 1, pageSize: 20, hasMore: false, nextCursor: 'creator-tok', stopReason: 'budget' },
    });
    const first = await fetchPhotographerWallpapers({ provider: 'nasa', id: 'nasa' });
    expect(first.hasMore).toBe(true);
    expect(first.cursor).toBe('creator-tok');
    expect(first.meta.hasMore).toBe(true);
    const normalized = normalizePhotographerResponse(
      { data: [], meta: { hasMore: false, cursorToken: 't2', stopReason: 'deadline' } },
      { id: 'nasa', provider: 'nasa' },
    );
    expect(normalized.hasMore).toBe(true);
    expect(normalized.cursor).toBe('t2');
  });

  test('hook: stale hasMore=false resolver cannot kill live cursor', async () => {
    const ref = harness({ resolveHasMoreFor: () => false });
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: false, nextCursor: 'cur-1', stopReason: 'budget' } }),
    });
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.hasMore).toBe(true);
  });

  test('screen wiring: no hasMore override, cursorError/cachePartial surfaced', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'src/features/photographer/screens/PhotographerScreen.jsx'),
      'utf8',
    );
    expect(src).not.toContain('resolveHasMoreFor: result => Boolean(result.hasMore)');
    expect(src).toContain('continuableEmptyAppend');
    expect(src).toContain('cursorError');
    expect(src).toContain('cachePartial');
    expect(src).toContain("'Load more results'");
  });
});

describe('WS29 empty budget append advances, bounded', () => {
  test('empty append with new cursor advances page+cursor, grid kept', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () =>
        feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1', stopReason: 'budget' } }),
    });
    const sent = [];
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async (_p, { cursor }) => {
        sent.push(cursor);
        return feedPage([], {
          fetchFailed: true,
          partial: true,
          warning: 'partial',
          meta: { hasMore: false, nextCursor: 'cur-2', stopReason: 'budget' },
        });
      },
    });
    expect(sent).toEqual(['cur-1']);
    expect(ref.feed.items.map(i => i.id)).toEqual(['a']);
    expect(ref.feed.page).toBe(2);
    expect(ref.feed.cursor).toBe('cur-2');
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.loadMoreError).toBeNull();
    // Next append uses the advanced cursor and can deliver items.
    await load(ref, {
      targetPage: 3,
      replace: false,
      fetchPage: async (_p, { cursor }) => {
        sent.push(cursor);
        return feedPage(['b'], { meta: { hasMore: false, stopReason: 'exhausted' } });
      },
    });
    expect(sent).toEqual(['cur-1', 'cur-2']);
    expect(ref.feed.items.map(i => i.id)).toEqual(['a', 'b']);
  });

  test('same cursor back = no progress pause, not a loop', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () => feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1' } }),
    });
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage([], {
          fetchFailed: true,
          partial: true,
          meta: { hasMore: true, nextCursor: 'cur-1', stopReason: 'budget' },
        }),
    });
    expect(ref.feed.page).toBe(1);
    expect(ref.feed.cursor).toBe('cur-1');
    expect(ref.feed.loadMoreError).toMatch(/no new results/);
  });

  test('streak of empty advances pauses with manual retry, then resumes', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () => feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-0' } }),
    });
    let n = 0;
    const emptyFetch = async () => {
      n += 1;
      return feedPage([], {
        fetchFailed: true,
        partial: true,
        meta: { hasMore: true, nextCursor: `cur-${n}`, stopReason: 'deadline' },
      });
    };
    for (let page = 2; page <= 4; page += 1) {
      await load(ref, { targetPage: page, replace: false, fetchPage: emptyFetch });
    }
    expect(ref.feed.page).toBe(4);
    expect(ref.feed.cursor).toBe('cur-3');
    expect(ref.feed.loadMoreError).toMatch(/paused/);
    expect(ref.feed.hasMore).toBe(true);
    // Manual retry (screens block auto onEndReached while error
    // shows) gets a fresh empty budget and advances again.
    await load(ref, { targetPage: 5, replace: false, fetchPage: emptyFetch });
    expect(ref.feed.page).toBe(5);
    expect(ref.feed.loadMoreError).toBeNull();
  });
});

describe('WS31 cached partial semantics', () => {
  beforeEach(() => apiRequest.mockReset());

  test('classify: cached + partial stays partial, cachePartial flagged', () => {
    const c = classifyPartialResponse({
      data: [item('a')],
      meta: { cached: true, partial: true, providerWarnings: [{ provider: 'nasa', message: 'x' }] },
    });
    expect(c).toMatchObject({ cached: true, partial: true, cachePartial: true });
    const complete = classifyPartialResponse({
      data: [item('a')],
      meta: { cached: true, partial: false },
    });
    expect(complete).toMatchObject({ cached: true, partial: false, cachePartial: false });
  });

  test('api: cached partial with items warns + retry copy, not complete', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: {
        page: 1, pageSize: 20, hasMore: true, cached: true, partial: true,
        providersAttempted: ['nasa', 'artic'], providersFailed: ['nasa'],
      },
    });
    const r = await fetchDiscoverWallpapers({});
    expect(r.partial).toBe(true);
    expect(r.cachePartial).toBe(true);
    expect(r.warning).toMatch(/saved results from earlier/);
    expect(r.warning).toMatch(/Try again/);
  });

  test('empty cached partial: feedState retry + load-more, never no-matches', () => {
    const state = resolveEmptyFeedState({
      hasFilter: true, partial: true, fetchFailed: true,
      cached: true, cachePartial: true, hasMore: true, cursor: 'cur',
    });
    expect(state.kind).toBe('cached-partial-empty');
    expect(state.showRetry).toBe(true);
    expect(state.showLoadMore).toBe(true);
  });

  test('screens offer retry for cached partial', () => {
    for (const rel of [
      'src/features/discover/screens/DiscoverScreen.jsx',
      'src/features/search/screens/SearchScreen.jsx',
      'src/features/photographer/screens/PhotographerScreen.jsx',
    ]) {
      const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      expect(src).toContain('cachePartial');
      expect(src).toContain('Try again to load everything');
    }
  });
});

// --- WS30 vault clear partial ------------------------------------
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

describe('WS30 vault clear partial', () => {
  test('remaining file after native clear: partial reported, manifest/tombstones consistent, retry clears', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a'), b: entry('b') }),
    });
    let files = ['/data/vault/a.jpg', '/data/vault/b.jpg'];
    let bDeleteFails = true;
    const nativeModule = {
      downloadToVault: async () => ({}),
      // Native clear silently leaves b behind (delete() false).
      clearVault: async () => {
        files = files.filter(f => f.endsWith('b.jpg'));
      },
      listVault: async () => files.map(path => ({ path, bytes: 5 })),
      deleteVaultEntry: async path => {
        if (path.endsWith('b.jpg') && bDeleteFails) return false;
        files = files.filter(f => f !== path);
        return true;
      },
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(error.retryable).toBe(true);
    expect(error.cleared).toBe(1);
    expect(error.remaining).toBe(1);
    expect(Object.keys(error.manifest)).toEqual(['b']);
    // Consistent: b visible again (tombstone rolled back), a gone.
    await expect(svc.loadManifest()).resolves.toMatchObject({ b: entry('b') });
    const tombstones = await svc.loadTombstones();
    expect(tombstones.a).toBeTruthy();
    expect(tombstones.b).toBeUndefined();
    // Retryable: fix the delete, clear again, fully cleared.
    bDeleteFails = false;
    await expect(svc.clearVault()).resolves.toEqual({});
    await expect(svc.loadManifest()).resolves.toEqual({});
  });

  test('native clear throws and files remain: partial, nothing claimed cleared', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => {
        throw new Error('native boom');
      },
      listVault: async () => [{ path: '/data/vault/a.jpg', bytes: 5 }],
      deleteVaultEntry: async () => false,
    };
    const svc = createVaultService({ storage, nativeModule });
    const error = await svc.clearVault().catch(e => e);
    expect(error.code).toBe('VAULT_CLEAR_PARTIAL');
    expect(Object.keys(error.manifest)).toEqual(['a']);
    await expect(svc.loadManifest()).resolves.toMatchObject({ a: entry('a') });
  });

  test('verified empty after clear resolves {} as before', async () => {
    const storage = fakeStorage({
      [VAULT_MANIFEST_KEY]: envelope({ a: entry('a') }),
    });
    let files = ['/data/vault/a.jpg'];
    const nativeModule = {
      downloadToVault: async () => ({}),
      clearVault: async () => {
        files = [];
      },
      listVault: async () => files.map(path => ({ path, bytes: 5 })),
      deleteVaultEntry: async () => true,
    };
    const svc = createVaultService({ storage, nativeModule });
    await expect(svc.clearVault()).resolves.toEqual({});
  });
});

describe('backend semantics: cursor-too-large / CURSOR_EXPIRED / depth-limit', () => {
  beforeEach(() => apiRequest.mockReset());

  test('stopReason cursor-too-large: explicit cursorError, partial, no continuation', async () => {
    apiRequest.mockResolvedValue({
      data: [item('a')],
      meta: { page: 1, pageSize: 20, hasMore: false, nextCursor: null, stopReason: 'cursor-too-large', partial: true },
    });
    const r = await fetchDiscoverWallpapers({});
    expect(r.stopReason).toBe('cursor-too-large');
    expect(r.cursorError.code).toBe('CURSOR_TOO_LARGE');
    expect(r.partial).toBe(true);
    expect(r.warning).toMatch(/too large/);
    const cont = resolveFeedContinuation({ meta: r.meta, items: r.items, pageSize: 20, page: 1, cursorError: r.cursorError });
    expect(cont.hasMore).toBe(false);
    expect(cont.cursorError.code).toBe('CURSOR_TOO_LARGE');
  });

  test('CURSOR_EXPIRED 400 maps to explicit refresh state, no offline fallback', async () => {
    const error = new Error('API request failed');
    error.status = 400;
    error.code = 'CURSOR_EXPIRED';
    apiRequest.mockRejectedValue(error);
    const r = await fetchDiscoverWallpapers({ page: 2, cursor: 'tok' });
    expect(r.fetchFailed).toBe(true);
    expect(r.isOfflineFallback).toBe(false);
    expect(r.cursorError.code).toBe('CURSOR_EXPIRED');
    expect(r.warning).toMatch(/expired/);
    expect(r.items).toEqual([]);
  });

  test('empty depth-limit append advances via cursor like budget', async () => {
    const ref = harness();
    await load(ref, {
      fetchPage: async () => feedPage(['a'], { meta: { hasMore: true, nextCursor: 'cur-1', stopReason: 'depth-limit' } }),
    });
    expect(ref.feed.hasMore).toBe(true);
    expect(ref.feed.cursor).toBe('cur-1');
    await load(ref, {
      targetPage: 2,
      replace: false,
      fetchPage: async () =>
        feedPage([], { partial: true, meta: { hasMore: true, nextCursor: 'cur-2', stopReason: 'depth-limit' } }),
    });
    expect(ref.feed.page).toBe(2);
    expect(ref.feed.cursor).toBe('cur-2');
    expect(ref.feed.loadMoreError).toBeNull();
  });
});
