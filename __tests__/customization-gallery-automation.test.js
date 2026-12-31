import {
  DEFAULT_EDITS,
  describeEdits,
  editsToNativeArgs,
  hasEdits,
  normalizeEdits,
} from '../src/utils/customization';
import {
  buildAutomationPayload,
  buildSnapshotUrls,
  nextRotationIndex,
  normalizeAutomation,
  validateAutomation,
} from '../src/utils/automation';
import { createWallpaperService } from '../src/services/wallpaperService';
import { createAutomationService } from '../src/services/automationService';
import { trackProviderDownload } from '../src/services/wallpaperApi';

const wp = (id, url) => ({
  id,
  source: { provider: 'nasa', originalUrl: url, previewUrl: `${url}?p` },
});

describe('Phase 5 customization logic', () => {
  test('edits are clamped to the native contract', () => {
    const clamped = normalizeEdits({
      dim: 2,
      vignette: -1,
      contrast: 9,
      blur: 99,
    });
    expect(clamped.dim).toBe(0.85);
    expect(clamped.vignette).toBe(0);
    expect(clamped.contrast).toBe(1.5);
    expect(clamped.blur).toBe(25);
    expect(normalizeEdits({ dim: 'x' })).toEqual(DEFAULT_EDITS);
    expect(normalizeEdits()).toEqual(DEFAULT_EDITS);
  });
  test('hasEdits / describe / native args', () => {
    expect(hasEdits(DEFAULT_EDITS)).toBe(false);
    expect(hasEdits({ dim: 0.4 })).toBe(true);
    expect(describeEdits({})).toBe('No edits');
    expect(describeEdits({ dim: 0.4, contrast: 1.2, blur: 6 })).toMatch(
      /Dim/,
    );
    expect(
      editsToNativeArgs({ dim: 0.4, vignette: 0.2, contrast: 1.2, blur: 6 }),
    ).toEqual([0.4, 0.2, 1.2, 6]);
  });
});

describe('Phase 6 gallery save wrapper', () => {
  const native = {
    applyWallpaper: jest.fn(async () => true),
    saveToGallery: jest.fn(async () => 'content://media/1'),
    saveEditedToGallery: jest.fn(async () => 'content://media/2'),
  };
  beforeEach(() => jest.clearAllMocks());

  test('unedited save uses saveToGallery(sourceUri,title,provider), no permission on Android 10+', async () => {
    const requestStoragePermission = jest.fn(async () => false);
    const svc = createWallpaperService({
      nativeModule: native,
      platformOS: 'android',
      platformVersion: 34,
      requestStoragePermission,
    });
    await expect(
      svc.saveWallpaperToGallery('https://x/img.jpg', {
        title: 'Nebula',
        provider: 'nasa',
      }),
    ).resolves.toBe('content://media/1');
    expect(native.saveToGallery).toHaveBeenCalledWith(
      'https://x/img.jpg',
      'Nebula',
      'nasa',
    );
    expect(requestStoragePermission).not.toHaveBeenCalled();
  });

  test('edited save renders via saveEditedToGallery with crop + edits', async () => {
    const svc = createWallpaperService({
      nativeModule: native,
      platformOS: 'android',
      platformVersion: 34,
    });
    await svc.saveWallpaperToGallery('https://x/img.jpg', {
      title: 'Nebula',
      provider: 'nasa',
      crop: { scale: 2, offsetX: 0.1, offsetY: -0.1 },
      edits: { dim: 0.4, vignette: 0.2, contrast: 1.2, blur: 6 },
    });
    expect(native.saveEditedToGallery).toHaveBeenCalledWith(
      'https://x/img.jpg',
      'Nebula',
      'nasa',
      2,
      0.1,
      -0.1,
      expect.stringContaining('"dim":0.4'),
    );
    expect(native.saveToGallery).not.toHaveBeenCalled();
  });

  test('pre-Android-10 save requests storage permission and honours denial', async () => {
    const denied = createWallpaperService({
      nativeModule: native,
      platformOS: 'android',
      platformVersion: 28,
      requestStoragePermission: async () => false,
    });
    await expect(
      denied.saveWallpaperToGallery('https://x/img.jpg', {}),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const granted = createWallpaperService({
      nativeModule: native,
      platformOS: 'android',
      platformVersion: 28,
      requestStoragePermission: async () => true,
    });
    await expect(
      granted.saveWallpaperToGallery('https://x/img.jpg', {}),
    ).resolves.toBe('content://media/1');
  });

  test('apply forwards crop + edits to native', async () => {
    const svc = createWallpaperService({
      nativeModule: native,
      platformOS: 'android',
      platformVersion: 34,
    });
    await svc.applyWallpaperFromUri(
      'https://x/img.jpg',
      'lock',
      { scale: 9, offsetX: 2, offsetY: 0 },
      { dim: 0.5 },
    );
    expect(native.applyWallpaper).toHaveBeenCalledWith(
      'https://x/img.jpg',
      'lock',
      4,
      0.5,
      0,
      expect.stringContaining('"dim":0.5'),
      'scroll',
    );
  });
});

describe('Phase 7 automation logic', () => {
  test('config normalization incl. favorites alias and interval allowlist', () => {
    expect(
      normalizeAutomation({
        enabled: 1,
        target: 'bogus',
        intervalHours: 3,
        sourceType: 'favorites',
        category: 'bogus',
        wifiOnly: 1,
      }),
    ).toEqual({
      enabled: true,
      target: 'both',
      intervalHours: 24,
      sourceType: 'favourites',
      collectionId: null,
      category: 'nature',
      wifiOnly: true,
      chargingOnly: false,
      mode: 'sequential',
      timeAware: false,
      nightStartHour: 22,
      nightEndHour: 6,
      pauseOnBatterySaver: false,
      provider: 'all',
    });
    expect(normalizeAutomation({ intervalHours: 6 }).intervalHours).toBe(6);
  });

  test('snapshot URLs from favourites / collection, deduped and capped', () => {
    const favs = [
      wp('a', 'https://x/a.jpg'),
      wp('b', 'https://x/a.jpg'),
      wp('c', 'ftp://bad'),
    ];
    expect(
      buildSnapshotUrls(
        { sourceType: 'favourites' },
        { favoriteWallpapers: favs },
      ),
    ).toEqual(['https://x/a.jpg']);
    const collections = [
      { id: 'c1', name: 'Night', wallpaperIds: ['a', 'missing'] },
    ];
    const savedWallpapersMap = { a: wp('a', 'https://x/a.jpg') };
    expect(
      buildSnapshotUrls(
        { sourceType: 'collection', collectionId: 'c1' },
        { collections, savedWallpapersMap },
      ),
    ).toEqual(['https://x/a.jpg']);
  });

  test('payload carries JS apiBaseUrl; validation gates bad configs', () => {
    const payload = buildAutomationPayload(
      { enabled: true, sourceType: 'category', category: 'space' },
      { apiBaseUrl: 'https://YOUR-WALLSYNC-API.example.com' },
    );
    expect(payload.apiBaseUrl).toContain('YOUR-WALLSYNC-API');
    expect(validateAutomation(payload, payload).valid).toBe(false);

    const favPayload = buildAutomationPayload(
      { enabled: true, sourceType: 'favourites' },
      {
        apiBaseUrl: 'https://api.example.org',
        favoriteWallpapers: [wp('a', 'https://x/a.jpg')],
      },
    );
    expect(validateAutomation(favPayload, favPayload).valid).toBe(true);
    expect(
      validateAutomation({ sourceType: 'collection' }, { snapshotUrls: [] })
        .valid,
    ).toBe(false);
  });

  test('rotation index advances and wraps', () => {
    expect(nextRotationIndex(0, -1)).toBe(-1);
    expect(nextRotationIndex(1, 0)).toBe(0);
    expect(nextRotationIndex(3, -1)).toBe(0);
    expect(nextRotationIndex(3, 2)).toBe(0);
  });

  test('service persists, schedules valid enabled config, cancels otherwise', async () => {
    const store = {};
    const storage = {
      getItem: async k => store[k] ?? null,
      setItem: async (k, v) => {
        store[k] = v;
      },
    };
    const nativeModule = {
      schedule: jest.fn(async () => true),
      cancel: jest.fn(async () => true),
      rotateNow: jest.fn(async () => true),
      getStatus: jest.fn(async () => ({ lastRunAt: 0 })),
    };
    const svc = createAutomationService({
      storage,
      nativeModule,
      platformOS: 'android',
      apiBaseUrl: 'https://api.example.org',
    });
    const ctx = { favoriteWallpapers: [wp('a', 'https://x/a.jpg')] };

    const on = await svc.syncAutomation(
      {
        enabled: true,
        intervalHours: 6,
        sourceType: 'favourites',
        wifiOnly: true,
      },
      ctx,
    );
    expect(on.synced).toBe(true);
    const sent = JSON.parse(nativeModule.schedule.mock.calls[0][0]);
    expect(sent).toMatchObject({
      intervalHours: 6,
      wifiOnly: true,
      apiBaseUrl: 'https://api.example.org',
      snapshotUrls: ['https://x/a.jpg'],
    });
    await expect(svc.loadAutomation()).resolves.toMatchObject({
      enabled: true,
      intervalHours: 6,
    });

    const off = await svc.syncAutomation({ enabled: false }, ctx);
    expect(off.synced).toBe(false);
    expect(nativeModule.cancel).toHaveBeenCalled();

    await svc.rotateNow({ enabled: false, sourceType: 'favourites' }, ctx);
    expect(nativeModule.rotateNow).toHaveBeenCalled();
    await expect(
      svc.rotateNow({ sourceType: 'favourites' }, { favoriteWallpapers: [] }),
    ).rejects.toMatchObject({ code: 'AUTOMATION_INVALID' });
  });

  test('WS80 cancelAutomation suspends native without touching saved prefs', async () => {
    const store = {};
    const storage = {
      getItem: async k => store[k] ?? null,
      setItem: async (k, v) => {
        store[k] = v;
      },
    };
    const nativeModule = {
      schedule: jest.fn(async () => true),
      cancel: jest.fn(async () => true),
      rotateNow: jest.fn(async () => true),
      getStatus: jest.fn(async () => null),
    };
    const svc = createAutomationService({
      storage,
      nativeModule,
      platformOS: 'android',
      apiBaseUrl: 'https://api.example.org',
    });
    await svc.saveAutomation({
      enabled: true,
      sourceType: 'category',
      category: 'space',
    });
    await expect(svc.cancelAutomation()).resolves.toEqual({ cancelled: true });
    expect(nativeModule.cancel).toHaveBeenCalledTimes(1);
    // Saved requested config survives suspension for recovery.
    await expect(svc.loadAutomation()).resolves.toMatchObject({
      enabled: true,
      sourceType: 'category',
      category: 'space',
    });
  });

  test('WS80 category last-good persists per category|provider, sanitized', async () => {
    const store = {};
    const storage = {
      getItem: async k => store[k] ?? null,
      setItem: async (k, v) => {
        store[k] = v;
      },
    };
    const svc = createAutomationService({
      storage,
      nativeModule: null,
      platformOS: 'android',
      apiBaseUrl: '',
    });
    await svc.saveCategoryLastGood({
      'nature|all': [
        {
          id: 'n1',
          source: {
            provider: 'nasa',
            originalUrl: 'https://x/n1.jpg',
            previewUrl: 'https://x/n1p.jpg',
          },
          metadata: { title: 'N1', dominantColor: '#123456' },
        },
        { id: 'bad', source: {} },
        'junk',
      ],
      'space|nasa': [],
    });
    const loaded = await svc.loadCategoryLastGood();
    expect(Object.keys(loaded)).toEqual(['nature|all']);
    expect(loaded['nature|all']).toHaveLength(1);
    expect(loaded['nature|all'][0]).toMatchObject({
      id: 'n1',
      source: { provider: 'nasa', originalUrl: 'https://x/n1.jpg' },
      metadata: { title: 'N1' },
    });
  });
});

describe('reserved point 1', () => {
  test('trackProviderDownload is a no-op stub (no downloadUrl sent anywhere)', async () => {
    await expect(
      trackProviderDownload({
        id: 'x',
        source: { provider: 'unsplash', downloadUrl: 'https://x' },
      }),
    ).resolves.toBeNull();
  });
});
