import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { isPlainStoredObject, storage } from '../../services/storage';
import { MOCK_WALLPAPERS } from '../../services/mockWallpapers';
import {
  makeCollectionId,
  sanitizeCollections,
  sanitizeFavoriteIds,
  sanitizeSavedWallpapers,
} from './favoritesStorage';

const FAVORITES_STORAGE_KEY = '@wallsync/favorites_v1';
const COLLECTIONS_STORAGE_KEY = '@wallsync/collections_v1';
const SAVED_ITEMS_STORAGE_KEY = '@wallsync/saved_wallpapers_v1';

export const FavoritesContext = createContext(null);

export function FavoritesProvider({ children }) {
  const [favoriteIds, setFavoriteIds] = useState([]);
  const [collections, setCollections] = useState([]);
  const [savedWallpapersMap, setSavedWallpapersMap] = useState({});
  const [isReady, setIsReady] = useState(false);
  // loading | ready | failed | recovered — persistence and
  // mutations stay disabled unless hydration succeeded (ready/
  // recovered), so a transient storage failure can never save
  // empty defaults over favourites that were never loaded.
  const [hydrationState, setHydrationState] = useState('loading');
  const [hydrationAttempt, setHydrationAttempt] = useState(0);
  const retryHydration = useCallback(() => {
    setHydrationState('loading');
    setHydrationAttempt(n => n + 1);
  }, []);

  useEffect(() => {
    let isMounted = true;

    const loadVault = async () => {
      try {
        const results = await Promise.all([
          storage.getJSONResult(FAVORITES_STORAGE_KEY, [], Array.isArray),
          storage.getJSONResult(COLLECTIONS_STORAGE_KEY, [], Array.isArray),
          storage.getJSONResult(
            SAVED_ITEMS_STORAGE_KEY,
            {},
            isPlainStoredObject,
          ),
        ]);
        if (!isMounted) return;
        if (results.some(r => r.status === 'failed')) {
          // Keep isReady false: no persistence, no mutations, and
          // retryHydration() can re-attempt the load.
          setHydrationState('failed');
          return;
        }
        setFavoriteIds(sanitizeFavoriteIds(results[0].value));
        setCollections(sanitizeCollections(results[1].value));
        setSavedWallpapersMap(sanitizeSavedWallpapers(results[2].value));
        setHydrationState(
          results.some(r => r.status === 'recovered') ? 'recovered' : 'ready',
        );
        setIsReady(true);
      } catch (error) {
        console.warn('[FavoritesProvider] Failed to load vault:', error);
        if (isMounted) setHydrationState('failed');
      }
    };

    loadVault();

    return () => {
      isMounted = false;
    };
  }, [hydrationAttempt]);

  useEffect(() => {
    if (!isReady) {
      return;
    }
    storage
      .setJSON(FAVORITES_STORAGE_KEY, favoriteIds, Array.isArray)
      .catch(error =>
        console.warn('[FavoritesProvider] Failed to save favorites:', error),
      );
  }, [favoriteIds, isReady]);

  useEffect(() => {
    if (!isReady) {
      return;
    }
    storage
      .setJSON(COLLECTIONS_STORAGE_KEY, collections, Array.isArray)
      .catch(error =>
        console.warn('[FavoritesProvider] Failed to save collections:', error),
      );
  }, [collections, isReady]);

  useEffect(() => {
    if (!isReady) {
      return;
    }
    storage
      .setJSON(SAVED_ITEMS_STORAGE_KEY, savedWallpapersMap, isPlainStoredObject)
      .catch(error =>
        console.warn(
          '[FavoritesProvider] Failed to save wallpaper snapshot:',
          error,
        ),
      );
  }, [savedWallpapersMap, isReady]);

  const cacheWallpaperSnapshot = useCallback(
    wallpaper => {
      if (!wallpaper?.id) {
        return;
      }
      setSavedWallpapersMap(prev => {
        return { ...prev, [wallpaper.id]: wallpaper };
      });
    },
    [],
  );

  const toggleFavorite = useCallback(
    wallpaperOrId => {
      if (!isReady) return;
      const isObject =
        typeof wallpaperOrId === 'object' && wallpaperOrId !== null;
      const wallpaperId = isObject ? wallpaperOrId.id : wallpaperOrId;
      if (!wallpaperId) {
        return;
      }

      if (isObject) {
        cacheWallpaperSnapshot(wallpaperOrId);
      }

      setFavoriteIds(prev => {
        const exists = prev.includes(wallpaperId);
        const next = exists
          ? prev.filter(id => id !== wallpaperId)
          : [wallpaperId, ...prev];
        return next;
      });
    },
    [isReady, cacheWallpaperSnapshot],
  );

  const isFavorite = useCallback(
    wallpaperId => favoriteIds.includes(wallpaperId),
    [favoriteIds],
  );

  const getSavedWallpaperById = useCallback(
    wallpaperId =>
      savedWallpapersMap[wallpaperId] ||
      MOCK_WALLPAPERS.find(item => item.id === wallpaperId) ||
      null,
    [savedWallpapersMap],
  );

  const createCollection = useCallback(
    name => {
      if (!isReady) return null;
      const trimmed = name.trim();
      if (!trimmed) {
        return null;
      }

      const newCollection = {
        id: makeCollectionId(),
        name: trimmed,
        wallpaperIds: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      setCollections(prev => {
        const next = [newCollection, ...prev];
        return next;
      });

      return newCollection;
    },
    [isReady],
  );

  const renameCollection = useCallback(
    (collectionId, nextName) => {
      if (!isReady) return;
      const trimmed = nextName.trim();
      if (!trimmed) {
        return;
      }

      setCollections(prev => {
        const next = prev.map(col =>
          col.id === collectionId
            ? { ...col, name: trimmed, updatedAt: new Date().toISOString() }
            : col,
        );
        return next;
      });
    },
    [isReady],
  );

  const deleteCollection = useCallback(
    collectionId => {
      if (!isReady) return;
      setCollections(prev => {
        const next = prev.filter(col => col.id !== collectionId);
        return next;
      });
    },
    [isReady],
  );

  const toggleWallpaperInCollection = useCallback(
    (collectionId, wallpaperOrId) => {
      if (!isReady) return;
      const isObject =
        typeof wallpaperOrId === 'object' && wallpaperOrId !== null;
      const wallpaperId = isObject ? wallpaperOrId.id : wallpaperOrId;
      if (!wallpaperId) {
        return;
      }

      if (isObject) {
        cacheWallpaperSnapshot(wallpaperOrId);
      }

      setCollections(prev => {
        const next = prev.map(col => {
          if (col.id !== collectionId) {
            return col;
          }
          const exists = col.wallpaperIds.includes(wallpaperId);
          const updatedIds = exists
            ? col.wallpaperIds.filter(id => id !== wallpaperId)
            : [wallpaperId, ...col.wallpaperIds];

          return {
            ...col,
            wallpaperIds: updatedIds,
            updatedAt: new Date().toISOString(),
          };
        });
        return next;
      });
    },
    [isReady, cacheWallpaperSnapshot],
  );

  const value = useMemo(
    () => ({
      favoriteIds,
      isFavorite,
      toggleFavorite,
      collections,
      createCollection,
      renameCollection,
      deleteCollection,
      toggleWallpaperInCollection,
      getSavedWallpaperById,
      savedWallpapersMap,
      isReady,
      hydrationState,
      retryHydration,
    }),
    [
      favoriteIds,
      isFavorite,
      toggleFavorite,
      collections,
      createCollection,
      renameCollection,
      deleteCollection,
      toggleWallpaperInCollection,
      getSavedWallpaperById,
      savedWallpapersMap,
      isReady,
      hydrationState,
      retryHydration,
    ],
  );

  return (
    <FavoritesContext.Provider value={value}>
      {children}
    </FavoritesContext.Provider>
  );
}
