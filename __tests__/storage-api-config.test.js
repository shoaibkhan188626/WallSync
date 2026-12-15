import {
  decodeStoredValue,
  encodeStoredValue,
  storage,
} from '../src/services/storage';
import {
  PLACEHOLDER_API_BASE_URL,
  isPlaceholderApiBaseUrl,
  resolveApiBaseUrl,
  resolveProductionApiBaseUrl,
} from '../src/config/apiConfig';
import { makeCollectionId } from '../src/app/providers/favoritesStorage';

describe('versioned storage envelope', () => {
  test('round-trips JSON values through the envelope', async () => {
    await storage.setJSON('@test/key', ['a', 'b']);
    await expect(storage.getJSON('@test/key', [])).resolves.toEqual([
      'a',
      'b',
    ]);
    expect(JSON.parse(encodeStoredValue({ x: 1 }))).toEqual({
      v: 1,
      data: { x: 1 },
    });
  });

  test('reads legacy raw JSON and falls back on corrupt data', () => {
    expect(decodeStoredValue('["a"]', [])).toEqual(['a']);
    expect(decodeStoredValue('{"v":1,"data":[1]}', [])).toEqual([1]);
    expect(decodeStoredValue('not json', ['fb'])).toEqual(['fb']);
    expect(decodeStoredValue(null, ['fb'])).toEqual(['fb']);
  });
});

describe('API base URL resolution', () => {
  test('dev uses the local backend per platform', () => {
    expect(
      resolveApiBaseUrl({ isDev: true, platformOS: 'android' }),
    ).toBe('http://127.0.0.1:8787');
    expect(resolveApiBaseUrl({ isDev: true, platformOS: 'ios' })).toBe(
      'http://localhost:8787',
    );
  });

  test('release uses the injected URL, placeholder only when absent', () => {
    expect(
      resolveApiBaseUrl({
        isDev: false,
        platformOS: 'android',
        injected: 'https://api.wallsync.dev',
      }),
    ).toBe('https://api.wallsync.dev');
    expect(resolveProductionApiBaseUrl(null)).toBe(PLACEHOLDER_API_BASE_URL);
    expect(isPlaceholderApiBaseUrl(PLACEHOLDER_API_BASE_URL)).toBe(true);
    expect(isPlaceholderApiBaseUrl('https://api.wallsync.dev')).toBe(false);
  });
});

describe('collection ids', () => {
  test('same-millisecond creates do not collide', () => {
    const a = makeCollectionId(1700000000000, 0.111111);
    const b = makeCollectionId(1700000000000, 0.222222);
    expect(a).not.toBe(b);
    expect(a.startsWith('col_')).toBe(true);
  });
});
