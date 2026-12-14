// Persistent HD badge state for Wallpaper Details (pure logic).
//
// The badge used to exist only while the full-resolution original was
// loading, then vanished — so the user could never tell whether they
// were looking at the HD original or a preview, and it spun even when
// there was no distinct original to wait for. States now:
//   loading — a distinct original exists and is still loading
//             (the only state with a spinner)
//   loaded  — that distinct original actually loaded; the resolution
//             label comes from metadata only when both dimensions are
//             known, never invented
//   preview — no distinct original (same URL as the preview, or none),
//             or the original failed: what is on screen is the
//             preview, labelled honestly as such. Metadata dimensions
//             are NOT shown here — they describe the original, not the
//             preview pixels being displayed.

export function hasDistinctOriginal(source) {
  return Boolean(
    source?.originalUrl && source.originalUrl !== source.previewUrl,
  );
}

export function knownDimensions(metadata) {
  const width = Number(metadata?.width);
  const height = Number(metadata?.height);
  return width > 0 && height > 0
    ? { width: Math.round(width), height: Math.round(height) }
    : null;
}

export function resolveHdBadge({
  source,
  metadata,
  fullLoaded = false,
  fullFailed = false,
} = {}) {
  if (!hasDistinctOriginal(source)) {
    return {
      state: 'preview',
      label: 'Preview',
      showSpinner: false,
      showCheck: false,
      accessibilityLabel:
        'Showing preview image — no separate full-resolution original',
    };
  }
  if (fullFailed) {
    return {
      state: 'preview',
      label: 'Preview',
      showSpinner: false,
      showCheck: false,
      accessibilityLabel:
        'Full-resolution image failed to load — showing preview',
    };
  }
  if (!fullLoaded) {
    return {
      state: 'loading',
      label: 'HD',
      showSpinner: true,
      showCheck: false,
      accessibilityLabel: 'Loading full-resolution image',
    };
  }
  const dimensions = knownDimensions(metadata);
  return {
    state: 'loaded',
    label: dimensions
      ? `HD · ${dimensions.width} × ${dimensions.height}`
      : 'HD',
    showSpinner: false,
    showCheck: true,
    accessibilityLabel: dimensions
      ? `Full-resolution image loaded, ${dimensions.width} by ${dimensions.height}`
      : 'Full-resolution image loaded',
  };
}
