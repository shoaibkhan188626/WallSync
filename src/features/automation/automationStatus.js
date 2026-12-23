// Shared auto-rotation status copy (WS87) so Discover, the
// Settings summary and the Automation panel can never disagree
// about suspended/paused/unconfirmed states. Always formatted
// from the latest config + sync state passed in.
export function formatAutomationStatus({
  config,
  syncState,
  loaded = true,
  loadError = '',
  prefix = false,
  validation = null,
} = {}) {
  const lead = prefix ? 'Auto-rotation ' : '';
  if (loadError) {
    return `${lead}settings could not be loaded — saved settings are unchanged`;
  }
  if (!loaded || !config) {
    return prefix
      ? 'Loading auto-rotation settings…'
      : 'Scheduled wallpaper changes from favourites, a collection, or a live category';
  }
  const source =
    config.sourceType === 'category'
      ? `${config.category} category`
      : config.sourceType;
  if (!config.enabled) {
    if (syncState?.cancellationUnconfirmed) {
      return `${lead}off — could not confirm the previous schedule stopped. It will retry when the app returns to the foreground.`;
    }
    return prefix
      ? 'Auto-rotation off — schedule wallpaper changes in Settings'
      : 'Off — schedule wallpaper changes from favourites, a collection, or a live category';
  }
  const on = prefix
    ? `Auto-rotation on — every ${config.intervalHours}h from ${source} (${config.target})`
    : `On — every ${config.intervalHours}h from ${source} (${config.target})`;
  if (syncState?.cancellationUnconfirmed) {
    return `${on}. Saved — could not confirm the previous schedule paused, so it may still run the old settings. It will retry when the app returns to the foreground.`;
  }
  // WS91: name the actual failure. An invalid favourites/
  // collection config (schedule confirmed-cancelled) is not a
  // category-load failure, and a native sync failure for a local
  // source is not "keeping the previous rotation list" either.
  const invalidReason =
    syncState?.status === 'failed' && validation && !validation.valid
      ? validation.errors?.[0]
      : null;
  if (syncState?.nativeSuspended) {
    if (syncState.status !== 'failed') {
      return `${on}. Previous schedule paused — will sync when the category wallpapers load.`;
    }
    if (invalidReason) {
      return `${on}. Previous schedule paused — ${invalidReason}`;
    }
    if (config.sourceType === 'favourites') {
      return `${on}. Previous schedule paused — add at least one favourite wallpaper first.`;
    }
    if (config.sourceType === 'collection') {
      return `${on}. Previous schedule paused — that collection has no wallpapers yet.`;
    }
    return `${on}. Previous schedule paused — could not load category wallpapers yet; it will retry when the app returns to the foreground.`;
  }
  switch (syncState?.status) {
    case 'pending':
      return `${on}. Syncing when the category wallpapers load…`;
    case 'failed':
      if (invalidReason) {
        return `${on}. ${invalidReason}`;
      }
      return config.sourceType === 'category'
        ? `${on}. Could not sync yet — keeping the previous rotation list; it will retry when the app returns to the foreground.`
        : `${on}. Could not sync yet — it will retry when the app returns to the foreground.`;
    case 'unavailable':
      return `${on}. Native scheduler unavailable — rebuild the Android app.`;
    default:
      return on;
  }
}
