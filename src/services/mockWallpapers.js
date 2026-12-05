// Canonical Wallpaper Data Model placeholder catalog for Phase 2 UI development.
// Replace/augment with live Cloudflare Workers backend responses in Phase 4.

export const MOCK_WALLPAPERS = [
  {
    id: 'ws_001',
    featured: true,
    source: {
      provider: 'unsplash',
      externalId: 'photo-1506744038136-46273834b3fb',
      previewUrl:
        'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=2160&q=95',
      photographer: 'Bailey Zindel',
      attributionUrl: 'https://unsplash.com/@baileyzindel',
      downloadUrl:
        'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=2160&q=95',
      photographer: 'NASA / JPL-Caltech',
      attributionUrl: 'https://images.nasa.gov/',
      downloadUrl:
        'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=2160&q=95',
      photographer: 'Tobias Tullius',
      attributionUrl: 'https://commons.wikimedia.org/',
      downloadUrl:
        'https://images.unsplash.com/photo-1513694203232-719a280e022f?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=2160&q=95',
      photographer: 'Campbell Boulanger',
      attributionUrl: 'https://openverse.org/',
      downloadUrl:
        'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=2160&q=95',
      photographer: 'Lukasz Szmigiel',
      attributionUrl: 'https://unsplash.com/@szmigieldesign',
      downloadUrl:
        'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?w=2160&q=95',
      photographer: 'Richard Lee',
      attributionUrl: 'https://commons.wikimedia.org/',
      downloadUrl:
        'https://images.unsplash.com/photo-1543549790-8b5f4a028cfb?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=2160&q=95',
      photographer: 'Su San Lee',
      attributionUrl: 'https://openverse.org/',
      downloadUrl:
        'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=2160&q=95',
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
      previewUrl:
        'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&q=80',
      originalUrl:
        'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=2160&q=95',
      photographer: 'NASA Earth Observatory',
      attributionUrl: 'https://images.nasa.gov/',
      downloadUrl:
        'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=2160&q=95',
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
