// Licence & attribution copy (Phase A). Summaries state only what the
// backend licence allowlist actually enforces: CC0 / Public Domain Mark
// / CC BY / CC BY-SA items pass the quality gate, everything else
// (NC, ND, unknown) is rejected, plus NASA public domain and the
// Unsplash License. Per-wallpaper credit comes from the payload itself
// (source.photographer, source.attributionUrl, license.type/url).

export const PROVIDER_LICENCES = [
  {
    id: 'nasa',
    label: 'NASA',
    summary:
      'NASA imagery is generally in the public domain and not subject to copyright in the United States.',
    url: 'https://www.nasa.gov/multimedia/guidelines/index.html',
  },
  {
    id: 'openverse',
    label: 'Openverse',
    summary:
      'An index of openly licensed media. WallSync only accepts items licensed CC0, Public Domain Mark, CC BY or CC BY-SA; the exact licence and creator are shown on each wallpaper.',
    url: 'https://openverse.org/',
  },
  {
    id: 'wikimedia',
    label: 'Wikimedia Commons',
    summary:
      'Per-file licences. WallSync only accepts files licensed CC0, Public Domain Mark, CC BY or CC BY-SA; the exact licence and creator are shown on each wallpaper.',
    url: 'https://commons.wikimedia.org/',
  },
  {
    id: 'unsplash',
    label: 'Unsplash',
    summary: 'Photos are provided under the Unsplash License.',
    url: 'https://unsplash.com/license',
  },
  {
    id: 'artic',
    label: 'Art Institute of Chicago',
    summary:
      'Only public-domain (CC0) artworks from the Art Institute of Chicago open access collection are shown.',
    url: 'https://www.artic.edu/open-access/open-access-images',
  },
  {
    id: 'inaturalist',
    label: 'iNaturalist',
    summary:
      'Only research-grade observations whose photos are licensed CC0, CC BY or CC BY-SA are shown; the photographer is credited on each wallpaper.',
    url: 'https://www.inaturalist.org/',
  },
  {
    id: 'smithsonian',
    label: 'Smithsonian',
    summary:
      'Only CC0 media from Smithsonian Open Access is shown.',
    url: 'https://www.si.edu/openaccess',
  },
  {
    id: 'wallsync-ai',
    label: 'WallSync AI',
    summary:
      'Original AI-generated artwork created for WallSync. No third-party characters or franchises; free to use as your wallpaper.',
    url: 'https://github.com/shoaibkhan188626/WallSync',
  },
];

const PROVIDER_LABELS = Object.fromEntries(
  PROVIDER_LICENCES.map(p => [p.id, p.label]),
);

export function providerLabel(providerId) {
  return PROVIDER_LABELS[String(providerId || '').toLowerCase()] || null;
}

function httpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

// Rows for the Details attribution view, built only from payload fields
// that are actually present — missing data is omitted, never invented.
export function buildAttribution(wallpaper) {
  const source = wallpaper?.source || {};
  const license = wallpaper?.license || {};
  const rows = [];
  if (wallpaper?.metadata?.title) {
    rows.push({ label: 'Title', value: wallpaper.metadata.title });
  }
  if (source.photographer) {
    rows.push({ label: 'Creator', value: source.photographer });
  }
  const provider = providerLabel(source.provider);
  if (provider) {
    rows.push({ label: 'Source', value: provider });
  }
  if (license.type) {
    rows.push({ label: 'Licence', value: license.type });
  }
  return {
    rows,
    licenceUrl: httpUrl(license.url),
    attributionUrl: httpUrl(source.attributionUrl),
    attributionRequired: Boolean(license.attributionRequired),
  };
}
