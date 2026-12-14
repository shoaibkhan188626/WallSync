// Phase D lock/home-screen preview helpers. Pure formatting + layout
// constants so they can be unit-tested without rendering.

export const PREVIEW_MODES = ['off', 'lock', 'home'];

/** Tap cycles off -> lock -> home -> off. Unknown values reset to lock. */
export function nextPreviewMode(mode) {
  const index = PREVIEW_MODES.indexOf(mode);
  return index === -1 ? 'lock' : PREVIEW_MODES[(index + 1) % PREVIEW_MODES.length];
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "9:41" — 12-hour, no leading zero, like Android lock screens. */
export function formatPreviewClock(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return '--:--';
  }
  const hours = d.getHours() % 12 || 12;
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/** "Tuesday, 15 December" */
export function formatPreviewDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Milliseconds until the next minute boundary, for clock updates. */
export function msUntilNextMinute(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return 60_000;
  }
  return 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds());
}

// Overlay layout (dp). Proportions approximate a typical Android lock
// screen; the point is judging subject placement behind clock/icons,
// not pixel-matching any one OEM skin.
export const LOCK_PREVIEW_LAYOUT = Object.freeze({
  statusBarHeight: 28,
  clockTopOffset: 72,
  clockFontSize: 76,
  dateFontSize: 17,
  notificationMaxWidth: 360,
  shortcutSize: 52,
  homeIconSize: 56,
  homeColumns: 4,
});
