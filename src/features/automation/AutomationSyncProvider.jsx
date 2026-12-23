import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, ToastAndroid } from 'react-native';
import { useFavorites } from '../../hooks/useFavorites';
import { API_BASE_URL } from '../../config/api';
import { fetchDiscoverWallpapers } from '../../services/wallpaperApi';
import {
  buildAutomationPayload,
  normalizeAutomation,
  validateAutomation,
} from '../../utils/automation';
import {
  loadVaultManifest,
  subscribeVaultManifest,
} from '../../services/vaultService';
import {
  getAutomationStatus,
  loadAutomation,
  rotateNow,
  syncAutomation,
} from '../../services/automationService';

/**
 * Always-mounted owner of auto-rotation synchronisation (WS62).
 *
 * The native WorkManager snapshot must stay fresh when
 * favourites/collections/vault change, regardless of whether the
 * Settings Auto-Rotation section is expanded, collapsed, or the
 * Settings screen is even mounted. This provider therefore lives
 * in AppProviders (inside FavoritesProvider) and owns:
 *  - the automation config + native status,
 *  - the vault-manifest subscription,
 *  - live-category snapshot fetching,
 *  - payload rebuilding and the 600ms debounced native sync.
 * AutomationPanel is pure UI over this context; collapsing it
 * unmounts only controls, never synchronisation.
 */
export const AutomationSyncContext = createContext(null);

export function useAutomationSync() {
  const context = useContext(AutomationSyncContext);
  if (!context) {
    throw new Error(
      'useAutomationSync must be used within an AutomationSyncProvider',
    );
  }
  return context;
}

export function AutomationSyncProvider({ children }) {
  const {
    favoriteIds,
    collections,
    savedWallpapersMap,
    getSavedWallpaperById,
    isReady,
  } = useFavorites();
  const [config, setConfig] = useState(() => normalizeAutomation({}));
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState(null);
  const [rotating, setRotating] = useState(false);
  const lastSyncedSignatureRef = useRef('');
  const [vaultManifest, setVaultManifest] = useState({});
  // Last-known live-category items for the offline snapshot, keyed by
  // category|provider so a stale fetch can never seed another
  // selection's snapshot. The native worker live-fetches on each run;
  // this snapshot is only its offline/failure fallback.
  const [categorySnapshot, setCategorySnapshot] = useState({
    key: '',
    items: [],
  });

  // Vault manifest drives file:// preference in snapshot URLs;
  // subscribe so vault sync/clear updates payloads live, even
  // while Settings is collapsed or unmounted.
  useEffect(() => {
    let cancelled = false;
    loadVaultManifest()
      .then(manifest => {
        if (!cancelled) setVaultManifest(manifest);
      })
      .catch(() => {});
    const unsubscribe = subscribeVaultManifest(setVaultManifest);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!loaded || config.sourceType !== 'category') {
      return undefined;
    }
    const key = `${config.category}|${config.provider}`;
    let cancelled = false;
    fetchDiscoverWallpapers({
      category: config.category,
      provider: config.provider,
      page: 1,
      pageSize: 20,
    })
      .then(result => {
        if (cancelled) return;
        // Offline mock samples are never seeded into rotation: their
        // provider is relabelled/unverified, so rotating them would
        // misrepresent the selected source. Empty snapshot + live
        // worker fetch is the honest fallback.
        setCategorySnapshot({
          key,
          items:
            result.isOfflineFallback || result.fetchFailed ? [] : result.items,
        });
      })
      .catch(() => {
        if (!cancelled) setCategorySnapshot({ key, items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [loaded, config.sourceType, config.category, config.provider]);

  const context = useMemo(
    () => ({
      favoriteWallpapers: favoriteIds
        .map(id => getSavedWallpaperById(id))
        .filter(Boolean),
      collections,
      savedWallpapersMap,
      vaultManifest,
      categoryWallpapers:
        categorySnapshot.key === `${config.category}|${config.provider}`
          ? categorySnapshot.items
          : [],
    }),
    [
      favoriteIds,
      collections,
      savedWallpapersMap,
      getSavedWallpaperById,
      vaultManifest,
      categorySnapshot,
      config.category,
      config.provider,
    ],
  );

  const payload = useMemo(
    () =>
      buildAutomationPayload(config, { ...context, apiBaseUrl: API_BASE_URL }),
    [config, context],
  );
  const validation = useMemo(
    () => validateAutomation(config, payload),
    [config, payload],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadAutomation();
      if (!cancelled) {
        setConfig(saved);
        setLoaded(true);
      }
      const nativeStatus = await getAutomationStatus();
      if (!cancelled) {
        setStatus(nativeStatus);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyConfig = useCallback(
    async next => {
      const normalized = normalizeAutomation(next);
      setConfig(normalized);
      const result = await syncAutomation(normalized, context);
      lastSyncedSignatureRef.current = JSON.stringify(result.payload);
      if (!normalized.enabled) {
        setMessage('Auto-rotation is off.');
      } else if (!result.validation.valid) {
        setMessage(result.validation.errors[0]);
      } else if (result.synced) {
        setMessage(
          result.validation.warnings[0] ||
            `Rotating every ${normalized.intervalHours}h via WorkManager.`,
        );
      } else {
        setMessage(
          'Saved. Native scheduler unavailable — rebuild the Android app.',
        );
      }
    },
    [context],
  );

  // Keep the native offline snapshot fresh when
  // favourites/collections/vault/category items change while
  // rotation is enabled — independent of Settings visibility.
  useEffect(() => {
    if (!loaded || !isReady || !config.enabled) {
      return undefined;
    }
    const nextPayload = buildAutomationPayload(config, {
      ...context,
      apiBaseUrl: API_BASE_URL,
    });
    const signature = JSON.stringify(nextPayload);
    if (signature === lastSyncedSignatureRef.current) {
      return undefined;
    }
    const timer = setTimeout(() => {
      syncAutomation(config, context)
        .then(result => {
          lastSyncedSignatureRef.current = JSON.stringify(result.payload);
        })
        .catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
  }, [loaded, isReady, config, context]);

  const handleRotateNow = useCallback(async () => {
    setRotating(true);
    try {
      await rotateNow(config, context);
      setMessage('Rotation queued — wallpaper will change shortly.');
      setTimeout(() => {
        getAutomationStatus()
          .then(setStatus)
          .catch(() => {});
      }, 2500);
    } catch (error) {
      // Enqueue itself failed, so the worker will never run and its
      // outcome toast will never fire — toast here instead. On
      // success the worker toasts "Wallpaper rotated" (or the
      // failure) once the apply actually finishes, same as the
      // widget/tile path, so no success toast here to avoid doubles.
      setMessage(error?.message || 'Unable to rotate now.');
      if (Platform.OS === 'android') {
        ToastAndroid.show('Wallpaper rotation failed', ToastAndroid.SHORT);
      }
    } finally {
      setRotating(false);
    }
  }, [config, context]);

  const value = useMemo(
    () => ({
      config,
      loaded,
      message,
      status,
      rotating,
      payload,
      validation,
      collections,
      applyConfig,
      handleRotateNow,
    }),
    [
      config,
      loaded,
      message,
      status,
      rotating,
      payload,
      validation,
      collections,
      applyConfig,
      handleRotateNow,
    ],
  );

  return (
    <AutomationSyncContext.Provider value={value}>
      {children}
    </AutomationSyncContext.Provider>
  );
}
