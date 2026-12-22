import { apiRequest } from '../src/services/apiClient';
import { fetchDiscoverWallpapers } from '../src/services/wallpaperApi';
import { resolveEmptyFeedState } from '../src/utils/feedState';
jest.mock('../src/services/apiClient', () => ({ apiRequest: jest.fn() }));
describe('partial API responses', () => {
  beforeEach(() => apiRequest.mockReset());
  test('partial with results is usable with warning', async () => {
    apiRequest.mockResolvedValue({ data:[{id:'a'}], meta:{ partial:true, hasMore:false, providerWarnings:[{provider:'nasa'}] } });
    const r = await fetchDiscoverWallpapers({});
    expect(r.fetchFailed).toBe(false); expect(r.partial).toBe(true);
    expect(r.warning).toMatch(/incomplete/i); expect(r.items).toHaveLength(1);
  });
  test('partial empty is fetch-failed retry, never no-matches', async () => {
    apiRequest.mockResolvedValue({ data:[], meta:{ partial:true, hasMore:false, providerWarnings:[{provider:'nasa'}] } });
    const r = await fetchDiscoverWallpapers({ provider:'nasa' });
    expect(r.fetchFailed).toBe(true); expect(r.serviceUnavailable).toBe(false);
    const s = resolveEmptyFeedState({ fetchFailed:r.fetchFailed, hasFilter:true, partial:r.partial, serviceUnavailable:r.serviceUnavailable });
    expect(s.kind).toBe('partial-empty'); expect(s.showRetry).toBe(true);
  });
  test('all providers failed is service unavailable', async () => {
    apiRequest.mockResolvedValue({ data:[], meta:{ partial:true, hasMore:false, providersAttempted:2, providerWarnings:[{provider:'a'},{provider:'b'}] } });
    const r = await fetchDiscoverWallpapers({});
    expect(r.allProvidersFailed).toBe(true); expect(r.serviceUnavailable).toBe(true);
    expect(resolveEmptyFeedState({ fetchFailed:true, partial:true, serviceUnavailable:true }).kind).toBe('service-unavailable');
  });
});
