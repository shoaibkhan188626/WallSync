import {
  buildAutomationPayload,
  normalizeAutomation,
  pickNextRotation,
  reconcileShuffleBag,
  rotationSourceSignature,
} from '../src/utils/automation';
import {
  appendHistory,
  normalizeHistory,
  undoHistoryTarget,
} from '../src/utils/history';
import { createHistoryService } from '../src/services/historyService';
import { buildAttribution, PROVIDER_LICENCES } from '../src/utils/attribution';

// Deterministic RNG for shuffle tests.
function seededRng(seed = 42) {
  let state = seed % 4294967296;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('Phase A rotation modes', () => {
  test('mode normalization; missing mode preserves sequential behaviour', () => {
    expect(normalizeAutomation({}).mode).toBe('sequential');
    expect(normalizeAutomation({ mode: 'shuffle' }).mode).toBe('shuffle');
    expect(normalizeAutomation({ mode: 'RANDOM' }).mode).toBe('random');
    expect(normalizeAutomation({ mode: 'bogus' }).mode).toBe('sequential');
    const payload = buildAutomationPayload({ mode: 'shuffle' }, {});
    expect(payload.mode).toBe('shuffle');
  });

  test('source signature scopes the bag by source', () => {
    expect(rotationSourceSignature({ sourceType: 'favourites' })).toBe('favourites|');
    expect(
      rotationSourceSignature({ sourceType: 'collection', collectionId: 'c1' }),
    ).toBe('collection|c1');
    expect(rotationSourceSignature({ sourceType: 'category', category: 'space' }))
      .toBe('category|space');
  });

  test('shuffle: no repeats until the bag is exhausted, then refills', () => {
    const candidates = ['a', 'b', 'c', 'd', 'e'];
    const rng = seededRng();
    let bag = null;
    let lastUrl = null;
    const firstCycle = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const pick = pickNextRotation({
        mode: 'shuffle', candidates, lastUrl, bag, signature: 'favourites|', rng,
      });
      bag = pick.bag;
      lastUrl = pick.url;
      firstCycle.push(pick.url);
    }
    expect(new Set(firstCycle).size).toBe(candidates.length);
    expect([...firstCycle].sort()).toEqual(candidates);

    // Refill: first pick of the new cycle is not the wallpaper on screen.
    const refill = pickNextRotation({
      mode: 'shuffle', candidates, lastUrl, bag, signature: 'favourites|', rng,
    });
    expect(refill.url).not.toBe(lastUrl);
    expect(refill.bag.queue).toHaveLength(candidates.length - 1);
    expect(refill.bag.seen).toEqual([refill.url]);
  });

  test('shuffle reconciliation: vanished dropped, new arrivals join, shown stay shown', () => {
    const rng = seededRng(7);
    const bag = { signature: 'collection|c1', queue: ['b', 'gone'], seen: ['a'] };
    const reconciled = reconcileShuffleBag(
      bag, ['a', 'b', 'c'], 'collection|c1', rng,
    );
    expect(reconciled.seen).toEqual(['a']);
    expect([...reconciled.queue].sort()).toEqual(['b', 'c']);

    // Switching source resets the bag entirely.
    const reset = reconcileShuffleBag(bag, ['x', 'y'], 'favourites|', rng);
    expect(reset.signature).toBe('favourites|');
    expect([...reset.queue].sort()).toEqual(['x', 'y']);
    expect(reset.seen).toEqual([]);
  });

  test('random: avoids immediate repeat, sequential: original behaviour', () => {
    const rng = seededRng(3);
    for (let i = 0; i < 25; i += 1) {
      const pick = pickNextRotation({
        mode: 'random', candidates: ['a', 'b'], lastUrl: 'a', rng,
      });
      expect(pick.url).toBe('b');
    }
    expect(
      pickNextRotation({ mode: 'sequential', candidates: ['a', 'b', 'c'], lastIndex: 0, lastUrl: 'a' }),
    ).toMatchObject({ url: 'b', index: 1 });
    // Candidate list changed under the stored index: step past lastUrl.
    expect(
      pickNextRotation({ mode: 'sequential', candidates: ['b', 'a', 'c'], lastIndex: 0, lastUrl: 'a' }),
    ).toMatchObject({ url: 'c', index: 2 });
    expect(pickNextRotation({ mode: 'shuffle', candidates: [] }).url).toBeNull();
  });
});

describe('Phase A history + undo', () => {
  const entry = (id, appliedAt, extra = {}) => ({
    id: `h-${id}`,
    wallpaperId: id,
    url: `https://x/${id}.jpg`,
    target: 'both',
    appliedAt,
    origin: 'manual',
    ...extra,
  });

  test('append: newest first, consecutive dedupe, cap', () => {
    let history = [];
    history = appendHistory(history, entry('a', 1));
    history = appendHistory(history, entry('a', 2, { crop: { scale: 2 } }));
    expect(history).toHaveLength(1);
    expect(history[0].appliedAt).toBe(2);
    expect(history[0].crop.scale).toBe(2);
    // Same wallpaper, different target is a distinct apply.
    history = appendHistory(history, entry('a', 3, { target: 'lock' }));
    expect(history).toHaveLength(2);

    let capped = [];
    for (let i = 0; i < 40; i += 1) {
      capped = appendHistory(capped, entry(`w${i}`, i + 1));
    }
    expect(capped).toHaveLength(30);
    expect(capped[0].wallpaperId).toBe('w39');
  });

  test('undo target is the previous entry; undo-of-undo toggles', () => {
    let history = appendHistory([], entry('a', 1));
    expect(undoHistoryTarget(history)).toBeNull();
    history = appendHistory(history, entry('b', 2));
    const target = undoHistoryTarget(history);
    expect(target.wallpaperId).toBe('a');
    // Undo records the reapply as a new head...
    history = appendHistory(history, { ...target, id: 'h-undo', appliedAt: 3 });
    expect(history[0].wallpaperId).toBe('a');
    // ...so undoing again returns to b.
    expect(undoHistoryTarget(history).wallpaperId).toBe('b');
  });

  test('invalid entries are dropped, minimal rotation entries kept honest', () => {
    expect(normalizeHistory([{ url: 'ftp://bad' }, null, 'x'])).toEqual([]);
    const [minimal] = normalizeHistory([
      { url: 'https://x/rot.jpg', origin: 'rotation', appliedAt: 5 },
    ]);
    expect(minimal.title).toBeNull();
    expect(minimal.provider).toBeNull();
    expect(minimal.wallpaper).toBeNull();
    expect(minimal.previewUrl).toBe('https://x/rot.jpg');
  });

  test('service records manual applies and syncs native rotation once', async () => {
    const store = {};
    const storage = {
      getItem: async k => store[k] ?? null,
      setItem: async (k, v) => { store[k] = v; },
    };
    let clock = 1000;
    const svc = createHistoryService({ storage, now: () => clock });

    await svc.recordApply({
      wallpaper: {
        id: 'wp1',
        source: { provider: 'nasa', originalUrl: 'https://x/1.jpg', previewUrl: 'https://x/1p.jpg' },
        metadata: { title: 'Nebula' },
      },
      target: 'home',
    });
    let history = await svc.loadHistory();
    expect(history[0]).toMatchObject({
      wallpaperId: 'wp1', title: 'Nebula', provider: 'nasa',
      target: 'home', origin: 'manual', appliedAt: 1000,
    });

    clock = 2000;
    const status = {
      lastUrl: 'https://x/rot.jpg', lastRunAt: 2000, lastError: null, target: 'lock',
    };
    history = await svc.syncRotationHistory(status);
    expect(history[0]).toMatchObject({
      url: 'https://x/rot.jpg', origin: 'rotation', target: 'lock', title: null,
    });
    // Syncing the same status again is a no-op.
    history = await svc.syncRotationHistory(status);
    expect(history).toHaveLength(2);
    // Failed rotations never enter history.
    history = await svc.syncRotationHistory({
      lastUrl: 'https://x/bad.jpg', lastRunAt: 3000, lastError: 'DOWNLOAD_FAILED',
    });
    expect(history).toHaveLength(2);
  });
});

describe('Phase A attribution', () => {
  test('rows built only from payload fields present', () => {
    const attribution = buildAttribution({
      metadata: { title: 'Owl' },
      source: {
        provider: 'inaturalist',
        photographer: 'Jane Doe',
        attributionUrl: 'https://www.inaturalist.org/observations/1',
      },
      license: {
        type: 'CC BY 4.0',
        url: 'https://creativecommons.org/licenses/by/4.0/',
        attributionRequired: true,
      },
    });
    expect(attribution.rows).toEqual([
      { label: 'Title', value: 'Owl' },
      { label: 'Creator', value: 'Jane Doe' },
      { label: 'Source', value: 'iNaturalist' },
      { label: 'Licence', value: 'CC BY 4.0' },
    ]);
    expect(attribution.licenceUrl).toContain('creativecommons.org');
    expect(attribution.attributionRequired).toBe(true);

    const bare = buildAttribution({ source: {}, license: {} });
    expect(bare.rows).toEqual([]);
    expect(bare.licenceUrl).toBeNull();
  });

  test('provider licence list covers all eight providers', () => {
    expect(PROVIDER_LICENCES.map(p => p.id)).toEqual([
      'nasa', 'openverse', 'wikimedia', 'unsplash',
      'artic', 'inaturalist', 'smithsonian', 'wallsync-ai',
    ]);
    for (const provider of PROVIDER_LICENCES) {
      expect(provider.summary.length).toBeGreaterThan(10);
      expect(provider.url).toMatch(/^https:\/\//);
    }
  });
});
