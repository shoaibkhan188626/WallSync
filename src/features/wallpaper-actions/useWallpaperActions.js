import { useCallback, useState } from 'react';
import { useFavorites } from '../../hooks/useFavorites';

/**
 * Long-press action-sheet wiring shared by every wallpaper grid:
 *   const { openWallpaperActions, actionSheetProps } =
 *     useWallpaperActions(navigation);
 *   <WallpaperCard onLongPress={openWallpaperActions} ... />
 *   <WallpaperActionSheet {...actionSheetProps} />
 * Favourite state/toggle come from the same context the grids use,
 * so the sheet label is always state-aware.
 */
export function useWallpaperActions(navigation) {
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const [wallpaper, setWallpaper] = useState(null);
  const [visible, setVisible] = useState(false);

  const openWallpaperActions = useCallback(item => {
    setWallpaper(item);
    setVisible(true);
  }, []);

  const closeWallpaperActions = useCallback(() => {
    setVisible(false);
  }, []);

  return {
    openWallpaperActions,
    closeWallpaperActions,
    actionSheetProps: {
      wallpaper,
      visible,
      onClose: closeWallpaperActions,
      navigation,
      isFavorite: wallpaper ? isFavorite(wallpaper.id) : false,
      onToggleFavorite: item => isReady && toggleFavorite(item),
    },
  };
}
