/**
 * Pure helpers for Wallpaper Details swipe actions.
 *
 * Kept free of React Native imports so gesture thresholds, list
 * bounds and tap disambiguation are unit-testable without rendering
 * the screen. The screen owns animation/state; this module only
 * decides what a gesture means.
 */

// Horizontal swipe: a deliberate drag, or a shorter fast flick.
// Dominance ratio keeps diagonal sheet/rail scrolls (which start on
// the sheet, not the canvas) and sloppy vertical drags from being
// read as next/previous.
export const SWIPE_HORIZONTAL_DISTANCE = 64;
export const SWIPE_FLICK_DISTANCE = 32;
export const SWIPE_FLICK_VELOCITY = 0.55; // px/ms, PanResponder units
// Swipe-down-to-close asks for more travel than next/previous: it
// leaves the screen, so it should never fire by accident.
export const SWIPE_CLOSE_DISTANCE = 96;
export const SWIPE_CLOSE_FLICK_DISTANCE = 56;
export const SWIPE_CLOSE_VELOCITY = 0.8;
export const SWIPE_DOMINANCE_RATIO = 1.6;
// Above this scale the canvas is zoomed: one-finger drags pan the
// image and swipe actions stay out of the way.
export const SWIPE_ZOOM_THRESHOLD = 1.02;
export const DOUBLE_TAP_WINDOW_MS = 260;
// Route params carry a window around the tapped wallpaper, not the
// whole (possibly 100+) loaded list. Swipe stays inside the loaded
// snapshot — Details never paginates the source feed itself.
export const DETAILS_CONTEXT_WINDOW = 25;

const isWallpaperLike = item =>
  Boolean(item && typeof item === 'object' && item.id && item.source);

/**
 * Build the list context passed through navigation when opening
 * Details from a grid. Returns null when the wallpaper is not in
 * the list (caller then opens Details without swipe neighbours).
 */
export function buildDetailsListContext(items, wallpaper, source = 'list') {
  if (!Array.isArray(items) || !wallpaper?.id) {
    return null;
  }
  const clean = items.filter(isWallpaperLike);
  const index = clean.findIndex(item => item.id === wallpaper.id);
  if (index < 0) {
    return null;
  }
  const start = Math.max(0, index - DETAILS_CONTEXT_WINDOW);
  const end = Math.min(clean.length, index + DETAILS_CONTEXT_WINDOW + 1);
  return {
    items: clean.slice(start, end),
    index: index - start,
    source,
  };
}

/**
 * Validate a list context arriving via route params. The current
 * wallpaper is authoritative: if the stored index does not point
 * at it, re-find it by id; if it is absent, there is no context.
 */
export function normalizeDetailsListContext(context, wallpaper) {
  if (!context || !Array.isArray(context.items) || !wallpaper?.id) {
    return null;
  }
  const items = context.items.filter(isWallpaperLike);
  if (items.length === 0) {
    return null;
  }
  let index = Number.isInteger(context.index) ? context.index : -1;
  if (items[index]?.id !== wallpaper.id) {
    index = items.findIndex(item => item.id === wallpaper.id);
  }
  if (index < 0) {
    return null;
  }
  return {
    items,
    index,
    source: typeof context.source === 'string' ? context.source : 'list',
  };
}

/**
 * Decide what a finished one-finger drag means.
 * Returns 'next' | 'previous' | 'close' | 'none'.
 * Swipe left (dx < 0) advances to the next wallpaper, matching
 * gallery convention; swipe right goes back.
 */
export function resolveDetailsSwipe({
  dx = 0,
  dy = 0,
  vx = 0,
  vy = 0,
  scale = 1,
} = {}) {
  if (scale > SWIPE_ZOOM_THRESHOLD) {
    return 'none';
  }
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  const horizontal =
    absX >= SWIPE_DOMINANCE_RATIO * Math.max(absY, 1) &&
    (absX >= SWIPE_HORIZONTAL_DISTANCE ||
      (absX >= SWIPE_FLICK_DISTANCE && Math.abs(vx) >= SWIPE_FLICK_VELOCITY));
  if (horizontal) {
    return dx < 0 ? 'next' : 'previous';
  }

  const close =
    dy > 0 &&
    dy >= SWIPE_DOMINANCE_RATIO * Math.max(absX, 1) &&
    (dy >= SWIPE_CLOSE_DISTANCE ||
      (dy >= SWIPE_CLOSE_FLICK_DISTANCE && vy >= SWIPE_CLOSE_VELOCITY));
  if (close) {
    return 'close';
  }

  return 'none';
}

/**
 * Neighbour lookup with honest bounds: no wrap-around. `moved`
 * false means the swipe hit the start/end of the loaded list.
 */
export function resolveNeighbourIndex(index, direction, length) {
  if (!Number.isInteger(index) || !Number.isInteger(length) || length <= 0) {
    return { index: 0, moved: false, atStart: true, atEnd: true };
  }
  const delta = direction === 'next' ? 1 : direction === 'previous' ? -1 : 0;
  const next = index + delta;
  if (delta === 0 || next < 0 || next >= length) {
    return {
      index,
      moved: false,
      atStart: index <= 0,
      atEnd: index >= length - 1,
    };
  }
  return {
    index: next,
    moved: true,
    atStart: next <= 0,
    atEnd: next >= length - 1,
  };
}

/**
 * Tap disambiguation. A first tap is 'single' (the screen delays
 * the HUD toggle by the double-tap window so a second tap can
 * cancel it); a second tap inside the window is a double-tap:
 * favourite when unzoomed, reset zoom when zoomed (the previous
 * double-tap-to-zoom-in is replaced by pinch + favourite).
 */
export function resolveTap({ now = 0, lastTapAt = 0, scale = 1 } = {}) {
  const isDouble = lastTapAt > 0 && now - lastTapAt < DOUBLE_TAP_WINDOW_MS;
  if (!isDouble) {
    return 'single';
  }
  return scale > SWIPE_ZOOM_THRESHOLD
    ? 'double-reset-zoom'
    : 'double-favourite';
}
