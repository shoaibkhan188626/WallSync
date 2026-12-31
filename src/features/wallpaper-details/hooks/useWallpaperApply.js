import { useState } from 'react';
import {
  applyWallpaperFromUri,
  saveWallpaperToGallery,
} from '../../../services/wallpaperService';
import { recordApply } from '../../../services/historyService';
import { shareWallpaper } from '../../../services/shareService';
import { hasEdits } from '../../../utils/customization';

/**
 * Apply / download / share actions for Wallpaper Details, with
 * their in-flight flags. Status copy and history recording are
 * identical to the pre-split screen handlers.
 */
export function useWallpaperApply({
  wallpaper,
  edits,
  currentCrop,
  showStatus,
  onApplyStart,
  scrollMode = 'scroll',
  editedUri = null,
}) {
  const [applying, setApplying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const { source, metadata } = wallpaper;

  const handleApplyTarget = async (targetKey, targetLabel) => {
    onApplyStart?.();
    setApplying(true);
    showStatus(`Applying to ${targetLabel}...`, 'primary', false);

    try {
      const targetUri = editedUri || source.originalUrl || source.previewUrl;
      const crop = currentCrop();
      await applyWallpaperFromUri(
        targetUri,
        targetKey,
        crop,
        edits,
        scrollMode,
      );
      // Phase A history: fire-and-forget, never block the apply result.
      recordApply({
        wallpaper,
        target: targetKey,
        crop,
        edits,
        origin: 'manual',
      }).catch(() => {});
      showStatus(`Applied to ${targetLabel}.`, 'success');
    } catch (error) {
      showStatus(error?.message || 'Failed to apply wallpaper.', 'danger');
    } finally {
      setApplying(false);
    }
  };

  // Phase 6: save to Pictures/WallSync. Unedited saves keep the original
  // bytes; with studio edits the framed, edited render is saved instead.
  const handleDownload = async () => {
    setDownloading(true);
    showStatus('Saving to gallery...', 'primary', false);
    try {
      const targetUri = editedUri || source.originalUrl || source.previewUrl;
      await saveWallpaperToGallery(targetUri, {
        title: metadata.title,
        provider: source.provider,
        crop: currentCrop(),
        edits,
      });
      showStatus(
        hasEdits(edits)
          ? 'Edited copy saved to Pictures/WallSync.'
          : 'Saved to Pictures/WallSync.',
        'success',
      );
    } catch (error) {
      showStatus(error?.message || 'Failed to save wallpaper.', 'danger');
    } finally {
      setDownloading(false);
    }
  };

  // Phase C share-out: image + attribution text (native FileProvider
  // share, text+link fallback inside the service). Attribution is
  // always attached — a licence condition for CC BY items.
  const handleShare = async () => {
    setSharing(true);
    try {
      await shareWallpaper(wallpaper);
    } catch (error) {
      showStatus(error?.message || 'Could not share this wallpaper.', 'danger');
    } finally {
      setSharing(false);
    }
  };

  return {
    applying,
    downloading,
    sharing,
    handleApplyTarget,
    handleDownload,
    handleShare,
  };
}
