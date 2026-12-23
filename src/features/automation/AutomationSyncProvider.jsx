import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform, ToastAndroid } from 'react-native';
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
  loadAutomationResult,
  rotateNow,
  saveAutomation,
  syncAutomation,
} from '../../services/automationService';
import { AutomationSyncContext } from './AutomationSyncContext';

export { AutomationSyncContext };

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
export function useAutomationSync() {
  const context = useContext(AutomationSyncContext);
  if (!context) {
    throw new Error(
      'useAutomationSync must be used within an AutomationSyncProvider',
    );
  }
  return context;
}

function categoryKey(cfg) {
  return `${cfg.category}|${cfg.provider}`;
}

// Snapshot that belongs to cfg — never another category/provider's
// items. A key with no settled fetch yet is 'pending' with only
// its last-good items (possibly none).
function snapshotForConfig(cfg, categorySnapshot, lastGoodByKey) {
  const key = categoryKey(cfg);
  if (categorySnapshot.key === key) {
    return categorySnapshot;
  }
  return { key, items: lastGoodByKey[key] || [], status: 'pending' };
}

/**
 * May this payload replace the native one? For live-category
 * rotation an empty snapshot may only be pushed when the fetch
 * for that exact category/provider settled successfully and
 * genuinely returned nothing. While the fetch is pending or
 * failed (offline start, slow network), pushing empty would wipe
 * the previous good offline list stored natively — so sync waits
 * (or keeps pushing the non-empty last-good list).
 */
function canPushPayload(cfg, payloadToPush, categorySnapshot, lastGoodByKey) {
  if (!cfg.enabled || cfg.sourceType !== 'category') {
    return true;
  }
  if ((payloadToPush.snapshotUrls || []).length > 0) {
    return true;
  }
  const snapshot = snapshotForConfig(cfg, categorySnapshot, lastGoodByKey);
  return snapshot.status === 'ready' && snapshot.items.length === 0;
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
  // Hydration (WS76): controls stay disabled and nothing persists
  // until the saved config is actually read. A read failure is an
  // explicit error state, never silently the default config.
  const [loadError, setLoadError] = useState('');
  const [categoryFetchNonce, setCategoryFetchNonce] = useState(0);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState(null);
  const [rotating, setRotating] = useState(false);
  const lastSyncedSignatureRef = useRef('');
  const [vaultManifest, setVaultManifest] = useState({});
  // Last-known live-category items for the offline snapshot, keyed by
  // category|provider so a stale fetch can never seed another
  // selection's snapshot. The native worker live-fetches on each run;
  // this snapshot is only its offline/failure fallback.
  // status: 'idle' | 'pending' | 'ready' | 'failed'. items is the
  // last-good list for key: a pending or failed fetch never clears
  // it, so an offline start cannot overwrite the native offline
  // snapshot with an empty one.
  const [categorySnapshot, setCategorySnapshot] = useState({
    key: '',
    items: [],
    status: 'idle',
  });
  const lastGoodCategoryItemsRef = useRef({});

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
    // Pending keeps the last-good list for this key (if any). Sync
    // is gated below until the fetch settles, so the 600ms debounce
    // can no longer push an empty snapshot over the native one
    // while a slow fetch is still in flight.
    setCategorySnapshot({
      key,
      items: lastGoodCategoryItemsRef.current[key] || [],
      status: 'pending',
    });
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
        // misrepresent the selected source. A failed/offline fetch
        // is not an empty category: keep the last-good list and
        // mark the snapshot failed so sync stays gated (or keeps
        // syncing the last-good list) instead of clearing native.
        if (result.isOfflineFallback || result.fetchFailed) {
          setCategorySnapshot({
            key,
            items: lastGoodCategoryItemsRef.current[key] || [],
            status: 'failed',
          });
          return;
        }
        const items = Array.isArray(result.items) ? result.items : [];
        if (items.length > 0) {
          lastGoodCategoryItemsRef.current[key] = items;
        } else {
          delete lastGoodCategoryItemsRef.current[key];
        }
        setCategorySnapshot({ key, items, status: 'ready' });
      })
      .catch(() => {
        if (!cancelled) {
          setCategorySnapshot({
            key,
            items: lastGoodCategoryItemsRef.current[key] || [],
            status: 'failed',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    loaded,
    config.sourceType,
    config.category,
    config.provider,
    categoryFetchNonce,
  ]);

  const context = useMemo(
    () => ({
      favoriteWallpapers: favoriteIds
        .map(id => getSavedWallpaperById(id))
        .filter(Boolean),
      collections,
      savedWallpapersMap,
      vaultManifest,
      categoryWallpapers: snapshotForConfig(
        config,
        categorySnapshot,
        lastGoodCategoryItemsRef.current,
      ).items,
    }),
    [
      favoriteIds,
      collections,
      savedWallpapersMap,
      getSavedWallpaperById,
      vaultManifest,
      categorySnapshot,
      config,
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

  // Latest config/context/snapshot for stable callbacks (vault
  // resync) that may fire long after the render that created them.
  const latestRef = useRef({ config, context, categorySnapshot, loaded });
  useEffect(() => {
    latestRef.current = { config, context, categorySnapshot, loaded };
  });

  // Payload context for an arbitrary (possibly just-edited) config:
  // category items only ever come from that config's own
  // category/provider snapshot, never the previous selection's.
  const contextForConfig = useCallback(
    (cfg, vaultManifestOverride) => ({
      ...context,
      vaultManifest: vaultManifestOverride ?? context.vaultManifest,
      categoryWallpapers: snapshotForConfig(
        cfg,
        categorySnapshot,
        lastGoodCategoryItemsRef.current,
      ).items,
    }),
    [context, categorySnapshot],
  );

  /**
   * Provider-owned resync for vault sync/clear (VaultPanel routes
   * here instead of pushing its own payload, which carried no
   * category items and could wipe the native category snapshot).
   * Gated exactly like every other sync: a pending/failed category
   * fetch with no last-good list leaves the native payload alone;
   * the debounced effect syncs once the fetch settles.
   */
  const syncNow = useCallback(async nextManifest => {
    if (nextManifest) {
      setVaultManifest(nextManifest);
    }
    const {
      config: cfg,
      context: ctx,
      categorySnapshot: snapshot,
      loaded: isLoaded,
    } = latestRef.current;
    if (!isLoaded || !cfg.enabled) {
      return false;
    }
    const syncContext = {
      ...ctx,
      vaultManifest: nextManifest ?? ctx.vaultManifest,
      categoryWallpapers: snapshotForConfig(
        cfg,
        snapshot,
        lastGoodCategoryItemsRef.current,
      ).items,
    };
    const nextPayload = buildAutomationPayload(cfg, {
      ...syncContext,
      apiBaseUrl: API_BASE_URL,
    });
    if (
      !canPushPayload(
        cfg,
        nextPayload,
        snapshot,
        lastGoodCategoryItemsRef.current,
      )
    ) {
      return false;
    }
    const result = await syncAutomation(cfg, syncContext);
    lastSyncedSignatureRef.current = JSON.stringify(result.payload);
    return true;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Status-aware read: 'failed' (backend read failure) is
        // explicit and blocks controls/persistence — the default
        // config must never be saved over unseen saved data.
        // Mocks/older services without the result API fall back to
        // the plain load.
        const result =
          typeof loadAutomationResult === 'function'
            ? await loadAutomationResult()
            : { config: await loadAutomation(), status: 'ready' };
        if (cancelled) return;
        if (result.status === 'failed') {
          setLoadError(
            'Could not load auto-rotation settings. Your saved settings are unchanged — restart the app to try again.',
          );
          setMessage(
            'Could not load auto-rotation settings. Your saved settings are unchanged.',
          );
          return;
        }
        setConfig(result.config);
        setLoaded(true);
        if (result.status === 'recovered') {
          setMessage(
            'Saved auto-rotation settings could not be read and were reset. The unreadable copy was kept aside.',
          );
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(
            'Could not load auto-rotation settings. Your saved settings are unchanged — restart the app to try again.',
          );
          setMessage(
            'Could not load auto-rotation settings. Your saved settings are unchanged.',
          );
        }
        return;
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

  // A failed category fetch retries when the app returns to the
  // foreground (offline start, then connectivity returns) instead
  // of staying gated until a category switch or restart.
  useEffect(() => {
    if (categorySnapshot.status !== 'failed') {
      return undefined;
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setCategoryFetchNonce(nonce => nonce + 1);
      }
    });
    return () => subscription.remove();
  }, [categorySnapshot.status]);

  const applyConfig = useCallback(
    async next => {
      // WS76: never persist from defaults before hydration, and
      // never persist at all after a failed read.
      if (!loaded) {
        setMessage(
          loadError ||
            'Auto-rotation settings are still loading — try again in a moment.',
        );
        return;
      }
      const normalized = normalizeAutomation(next);
      setConfig(normalized);
      const nextContext = contextForConfig(normalized);
      const nextPayload = buildAutomationPayload(normalized, {
        ...nextContext,
        apiBaseUrl: API_BASE_URL,
      });
      if (
        !canPushPayload(
          normalized,
          nextPayload,
          categorySnapshot,
          lastGoodCategoryItemsRef.current,
        )
      ) {
        // Category snapshot pending/failed with no last-good list:
        // save the config, but do not push an empty snapshot over
        // the native one. The debounced effect syncs once the
        // fetch settles; a failed fetch retries now.
        await saveAutomation(normalized);
        const snapshot = snapshotForConfig(
          normalized,
          categorySnapshot,
          lastGoodCategoryItemsRef.current,
        );
        if (snapshot.status === 'failed') {
          setCategoryFetchNonce(nonce => nonce + 1);
          setMessage(
            'Saved. Could not load category wallpapers yet — keeping the previous rotation list and retrying.',
          );
        } else {
          setMessage(
            'Saved. Auto-rotation will sync when the category wallpapers load.',
          );
        }
        return;
      }
      const result = await syncAutomation(normalized, nextContext);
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
    [loaded, loadError, contextForConfig, categorySnapshot],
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
    if (
      !canPushPayload(
        config,
        nextPayload,
        categorySnapshot,
        lastGoodCategoryItemsRef.current,
      )
    ) {
      // Pending/failed category fetch with no last-good list:
      // leave the native payload untouched until the fetch
      // settles (WS72 cold-start empty-snapshot guard).
      return undefined;
    }
    const signature = JSON.stringify(nextPayload);
    if (signature === lastSyncedSignatureRef.current) {
      return undefined;
    }
    const timer = setTimeout(() => {
      if (signature === lastSyncedSignatureRef.current) {
        return;
      }
      syncAutomation(config, context)
        .then(result => {
          lastSyncedSignatureRef.current = JSON.stringify(result.payload);
        })
        .catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
  }, [loaded, isReady, config, context, categorySnapshot]);

  const handleRotateNow = useCallback(async () => {
    if (!loaded) {
      setMessage(
        loadError ||
          'Auto-rotation settings are still loading — try again in a moment.',
      );
      return;
    }
    const nextPayload = buildAutomationPayload(config, {
      ...context,
      apiBaseUrl: API_BASE_URL,
    });
    if (
      config.enabled &&
      !canPushPayload(
        config,
        nextPayload,
        categorySnapshot,
        lastGoodCategoryItemsRef.current,
      )
    ) {
      // Rotate Now stores its payload natively first; with the
      // category snapshot pending/failed and no last-good list it
      // would wipe the stored offline list. Wait for the fetch.
      setMessage(
        categorySnapshot.status === 'failed'
          ? 'Could not load category wallpapers — keeping the previous rotation list. Check connection and try again.'
          : 'Category wallpapers are still loading — try again in a moment.',
      );
      if (categorySnapshot.status === 'failed') {
        setCategoryFetchNonce(nonce => nonce + 1);
      }
      return;
    }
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
  }, [loaded, loadError, config, context, categorySnapshot]);

  const value = useMemo(
    () => ({
      config,
      loaded,
      loadError,
      categorySnapshotStatus: categorySnapshot.status,
      message,
      status,
      rotating,
      payload,
      validation,
      collections,
      applyConfig,
      handleRotateNow,
      syncNow,
    }),
    [
      config,
      loaded,
      loadError,
      categorySnapshot.status,
      message,
      status,
      rotating,
      payload,
      validation,
      collections,
      applyConfig,
      handleRotateNow,
      syncNow,
    ],
  );

  return (
    <AutomationSyncContext.Provider value={value}>
      {children}
    </AutomationSyncContext.Provider>
  );
}
