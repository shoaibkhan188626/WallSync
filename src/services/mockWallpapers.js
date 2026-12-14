// ---------------------------------------------------------------------------
// Set this to however many extra wallpapers you want in the grid.
// ---------------------------------------------------------------------------
const GENERATED_COUNT = 300;

// ---------------------------------------------------------------------------
// Your original hand-written entries (unchanged)
// ---------------------------------------------------------------------------
const BASE_WALLPAPERS = [
  {
    id: 'ws_001',
    featured: true,
    source: {
      provider: 'unsplash',
      externalId: 'photo-1506744038136-46273834b3fb',
      previewUrl: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=2160&q=95',
      photographer: 'Bailey Zindel',
      attributionUrl: 'https://unsplash.com/@baileyzindel',
      downloadUrl: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=2160&q=95',
    },
    license: {
      type: 'Unsplash License',
      url: 'https://unsplash.com/license',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: true,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Yosemite Valley Dawn Reflection',
      categories: ['nature', 'travel'],
      width: 2160,
      height: 3840,
      orientation: 'portrait',
      dominantColor: '#1E2A38',
      tags: ['mountains', 'valley', 'mist', 'dawn', 'water'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.98,
      contentClassification: ['photography', 'landscape'],
    },
  },
  {
    id: 'ws_002',
    featured: true,
    source: {
      provider: 'nasa',
      externalId: 'PIA23645',
      previewUrl: 'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=2160&q=95',
      photographer: 'NASA / JPL-Caltech',
      attributionUrl: 'https://images.nasa.gov/',
      downloadUrl: 'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=2160&q=95',
    },
    license: {
      type: 'Public Domain (NASA)',
      url: 'https://www.nasa.gov/multimedia/guidelines/index.html',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: false,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Pillars of Deep Nebula Dust',
      categories: ['space', 'abstract'],
      width: 2400,
      height: 4266,
      orientation: 'portrait',
      dominantColor: '#141824',
      tags: ['nebula', 'deep space', 'cosmos', 'astrophotography'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.99,
      contentClassification: ['astrophotography', 'space'],
    },
  },
  {
    id: 'ws_003',
    featured: false,
    source: {
      provider: 'wikimedia',
      externalId: 'commons_brutalist_09',
      previewUrl: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=2160&q=95',
      photographer: 'Tobias Tullius',
      attributionUrl: 'https://commons.wikimedia.org/',
      downloadUrl: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=2160&q=95',
    },
    license: {
      type: 'CC BY-SA 4.0',
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: true,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Monolith Concrete Geometry',
      categories: ['architecture', 'cinematic'],
      width: 2160,
      height: 3840,
      orientation: 'portrait',
      dominantColor: '#2B2E33',
      tags: ['architecture', 'minimal', 'concrete', 'shadow'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.95,
      contentClassification: ['photography', 'architecture'],
    },
  },
  {
    id: 'ws_004',
    featured: true,
    source: {
      provider: 'openverse',
      externalId: 'ov_porsche_night_71',
      previewUrl: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=2160&q=95',
      photographer: 'Campbell Boulanger',
      attributionUrl: 'https://openverse.org/',
      downloadUrl: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=2160&q=95',
    },
    license: {
      type: 'CC BY 2.0',
      url: 'https://creativecommons.org/licenses/by/2.0/',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: true,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Midnight Carrera Silhouette',
      categories: ['automotive', 'cinematic'],
      width: 2160,
      height: 3840,
      orientation: 'portrait',
      dominantColor: '#12151C',
      tags: ['porsche', 'night', 'automotive', 'dark'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.96,
      contentClassification: ['photography', 'automotive'],
    },
  },
  {
    id: 'ws_005',
    featured: false,
    source: {
      provider: 'unsplash',
      externalId: 'photo-1470071459604-3b5ec3a7fe05',
      previewUrl: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=2160&q=95',
      photographer: 'Lukasz Szmigiel',
      attributionUrl: 'https://unsplash.com/@szmigieldesign',
      downloadUrl: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=2160&q=95',
    },
    license: {
      type: 'Unsplash License',
      url: 'https://unsplash.com/license',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: true,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Misty Evergreen Ridge',
      categories: ['nature'],
      width: 2160,
      height: 3840,
      orientation: 'portrait',
      dominantColor: '#1C2826',
      tags: ['forest', 'fog', 'pine', 'nature'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.97,
      contentClassification: ['photography', 'nature'],
    },
  },
  {
    id: 'ws_006',
    featured: false,
    source: {
      provider: 'wikimedia',
      externalId: 'commons_owl_macro_14',
      previewUrl: 'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?w=2160&q=95',
      photographer: 'Richard Lee',
      attributionUrl: 'https://commons.wikimedia.org/',
      downloadUrl: 'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?w=2160&q=95',
    },
    license: {
      type: 'CC BY 4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: true,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Nocturnal Gaze',
      categories: ['wildlife'],
      width: 2160,
      height: 3840,
      orientation: 'portrait',
      dominantColor: '#1E1B18',
      tags: ['owl', 'wildlife', 'portrait', 'feathers'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.96,
      contentClassification: ['photography', 'wildlife'],
    },
  },
  {
    id: 'ws_007',
    featured: false,
    source: {
      provider: 'openverse',
      externalId: 'ov_kyoto_rain_32',
      previewUrl: 'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=2160&q=95',
      photographer: 'Su San Lee',
      attributionUrl: 'https://openverse.org/',
      downloadUrl: 'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=2160&q=95',
    },
    license: {
      type: 'CC BY 2.0',
      url: 'https://creativecommons.org/licenses/by/2.0/',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: true,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Kyoto Pagoda Twilight',
      categories: ['travel', 'architecture', 'cinematic'],
      width: 2160,
      height: 3840,
      orientation: 'portrait',
      dominantColor: '#251E29',
      tags: ['kyoto', 'japan', 'twilight', 'street', 'travel'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.97,
      contentClassification: ['photography', 'travel'],
    },
  },
  {
    id: 'ws_008',
    featured: false,
    source: {
      provider: 'nasa',
      externalId: 'ISS068-E-041290',
      previewUrl: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&q=80',
      originalUrl: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=2160&q=95',
      photographer: 'NASA Earth Observatory',
      attributionUrl: 'https://images.nasa.gov/',
      downloadUrl: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=2160&q=95',
    },
    license: {
      type: 'Public Domain (NASA)',
      url: 'https://www.nasa.gov/multimedia/guidelines/index.html',
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: false,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title: 'Orbital Night Horizon',
      categories: ['space', 'abstract'],
      width: 2400,
      height: 4266,
      orientation: 'portrait',
      dominantColor: '#0E1726',
      tags: ['earth', 'orbit', 'lights', 'horizon'],
    },
    moderation: {
      status: 'approved',
      qualityScore: 0.98,
      contentClassification: ['photography', 'space'],
    },
  },
];

// ---------------------------------------------------------------------------
// Generator for extra wallpapers
// ---------------------------------------------------------------------------

// Real Unsplash photo IDs, reused with different titles/metadata for variety.
const PHOTO_POOL = [
  { id: 'photo-1506744038136-46273834b3fb', cat: 'nature',       color: '#1E2A38', tags: ['mountains', 'valley'] },
  { id: 'photo-1441974231531-c6227db76b6e', cat: 'nature',       color: '#1A2B1F', tags: ['forest', 'sunlight'] },
  { id: 'photo-1469474968028-56623f02e42e', cat: 'nature',       color: '#2A3320', tags: ['sunrise', 'hills'] },
  { id: 'photo-1500530855697-b586d89ba3ee', cat: 'travel',       color: '#2B3A4A', tags: ['peak', 'clouds'] },
  { id: 'photo-1472214103451-9374bd1c798e', cat: 'nature',       color: '#3A4A2A', tags: ['meadow', 'sky'] },
  { id: 'photo-1519681393784-d120267933ba', cat: 'space',        color: '#10162A', tags: ['stars', 'night'] },
  { id: 'photo-1464822759023-fed622ff2c3b', cat: 'nature',       color: '#243040', tags: ['alps', 'snow'] },
  { id: 'photo-1501785888041-af3ef285b470', cat: 'travel',       color: '#1F3340', tags: ['lake', 'mountain'] },
  { id: 'photo-1507525428034-b723cf961d3e', cat: 'nature',       color: '#16424F', tags: ['beach', 'ocean'] },
  { id: 'photo-1518837695005-2083093ee35b', cat: 'nature',       color: '#0F2F45', tags: ['waves', 'sea'] },
  { id: 'photo-1446776811953-b23d57bd21aa', cat: 'space',        color: '#0B1220', tags: ['earth', 'orbit'] },
  { id: 'photo-1419242902214-272b3f66ee7a', cat: 'space',        color: '#0D1424', tags: ['milky way', 'night sky'] },
  { id: 'photo-1475924156734-496f6cac6ec1', cat: 'nature',       color: '#3A2A28', tags: ['sunset', 'coast'] },
  { id: 'photo-1478760329108-5c3ed9d495a0', cat: 'abstract',     color: '#2A1E3A', tags: ['gradient', 'color'] },
  { id: 'photo-1511300636408-a63a89df3482', cat: 'architecture', color: '#262A30', tags: ['building', 'lines'] },
  { id: 'photo-1494526585095-c41746248156', cat: 'architecture', color: '#2C2F36', tags: ['house', 'modern'] },
  { id: 'photo-1449824913935-59a10b8d2000', cat: 'cinematic',    color: '#161A24', tags: ['city', 'night'] },
  { id: 'photo-1477959858617-67f85cf4f1df', cat: 'cinematic',    color: '#1B2030', tags: ['skyline', 'urban'] },
  { id: 'photo-1486406146926-c627a92ad1ab', cat: 'architecture', color: '#22262C', tags: ['skyscraper', 'glass'] },
  { id: 'photo-1480714378408-67cf0d13bc1b', cat: 'cinematic',    color: '#1A1E2A', tags: ['city', 'lights'] },
  { id: 'photo-1503376780353-7e6692767b70', cat: 'automotive',   color: '#12151C', tags: ['car', 'night'] },
  { id: 'photo-1543549790-8b5f4a028cfb',    cat: 'wildlife',     color: '#1E1B18', tags: ['owl', 'feathers'] },
  { id: 'photo-1493976040374-85c8e12f0c0e', cat: 'travel',       color: '#251E29', tags: ['japan', 'twilight'] },
  { id: 'photo-1513694203232-719a280e022f', cat: 'architecture', color: '#2B2E33', tags: ['concrete', 'minimal'] },
  { id: 'photo-1451187580459-43490279c0fa', cat: 'space',        color: '#0E1726', tags: ['earth', 'lights'] },
];

const PROVIDERS = [
  {
    provider: 'unsplash',
    license: {
      type: 'Unsplash License',
      url: 'https://unsplash.com/license',
      attributionRequired: true,
    },
    attributionUrl: 'https://unsplash.com/',
  },
  {
    provider: 'nasa',
    license: {
      type: 'Public Domain (NASA)',
      url: 'https://www.nasa.gov/multimedia/guidelines/index.html',
      attributionRequired: false,
    },
    attributionUrl: 'https://images.nasa.gov/',
  },
  {
    provider: 'wikimedia',
    license: {
      type: 'CC BY-SA 4.0',
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
      attributionRequired: true,
    },
    attributionUrl: 'https://commons.wikimedia.org/',
  },
  {
    provider: 'openverse',
    license: {
      type: 'CC BY 2.0',
      url: 'https://creativecommons.org/licenses/by/2.0/',
      attributionRequired: true,
    },
    attributionUrl: 'https://openverse.org/',
  },
];

const ADJECTIVES = [
  'Silent', 'Golden', 'Midnight', 'Crimson', 'Frozen', 'Hidden', 'Electric',
  'Velvet', 'Endless', 'Distant', 'Neon', 'Quiet', 'Burning', 'Pale', 'Wild',
  'Hollow', 'Lunar', 'Solar', 'Amber', 'Azure', 'Obsidian', 'Misty', 'Radiant',
  'Serene', 'Ancient', 'Drifting', 'Shattered', 'Glacial', 'Verdant', 'Cobalt',
];

const NOUNS = [
  'Horizon', 'Summit', 'Reflection', 'Skyline', 'Drift', 'Canyon', 'Tide',
  'Ember', 'Echo', 'Veil', 'Ridge', 'Bloom', 'Orbit', 'Cascade', 'Dunes',
  'Harbor', 'Monolith', 'Aurora', 'Pulse', 'Fragment', 'Passage', 'Haze',
  'Spire', 'Lagoon', 'Nebula', 'Grove', 'Circuit', 'Meridian', 'Vista', 'Tundra',
];

const PHOTOGRAPHERS = [
  'Ava Lindqvist', 'Mateo Rivera', 'Hana Okada', 'Liam Brennan', 'Priya Nair',
  'Noah Fischer', 'Sofia Marchetti', 'Kenji Watanabe', 'Elena Petrova',
  'Omar Haddad', 'Chloe Dubois', 'Arjun Mehta', 'Isla Campbell', 'Lucas Moreau',
  'Zara Ahmed', 'Tomas Novak', 'Yuki Tanaka', 'Daniel Okafor', 'Mia Kowalski',
  'Rafael Santos',
];

const SIZES = [
  { width: 2160, height: 3840 },
  { width: 2400, height: 4266 },
  { width: 1440, height: 3200 },
  { width: 3840, height: 2160 }, // landscape for variety
  { width: 2560, height: 2560 }, // square for variety
];

// Small deterministic PRNG so the list is identical on every reload.
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rand, arr) => arr[Math.floor(rand() * arr.length)];

function buildWallpaper(index) {
  const rand = mulberry32(index * 9973 + 17);
  const photo = pick(rand, PHOTO_POOL);
  const prov = pick(rand, PROVIDERS);
  const size = pick(rand, SIZES);
  const photographer = pick(rand, PHOTOGRAPHERS);
  // Unique title for up to ADJECTIVES.length * NOUNS.length (900) entries,
  // then a numeric suffix keeps them unique beyond that.
  const n = index - 1;
  const combo = ADJECTIVES[n % ADJECTIVES.length] + ' ' + NOUNS[Math.floor(n / ADJECTIVES.length) % NOUNS.length];
  const round = Math.floor(n / (ADJECTIVES.length * NOUNS.length));
  const title = round > 0 ? `${combo} ${round + 1}` : combo;
  const extraCat = pick(rand, ['cinematic', 'abstract', 'travel', 'minimal', 'dark']);
  const categories = photo.cat === extraCat ? [photo.cat] : [photo.cat, extraCat];

  const orientation =
    size.width > size.height ? 'landscape' : size.width === size.height ? 'square' : 'portrait';

  // picsum.photos returns a different, deterministic image per seed,
  // so every generated wallpaper looks unique in the grid.
  const seed = `ws_${index}`;
  const previewH = Math.round((800 * size.height) / size.width);
  const previewUrl = `https://picsum.photos/seed/${seed}/800/${previewH}`;
  const originalUrl = `https://picsum.photos/seed/${seed}/${size.width}/${size.height}`;

  const quality = Math.round((0.85 + rand() * 0.14) * 100) / 100;

  return {
    id: `ws_${String(index).padStart(3, '0')}`,
    featured: rand() < 0.12,
    source: {
      provider: prov.provider,
      externalId: `${prov.provider}_${photo.id.replace('photo-', '')}_${index}`,
      previewUrl,
      originalUrl,
      photographer,
      attributionUrl: prov.attributionUrl,
      downloadUrl: originalUrl,
    },
    license: {
      type: prov.license.type,
      url: prov.license.url,
      commercialUse: true,
      redistributionAllowed: true,
      attributionRequired: prov.license.attributionRequired,
      verifiedAt: '2026-12-04T00:00:00Z',
    },
    metadata: {
      title,
      categories,
      width: size.width,
      height: size.height,
      orientation,
      dominantColor: photo.color,
      tags: [...photo.tags, ...categories],
    },
    moderation: {
      status: 'approved',
      qualityScore: quality,
      contentClassification: ['photography', photo.cat],
    },
  };
}

const GENERATED_WALLPAPERS = Array.from({ length: GENERATED_COUNT }, (_, i) =>
  buildWallpaper(BASE_WALLPAPERS.length + i + 1)
);

// Offline samples only: provider/photographer/licence in the raw entries
// above are invented placeholders, so strip them before anything can
// present them as real attribution or a verified licence.
function asOfflineSample(item) {
  return {
    ...item,
    isMock: true,
    source: {
      ...item.source,
      provider: 'mock',
      photographer: 'Offline sample (mock)',
      attributionUrl: null,
    },
    license: {
      type: 'Mock / unverified',
      url: null,
      commercialUse: null,
      redistributionAllowed: null,
      attributionRequired: null,
      verifiedAt: null,
    },
  };
}

export const MOCK_WALLPAPERS = [
  ...BASE_WALLPAPERS,
  ...GENERATED_WALLPAPERS,
].map(asOfflineSample);