import { resolveHasMore } from '../src/utils/pagination';
import { parseStored, sanitizeCollections, sanitizeFavoriteIds, sanitizeSavedWallpapers } from '../src/app/providers/favoritesStorage';
import { normalizeCrop } from '../src/services/wallpaperService';

test('pagination trusts meta.hasMore and falls back to full page', () => {
  expect(resolveHasMore({meta:{hasMore:false},items:[1,2],pageSize:20})).toBe(false);
  expect(resolveHasMore({meta:{},items:Array(20),pageSize:20})).toBe(true);
  expect(resolveHasMore({meta:{},items:[1],pageSize:20})).toBe(false);
  expect(resolveHasMore({meta:{hasMore:true},items:[1],pageSize:20,isOfflineFallback:true})).toBe(false);
});
test('stored favourites data is validated', () => {
  expect(sanitizeFavoriteIds(['a','a',1,''])).toEqual(['a']);
  expect(sanitizeCollections([{id:'c1',name:' Night ',wallpaperIds:['a',2]},{bad:true}])[0].name).toBe('Night');
  expect(sanitizeSavedWallpapers({a:{id:'a'},b:{id:'x'}})).toEqual({a:{id:'a'}});
  expect(parseStored('not json',sanitizeFavoriteIds,[])).toEqual([]);
});
test('crop is clamped to native contract', () => {
  expect(normalizeCrop({scale:9,offsetX:2,offsetY:-2})).toEqual({scale:4,offsetX:0.5,offsetY:-0.5});
  expect(normalizeCrop()).toEqual({scale:1,offsetX:0,offsetY:0});
});
