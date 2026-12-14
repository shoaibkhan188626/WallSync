// Non-destructive wallpaper edits (Phase 5). The original image is never
// modified: edits are previewed as overlays in JS and rendered natively
// (Kotlin) only when applying or saving an edited copy to the gallery.
//
// Ranges are the contract with the native renderer — keep in sync with
// WallpaperEngine.Edits in android/.../wallpaper/WallpaperEngine.kt.
export const EDIT_LIMITS = {
  dim: { min: 0, max: 0.85, default: 0 }, // black overlay strength
  vignette: { min: 0, max: 0.85, default: 0 }, // darkened edges strength
  contrast: { min: 0.5, max: 1.5, default: 1 }, // colour-matrix contrast factor
  blur: { min: 0, max: 25, default: 0 }, // approximate blur radius (px-ish)
};

export const DEFAULT_EDITS = Object.freeze({
  dim: EDIT_LIMITS.dim.default,
  vignette: EDIT_LIMITS.vignette.default,
  contrast: EDIT_LIMITS.contrast.default,
  blur: EDIT_LIMITS.blur.default,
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
  return {
    dim: clamp(source.dim ?? DEFAULT_EDITS.dim, EDIT_LIMITS.dim),
    vignette: clamp(source.vignette ?? DEFAULT_EDITS.vignette, EDIT_LIMITS.vignette),
    contrast: clamp(source.contrast ?? DEFAULT_EDITS.contrast, EDIT_LIMITS.contrast),
    blur: clamp(source.blur ?? DEFAULT_EDITS.blur, EDIT_LIMITS.blur),
  };
}

export function hasEdits(edits) {
  const e = normalizeEdits(edits);
  return (
    e.dim > 0.001 ||
    e.vignette > 0.001 ||
    Math.abs(e.contrast - 1) > 0.001 ||
    e.blur > 0.001
  );
}

// Positional args for the native bridge: (dim, vignette, contrast, blur).
export function editsToNativeArgs(edits) {
  const e = normalizeEdits(edits);
  return [e.dim, e.vignette, e.contrast, e.blur];
}

export function describeEdits(edits) {
  const e = normalizeEdits(edits);
  if (!hasEdits(e)) {
    return 'No edits';
  }
  const parts = [];
  if (e.dim > 0.001) {
    parts.push(`Dim ${Math.round(e.dim * 100)}%`);
  }
  if (e.vignette > 0.001) {
    parts.push(`Vignette ${Math.round(e.vignette * 100)}%`);
  }
  if (Math.abs(e.contrast - 1) > 0.001) {
    parts.push(`Contrast ${Math.round(e.contrast * 100)}%`);
  }
  if (e.blur > 0.001) {
    parts.push(`Blur ${Math.round(e.blur)}`);
  }
  return parts.join(' · ');
}
