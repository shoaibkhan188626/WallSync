import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import AsyncStorage from '@react-native-async-storage/async-storage';

const FAVORITES_STORAGE_KEY = '@wallsync/favorites_v1';
const COLLECTIONS_STORAGE_KEY = '@wallsync/collections_v1';

export const FavoritesContext = createContext(null);

export function FavoritesProvider({ children }) {
  const [favoriteIds, setFavoriteIds] = useState([]);
  const [collections, setCollections] = useState([]);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const loadVault = async () => {
      try {
        const [rawFavorites, rawCollections] = await Promise.all([
          AsyncStorage.getItem(FAVORITES_STORAGE_KEY),
          AsyncStorage.getItem(COLLECTIONS_STORAGE_KEY),
        ]);

        if (!isMounted) {
          return;
        }

        if (rawFavorites) {
          const parsedFavs = JSON.parse(rawFavorites);
          if (Array.isArray(parsedFavs)) {
            setFavoriteIds(parsedFavs);
          }
        }

        if (rawCollections) {
          const parsedCols = JSON.parse(rawCollections);
          if (Array.isArray(parsedCols)) {
            setCollections(parsedCols);
          }
        }
      } catch (error) {
        console.warn('[FavoritesProvider] failed to load vault:', error);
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

  const persistFavorites = useCallback(async nextIds => {
    try {
      await AsyncStorage.setItem(
        FAVORITES_STORAGE_KEY,
        JSON.stringify(nextIds),
      );
    } catch (error) {
      console.warn('[FavoritesProvider] Failed to save favorites:', error);
    }
  }, []);

  const persistCollections = useCallback(async nextCollections => {
    try {
      await AsyncStorage.setItem(
        COLLECTIONS_STORAGE_KEY,
        JSON.stringify(nextCollections),
      );
    } catch (error) {
      console.warn('[FavoritesProvider] Failed to save collections:', error);
    }
  }, []);

  const toggleFavorite = useCallback(
    wallpaperId => {
      setFavoriteIds(prev => {
        const exists = prev.includes(wallpaperId);
        const next = exists
          ? prev.filter(id => id !== wallpaperId)
          : [wallpaperId, ...prev];
        persistFavorites(next);
        return next;
      });
    },
    [persistFavorites],
  );

  const isFavorite = useCallback(
    wallpaperId => favoriteIds.includes(wallpaperId),
    [favoriteIds],
  );

  const createCollection = useCallback(
    name => {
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
        persistCollections(next);
        return next;
      });
      return newCollection;
    },
    [persistCollections],
  );

  const renameCollection = useCallback(
    (collectionId, nextName) => {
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
        persistCollections(next);
        return next;
      });
    },
    [persistCollections],
  );

  const deleteCollection = useCallback(
    collectionId => {
      setCollections(prev => {
        const next = prev.filter(col => col.id !== collectionId);
        persistCollections(next);
        return next;
      });
    },
    [persistCollections],
  );

  const toggleWallpaperInCollection = useCallback(
    (collectionId, wallpaperId) => {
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
        persistCollections(next);
        return next;
      });
    },
    [persistCollections],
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
      isReady,
    ],
  );

  return (
    <FavoritesContext.Provider value={value}>
      {children}
    </FavoritesContext.Provider>
  );
}
