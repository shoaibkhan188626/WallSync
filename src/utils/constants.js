// Shared by grid cards and Details image layers. Some providers
// (Wikimedia in particular) throttle or reject image requests with a
// generic/absent user agent, so every wallpaper Image sends this —
// previously only Details did and grid previews could silently fail
// or be served degraded.
export const IMAGE_HEADERS = {
  'User-Agent': 'WallSync-Android/1.0 (https://github.com/shoaibkhan188626/WallSync)',
};

export const WALLPAPER_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'nature', label: 'Nature' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'space', label: 'Space' },
  { id: 'automotive', label: 'Automotive' },
  { id: 'wildlife', label: 'Wildlife' },
  { id: 'travel', label: 'Travel' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'abstract', label: 'Abstract' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'anime', label: 'Anime' },
];

export const WALLPAPER_PROVIDERS = [
  { id: 'all', label: 'All Sources' },
  { id: 'nasa', label: 'NASA' },
  { id: 'openverse', label: 'Openverse' },
  { id: 'wikimedia', label: 'Wikimedia' },
  { id: 'unsplash', label: 'Unsplash' },
  { id: 'artic', label: 'Art Institute' },
  { id: 'inaturalist', label: 'iNaturalist' },
  { id: 'smithsonian', label: 'Smithsonian' },
  // Shoaib's own AI-generated pack; backend reports it
  // unavailable until AI_PACK_MANIFEST_URL is configured.
  { id: 'wallsync-ai', label: 'WallSync AI' },
];

// Phase B tone/colour filters (backend /v1/discover + /v1/search
// contract): tone 'all' and colour null mean unfiltered and are
// omitted from the request rather than sent.
export const WALLPAPER_TONES = [
  { id: 'all', label: 'All' },
  { id: 'dark', label: 'Dark' },
  { id: 'amoled', label: 'AMOLED' },
];

export const WALLPAPER_COLORS = [
  { id: 'black', label: 'Black', swatch: '#0B0B0D' },
  { id: 'white', label: 'White', swatch: '#FFFFFF' },
  { id: 'red', label: 'Red', swatch: '#E5484D' },
  { id: 'orange', label: 'Orange', swatch: '#F0762B' },
  { id: 'yellow', label: 'Yellow', swatch: '#F5C518' },
  { id: 'green', label: 'Green', swatch: '#30A46C' },
  { id: 'blue', label: 'Blue', swatch: '#3E7BFA' },
  { id: 'purple', label: 'Purple', swatch: '#8E4EC6' },
  { id: 'pink', label: 'Pink', swatch: '#E93D82' },
];
