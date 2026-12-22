import {
  clampPage, clampPageSize, sanitizeQuery, normalizeCategory,
  normalizeProvider, normalizeSeed, seededShuffle,
  friendlyApiMessage, MAX_QUERY_LENGTH, MAX_SEED_LENGTH,
} from '../src/utils/apiContract';
import fs from 'fs';
import path from 'path';
import { classifyPartialResponse } from '../src/services/wallpaperApi';
import {
  MAX_CURSOR_LENGTH,
  cursorErrorFromCode,
  resolveFeedContinuation,
  resolveHasMore,
} from '../src/utils/pagination';
import { normalizePhotographerResponse } from '../src/utils/photographer';


test('backend pagination limits are clamped', () => {
  expect(clampPage(0)).toBe(1);
  expect(clampPage(500)).toBe(100);
  expect(clampPage('abc')).toBe(1);
  expect(clampPageSize(1)).toBe(6);
  expect(clampPageSize(100)).toBe(40);
  expect(resolveHasMore({meta:{hasMore:true},items:[1],pageSize:20,page:100})).toBe(false);
});
test('query and filters match backend allowlists', () => {
  expect(sanitizeQuery('x'.repeat(150))).toHaveLength(MAX_QUERY_LENGTH);
  expect(normalizeCategory('Nature')).toBe('nature');
  expect(normalizeCategory('bogus')).toBe('all');
  expect(normalizeProvider('NASA')).toBe('nasa');
  expect(normalizeProvider('bogus')).toBe('all');
});
test('429/400 messages are friendly and generic', () => {
  expect(friendlyApiMessage({status:429,retryAfterSeconds:12})).toMatch(/retry in 12s/);
  expect(friendlyApiMessage({status:400})).toMatch(/could not be processed/);
});

test('refresh seed matches backend contract, invalid omitted', () => {
  expect(normalizeSeed('abc-123_XYZ')).toBe('abc-123_XYZ');
  expect(normalizeSeed('x'.repeat(MAX_SEED_LENGTH))).toHaveLength(MAX_SEED_LENGTH);
  expect(normalizeSeed('x'.repeat(MAX_SEED_LENGTH + 1))).toBeNull();
  expect(normalizeSeed('has space')).toBeNull();
  expect(normalizeSeed('a/b?c=d')).toBeNull();
  expect(normalizeSeed('')).toBeNull();
  expect(normalizeSeed(null)).toBeNull();
  expect(normalizeSeed(12345)).toBeNull();
});
test('offline mock shuffle is deterministic per seed', () => {
  const items = Array.from({length: 20}, (_, i) => i);
  expect(seededShuffle(items, 'seed-a')).toEqual(seededShuffle(items, 'seed-a'));
  expect(seededShuffle(items, 'seed-a')).not.toEqual(seededShuffle(items, 'seed-b'));
  expect([...seededShuffle(items, 'seed-a')].sort((a, b) => a - b)).toEqual(items);
  expect(seededShuffle(items, null)).toEqual(items);
  expect(items).toEqual(Array.from({length: 20}, (_, i) => i));
});

// --- Backend-generated contract fixtures (WS32) -------------------
// Source of truth: wallsync_backend test/fixtures/contract/,
// copied verbatim into __tests__/fixtures/contract/ (never
// hand-edited here). Each fixture is {scenario, requests,
// responses:[{status, body}]} from the real backend handlers;
// every response is run through the real frontend classification,
// continuation and photographer normalization logic.
const CONTRACT_FIXTURES_DIR = path.join(__dirname, 'fixtures', 'contract');

function contractFixtureFiles() {
  if (!fs.existsSync(CONTRACT_FIXTURES_DIR)) return [];
  return fs
    .readdirSync(CONTRACT_FIXTURES_DIR)
    .filter(name => name.endsWith('.json'))
    .sort();
}

function fixtureItems(body) {
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.data?.items)) return body.data.items;
  return [];
}

describe('backend contract fixtures (copied verbatim from backend)', () => {
  const files = contractFixtureFiles();

  test('all five backend scenarios are present', () => {
    expect(files).toEqual([
      'cache-partial.json',
      'empty-budget.json',
      'feed-partial.json',
      'oversized-cursor-error.json',
      'photographer.json',
    ]);
  });

  test.each(files)('%s: frontend consumes backend fixture verbatim', file => {
    const fixture = JSON.parse(
      fs.readFileSync(path.join(CONTRACT_FIXTURES_DIR, file), 'utf8'),
    );
    expect(fixture.generatedBy).toBeTruthy();
    expect(Array.isArray(fixture.responses)).toBe(true);
    expect(fixture.responses.length).toBeGreaterThan(0);

    for (const { status, body } of fixture.responses) {
      if (status >= 400) {
        // Error fixture: distinct cursor code maps to the explicit
        // cursorError refresh state, never a silent restart.
        expect(body.error.code).toBe('CURSOR_TOO_LARGE');
        expect(cursorErrorFromCode(body.error.code)).toMatchObject({
          code: 'CURSOR_TOO_LARGE',
          retryable: true,
        });
        continue;
      }
      const items = fixtureItems(body);
      const classified = classifyPartialResponse(body);
      const continuation = resolveFeedContinuation({
        meta: body.meta,
        items,
        pageSize: body.meta?.pageSize || 20,
        page: body.meta?.page || 1,
        partial: classified.partial,
        cursor: classified.cursor,
        stopReason: classified.stopReason,
        cursorError: classified.cursorError,
      });
      if (body.meta?.nextCursor) {
        // Backend cursors (incl. short server tokens) are accepted
        // verbatim up to the shared 32768 limit and continue the
        // feed — depth-limit included (per-request bound).
        expect(body.meta.nextCursor.length).toBeLessThanOrEqual(
          MAX_CURSOR_LENGTH,
        );
        expect(classified.cursor).toBe(body.meta.nextCursor);
        expect(continuation.cursor).toBe(body.meta.nextCursor);
        expect(continuation.hasMore).toBe(true);
        expect(continuation.cursorError).toBeNull();
      }
      if (classified.providerWarnings.length > 0) {
        expect(classified.partial).toBe(true);
      }
      if (body.meta?.cached && body.meta?.partial) {
        expect(classified.cachePartial).toBe(true);
        expect(classified.partial).toBe(true);
      }
    }

    if (fixture.scenario === 'feed-partial') {
      const body = fixture.responses[0].body;
      const classified = classifyPartialResponse(body);
      expect(classified.partial).toBe(true);
      expect(classified.providerWarnings.length).toBeGreaterThan(0);
      expect(classified.cursor).toBe(body.meta.nextCursor);
    }
    if (fixture.scenario === 'cache-partial') {
      const [first, second] = fixture.responses.map(r => r.body);
      expect(first.meta.cached).toBe(false);
      expect(second.meta.cached).toBe(true);
      const classified = classifyPartialResponse(second);
      // Cached partial preserved: shown partial, never complete.
      expect(classified).toMatchObject({
        cached: true,
        partial: true,
        cachePartial: true,
      });
      expect(classified.providerWarnings).toEqual(
        first.meta.providerWarnings,
      );
      expect(fixture.cache.ttlSeconds).toBe(120);
    }
    if (fixture.scenario === 'empty-budget') {
      const body = fixture.responses[0].body;
      expect(body.data).toEqual([]);
      expect(body.meta.stopReason).toBe('budget');
      const classified = classifyPartialResponse(body);
      expect(classified.partial).toBe(true);
      expect(classified.cursor).toBe(body.meta.nextCursor);
      const continuation = resolveFeedContinuation({
        meta: body.meta,
        items: [],
        pageSize: body.meta.pageSize,
        page: body.meta.page,
        partial: classified.partial,
        cursor: classified.cursor,
        stopReason: classified.stopReason,
      });
      // Empty budget page advances append via cursor.
      expect(continuation).toMatchObject({
        hasMore: true,
        cursor: body.meta.nextCursor,
        stopReason: 'budget',
      });
    }
    if (fixture.scenario === 'photographer') {
      const [page1, page2] = fixture.responses.map(r =>
        normalizePhotographerResponse(r.body, {
          id: '40610',
          provider: 'artic',
        }),
      );
      expect(page1.items.length).toBeGreaterThan(0);
      expect(page1.hasMore).toBe(true);
      expect(page1.cursor).toBeTruthy();
      // Page 2 was requested with page 1's cursor verbatim and is
      // disjoint from page 1.
      const request2 = new URLSearchParams(
        fixture.requests[1].path.split('?')[1],
      );
      expect(request2.get('cursor')).toBe(page1.cursor);
      const ids1 = new Set(page1.items.map(i => i.id));
      expect(page2.items.some(i => ids1.has(i.id))).toBe(false);
      expect(page2.hasMore).toBe(true);
      expect(page1.photographer).toMatchObject({ provider: 'artic' });
    }
    if (fixture.scenario === 'oversized-cursor-error') {
      const request = new URLSearchParams(
        fixture.requests[0].path.split('?')[1],
      );
      expect(request.get('cursor').length).toBeGreaterThan(
        MAX_CURSOR_LENGTH,
      );
      expect(fixture.responses[0].status).toBe(400);
    }
  });
});
