// Non-destructive wallpaper edits. The original image is never
// modified: edits are previewed approximately in JS (overlays)
// and rendered natively (Kotlin) when applying or saving.
//
// Ranges are the contract with the native renderer — keep in
// sync with WallpaperEngine.Edits in
// android/.../wallpaper/WallpaperEngine.kt. The full edit set
// crosses the bridge as one JSON string (editsToNativeJson).
export const EDIT_LIMITS = {
  dim: { min: 0, max: 0.85, default: 0 },
  vignette: { min: 0, max: 0.85, default: 0 },
  contrast: { min: 0.5, max: 1.5, default: 1 },
  blur: { min: 0, max: 25, default: 0 },
  exposure: { min: -1, max: 1, default: 0 },
  brightness: { min: -0.5, max: 0.5, default: 0 },
  highlights: { min: -1, max: 1, default: 0 },
  shadows: { min: -1, max: 1, default: 0 },
  saturation: { min: 0, max: 2, default: 1 },
  vibrance: { min: -1, max: 1, default: 0 },
  temperature: { min: -1, max: 1, default: 0 },
  hue: { min: -180, max: 180, default: 0 },
  sharpness: { min: 0, max: 1, default: 0 },
  fade: { min: 0, max: 1, default: 0 },
  dehaze: { min: 0, max: 1, default: 0 },
  whites: { min: -1, max: 1, default: 0 },
  blacks: { min: -1, max: 1, default: 0 },
  tint: { min: -1, max: 1, default: 0 },
  cropZoom: { min: 1, max: 2.5, default: 1 },
};

export const FILTER_PRESETS = {
  none: { label: 'None', edits: {} },
  vivid: {
    label: 'Vivid',
    edits: { saturation: 1.35, vibrance: 0.3, contrast: 1.12, dehaze: 0.2 },
  },
  mono: { label: 'Mono', edits: { saturation: 0, contrast: 1.15 } },
  warm: {
    label: 'Warm',
    edits: { temperature: 0.45, tint: 0.1, saturation: 1.1 },
  },
  cool: {
    label: 'Cool',
    edits: { temperature: -0.45, tint: -0.05, saturation: 1.05 },
  },
  vintage: {
    label: 'Vintage',
    edits: {
      fade: 0.45,
      saturation: 0.75,
      contrast: 0.92,
      temperature: 0.25,
      vignette: 0.25,
    },
  },
  dramatic: {
    label: 'Dramatic',
    edits: {
      contrast: 1.3,
      blacks: -0.3,
      whites: 0.2,
      dehaze: 0.35,
      vignette: 0.3,
    },
  },
};

export const DEFAULT_EDITS = Object.freeze({
  ...Object.fromEntries(
    Object.entries(EDIT_LIMITS).map(([key, limit]) => [key, limit.default]),
  ),
  filter: 'none',
});

const clamp = (value, { min, max, default: fallback }) => {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, n));
};

export function normalizeEdits(edits = {}) {
  const source = edits && typeof edits === 'object' ? edits : {};
  const normalized = {};
  for (const [key, limit] of Object.entries(EDIT_LIMITS)) {
    normalized[key] = clamp(source[key] ?? limit.default, limit);
  }
  normalized.filter = FILTER_PRESETS[source.filter] ? source.filter : 'none';
  return normalized;
}

export function changedEditKeys(edits) {
  const e = normalizeEdits(edits);
  return Object.keys(EDIT_LIMITS).filter(
    key => Math.abs(e[key] - EDIT_LIMITS[key].default) > 0.001,
  );
}

export function hasEdits(edits) {
  const e = normalizeEdits(edits);
  return changedEditKeys(e).length > 0 || e.filter !== 'none';
}

// Legacy positional args (dim, vignette, contrast, blur), kept
// for older callers/tests; the bridge now takes JSON.
export function editsToNativeArgs(edits) {
  const e = normalizeEdits(edits);
  return [e.dim, e.vignette, e.contrast, e.blur];
}

export function editsToNativeJson(edits) {
  return JSON.stringify(normalizeEdits(edits));
}

/**
 * Apply a filter preset: light/colour adjustments reset to the
 * preset, while framing-level choices (dim, blur, crop zoom)
 * the user already made are preserved.
 */
export function applyFilterPreset(edits, filterName) {
  const current = normalizeEdits(edits);
  const preset = FILTER_PRESETS[filterName] || FILTER_PRESETS.none;
  return normalizeEdits({
    ...DEFAULT_EDITS,
    dim: current.dim,
    blur: current.blur,
    cropZoom: current.cropZoom,
    ...preset.edits,
    filter: FILTER_PRESETS[filterName] ? filterName : 'none',
  });
}

const LABELS = {
  dim: 'Dim',
  vignette: 'Vignette',
  contrast: 'Contrast',
  blur: 'Blur',
  exposure: 'Exposure',
  brightness: 'Brightness',
  highlights: 'Highlights',
  shadows: 'Shadows',
  saturation: 'Saturation',
  vibrance: 'Vibrance',
  temperature: 'Temp',
  hue: 'Hue',
  sharpness: 'Sharpness',
  fade: 'Fade',
  dehaze: 'Dehaze',
  whites: 'Whites',
  blacks: 'Blacks',
  tint: 'Tint',
  cropZoom: 'Crop',
};

export function describeEdits(edits) {
  const e = normalizeEdits(edits);
  if (!hasEdits(e)) {
    return 'No edits';
  }
  const changed = changedEditKeys(e);
  const parts = [];
  if (e.filter !== 'none') {
    parts.push(FILTER_PRESETS[e.filter].label);
  }
  for (const key of changed.slice(0, 3)) {
    parts.push(LABELS[key] || key);
  }
  const extra = changed.length - Math.min(3, changed.length);
  if (extra > 0) {
    parts.push(`+${extra} more`);
  }
  return parts.join(' · ');
}

/**
 * Approximate preview overlays for the JS viewer. The native
 * render is the real per-pixel/matrix result; these translucent
 * washes only hint direction/strength while editing.
 * Returns [{ color, opacity }] in paint order.
 */
export function previewOverlays(edits) {
  const e = normalizeEdits(edits);
  const overlays = [];
  const add = (color, opacity) => {
    const clamped = Math.max(0, Math.min(0.85, opacity));
    if (clamped > 0.003) {
      overlays.push({ color, opacity: clamped });
    }
  };
  // Light: exposure/brightness/highlights/whites lift,
  // shadows/blacks/dim pull down, fade lifts with a milky wash.
  const lift =
    e.exposure * 0.22 +
    e.brightness * 0.45 +
    Math.max(0, e.highlights) * 0.08 +
    Math.max(0, e.whites) * 0.08 +
    Math.max(0, e.shadows) * 0.1 +
    e.fade * 0.16;
  const pull =
    -e.exposure * 0.22 -
    e.brightness * 0.45 +
    Math.max(0, -e.highlights) * 0.08 +
    Math.max(0, -e.whites) * 0.08 +
    Math.max(0, -e.shadows) * 0.1 +
    Math.max(0, -e.blacks) * 0.12 +
    e.dehaze * 0.06;
  add('#FFFFFF', lift);
  add('#000000', pull);
  add('#000000', e.dim);
  // Colour temperature / tint washes.
  if (e.temperature > 0) add('#FF8C42', e.temperature * 0.16);
  if (e.temperature < 0) add('#4A90D9', -e.temperature * 0.16);
  if (e.tint > 0) add('#D94A8C', e.tint * 0.1);
  if (e.tint < 0) add('#4AD97B', -e.tint * 0.1);
  // Desaturation hint: grey wash. Oversaturation/vibrance/hue
  // cannot be previewed with overlays; native render applies.
  if (e.saturation < 1) add('#808080', (1 - e.saturation) * 0.35);
  return overlays;
}
