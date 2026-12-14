import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MOCK_WALLPAPERS } from '../../services/mockWallpapers';
import { parseStored, sanitizeCollections, sanitizeFavoriteIds, sanitizeSavedWallpapers } from './favoritesStorage';

const FAVORITES_STORAGE_KEY = '@wallsync/favorites_v1';
const COLLECTIONS_STORAGE_KEY = '@wallsync/collections_v1';
const SAVED_ITEMS_STORAGE_KEY = '@wallsync/saved_wallpapers_v1';

export const FavoritesContext = createContext(null);

export function FavoritesProvider({ children }) {
  const [favoriteIds, setFavoriteIds] = useState([]);
  const [collections, setCollections] = useState([]);
  const [savedWallpapersMap, setSavedWallpapersMap] = useState({});
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const loadVault = async () => {
      try {
        const [rawFavorites, rawCollections, rawSavedItems] = await Promise.all(
          [
            AsyncStorage.getItem(FAVORITES_STORAGE_KEY),
            AsyncStorage.getItem(COLLECTIONS_STORAGE_KEY),
            AsyncStorage.getItem(SAVED_ITEMS_STORAGE_KEY),
          ],
        );

        if (!isMounted) {
          return;
        }

        setFavoriteIds(parseStored(rawFavorites, sanitizeFavoriteIds, []));
        setCollections(parseStored(rawCollections, sanitizeCollections, []));
        setSavedWallpapersMap(parseStored(rawSavedItems, sanitizeSavedWallpapers, {}));
      } catch (error) {
        console.warn('[FavoritesProvider] Failed to load vault:', error);
      } finally {
        if (isMounted) {
          setIsReady(true);
        }
      }
    };

    loadVault();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => { if (isReady) AsyncStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favoriteIds)).catch(e=>console.warn('[FavoritesProvider] Failed to save favorites:',e)); }, [favoriteIds, isReady]);
  useEffect(() => { if (isReady) AsyncStorage.setItem(COLLECTIONS_STORAGE_KEY, JSON.stringify(collections)).catch(e=>console.warn('[FavoritesProvider] Failed to save collections:',e)); }, [collections, isReady]);
  useEffect(() => { if (isReady) AsyncStorage.setItem(SAVED_ITEMS_STORAGE_KEY, JSON.stringify(savedWallpapersMap)).catch(e=>console.warn('[FavoritesProvider] Failed to save wallpaper snapshot:',e)); }, [savedWallpapersMap, isReady]);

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
        id: `col_${Date.now()}`,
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
    ],
  );

  return (
    <FavoritesContext.Provider value={value}>
      {children}
    </FavoritesContext.Provider>
  );
}
