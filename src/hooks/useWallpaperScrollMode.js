import { useCallback, useEffect, useState } from 'react';
import {
  getWallpaperScrollMode,
  SCROLL_MODES,
  setWallpaperScrollMode,
} from '../services/scrollMode';

export function useWallpaperScrollMode() {
  const [scrollMode, setScrollModeState] = useState(SCROLL_MODES.SCROLL);

  useEffect(() => {
    let cancelled = false;
    getWallpaperScrollMode().then(mode => {
      if (!cancelled) {
        setScrollModeState(mode);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleScrollMode = useCallback(() => {
    setScrollModeState(prev => {
      const next =
        prev === SCROLL_MODES.SCROLL ? SCROLL_MODES.FIXED : SCROLL_MODES.SCROLL;
      setWallpaperScrollMode(next);
      return next;
    });
  }, []);

  return { scrollMode, toggleScrollMode };
}
