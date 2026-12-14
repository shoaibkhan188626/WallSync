import {
  clampPage, clampPageSize, sanitizeQuery, normalizeCategory,
  normalizeProvider, normalizeSeed, seededShuffle,
  friendlyApiMessage, MAX_QUERY_LENGTH, MAX_SEED_LENGTH,
} from '../src/utils/apiContract';
import { resolveHasMore } from '../src/utils/pagination';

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
