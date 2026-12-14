import {
  clampPage, clampPageSize, sanitizeQuery, normalizeCategory,
  normalizeProvider, friendlyApiMessage, MAX_QUERY_LENGTH,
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
