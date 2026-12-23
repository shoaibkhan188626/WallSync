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
  cancelAutomation,
  getAutomationStatus,
  loadAutomation,
  loadAutomationResult,
  loadAutomationSuspended,
  loadCategoryLastGood,
  rotateNow,
  saveAutomation,
  saveAutomationSuspended,
  saveCategoryLastGood,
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
function snapshotReady(cfg, payloadToPush, categorySnapshot, lastGoodByKey) {
  if (cfg.sourceType !== 'category') {
    return true;
  }
  if ((payloadToPush.snapshotUrls || []).length > 0) {
    return true;
  }
  const snapshot = snapshotForConfig(cfg, categorySnapshot, lastGoodByKey);
  return snapshot.status === 'ready' && snapshot.items.length === 0;
}

function canPushPayload(cfg, payloadToPush, categorySnapshot, lastGoodByKey) {
  // Periodic sync only: a disabled config may always be pushed
  // (it cancels native work). Manual Rotate Now uses
  // snapshotReady directly so readiness applies whether or not
  // periodic rotation is enabled (WS81).
  return (
    !cfg.enabled ||
    snapshotReady(cfg, payloadToPush, categorySnapshot, lastGoodByKey)
  );
}

// Everything that changes what native executes, except `enabled`
// itself. Two configs with the same signature are the same
// rotation; any difference (source, category, provider, target,
// interval, constraints, mode, ...) makes the previously
// installed native schedule obsolete (WS80).
function configSignature(cfg) {
  const { enabled, ...rest } = normalizeAutomation(cfg);
  return JSON.stringify(rest);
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
  const [lastGoodByKey, setLastGoodByKey] = useState({});
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);
  // Explicit sync state (WS82): status is
  // 'idle' | 'pending' | 'failed' | 'synced' | 'disabled' |
  // 'unavailable'. nativeSuspended distinguishes "previous
  // schedule paused because it no longer matches the saved
  // config" (WS80) from "same config, previous list preserved
  // while a refresh is pending/failed". Pending/retry messages
  // are reconciled from this state when sync later succeeds or
  // fails automatically.
  const [syncState, setSyncState] = useState({
    status: 'idle',
    nativeSuspended: false,
    cancellationUnconfirmed: false,
  });
  const syncStateRef = useRef(syncState);
  const updateSyncState = useCallback(next => {
    const normalized = { cancellationUnconfirmed: false, ...next };
    syncStateRef.current = normalized;
    setSyncState(normalized);
  }, []);
  // Signature of the config last installed natively (null =
  // unknown/none), and of the config native work was suspended
  // for, so suspension happens once per requested config.
  const installedSignatureRef = useRef(null);
  const suspendedForRef = useRef(null);
  // Latest config/context/snapshot for stable callbacks and for
  // async completions (WS86): a fetch rejecting after the user
  // disabled rotation or changed target/constraints must act on
  // the current config, never the one captured at fetch start.
  const latestRef = useRef({ config, context: null, categorySnapshot, loaded });
  const applyConfigRef = useRef(null);

  const persistLastGood = useCallback(() => {
    if (typeof saveCategoryLastGood === 'function') {
      saveCategoryLastGood(lastGoodCategoryItemsRef.current).catch(() => {});
    }
  }, []);

  const persistSuspended = useCallback(signature => {
    if (typeof saveAutomationSuspended === 'function') {
      saveAutomationSuspended(signature).catch(() => {});
    }
  }, []);

  // WS80/WS84: cancel native periodic work so an obsolete config
  // cannot keep executing while the requested config's category
  // snapshot is pending/failed. Transactional: installed/
  // suspended state only changes after cancellation is confirmed
  // ({cancelled: true}). A rejection or {cancelled: false}
  // preserves the installed signature, records an explicit
  // unconfirmed state, and stays retry-eligible on foreground.
  // Returns true only when suspension is confirmed.
  const suspendNative = useCallback(
    async (cfg, snapshotStatus) => {
      const signature = configSignature(cfg);
      if (suspendedForRef.current === signature) {
        updateSyncState({
          status: snapshotStatus === 'failed' ? 'failed' : 'pending',
          nativeSuspended: true,
          cancellationUnconfirmed: false,
        });
        return true;
      }
      let confirmed = false;
      if (typeof cancelAutomation === 'function') {
        try {
          const result = await cancelAutomation();
          confirmed = result?.cancelled === true;
        } catch {
          confirmed = false;
        }
      }
      if (!confirmed) {
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
        setMessage(
          'Saved. Could not confirm the previous schedule paused, so it may still run the old settings. It will retry when the app returns to the foreground.',
        );
        return false;
      }
      suspendedForRef.current = signature;
      installedSignatureRef.current = null;
      lastSyncedSignatureRef.current = '';
      persistSuspended(signature);
      updateSyncState({
        status: snapshotStatus === 'failed' ? 'failed' : 'pending',
        nativeSuspended: true,
        cancellationUnconfirmed: false,
      });
      return true;
    },
    [updateSyncState, persistSuspended],
  );

  // Reconcile a completed sync attempt with any pending/retry
  // message (WS82): automatic success replaces "will sync when…"
  // with the synced outcome; failure replaces it with the retry
  // state instead of leaving a stale promise on screen.
  const reconcileSyncResult = useCallback(
    (cfg, result) => {
      const wasWaiting = ['pending', 'failed'].includes(
        syncStateRef.current.status,
      );
      if (!cfg.enabled) {
        installedSignatureRef.current = null;
        suspendedForRef.current = null;
        persistSuspended(null);
        updateSyncState({
          status: 'disabled',
          nativeSuspended: false,
          cancellationUnconfirmed: false,
        });
        return;
      }
      if (result?.synced) {
        installedSignatureRef.current = configSignature(cfg);
        suspendedForRef.current = null;
        persistSuspended(null);
        updateSyncState({
          status: 'synced',
          nativeSuspended: false,
          cancellationUnconfirmed: false,
        });
        if (wasWaiting) {
          setMessage(
            result.validation?.warnings?.[0] ||
              `Auto-rotation synced — rotating every ${cfg.intervalHours}h via WorkManager.`,
          );
        }
      } else if (result?.reason === 'invalid') {
        installedSignatureRef.current = null;
        suspendedForRef.current = null;
        updateSyncState({
          status: 'failed',
          nativeSuspended: true,
          cancellationUnconfirmed: false,
        });
        if (wasWaiting && result.validation?.errors?.[0]) {
          setMessage(result.validation.errors[0]);
        }
      } else {
        // Native unavailable: nothing was installed or cancelled,
        // so the installed signature is preserved (WS85).
        updateSyncState({
          status: 'unavailable',
          nativeSuspended: syncStateRef.current.nativeSuspended,
          cancellationUnconfirmed:
            syncStateRef.current.cancellationUnconfirmed,
        });
        if (wasWaiting) {
          setMessage(
            'Saved. Native scheduler unavailable — rebuild the Android app.',
          );
        }
      }
    },
    [updateSyncState, persistSuspended],
  );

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
    // WS80/WS82: while this fetch is pending with no last-good
    // list, native may only keep executing if it already runs
    // exactly this config (same-config refresh). A different
    // installed config is obsolete and is suspended; an unknown
    // installed state at cold start is treated as the saved
    // config (it was installed by the previous session).
    if (
      config.enabled &&
      !(lastGoodCategoryItemsRef.current[key] || []).length
    ) {
      const signature = configSignature(config);
      if (syncStateRef.current.cancellationUnconfirmed) {
        // WS84: no automatic cancel retry here; foreground or
        // re-apply retries so unconfirmed stays explicit.
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
      } else if (
        installedSignatureRef.current &&
        installedSignatureRef.current !== signature
      ) {
        suspendNative(config, 'pending');
      } else if (suspendedForRef.current === signature) {
        updateSyncState({ status: 'pending', nativeSuspended: true });
      } else if (
        !['synced', 'disabled', 'unavailable'].includes(
          syncStateRef.current.status,
        ) ||
        installedSignatureRef.current === signature
      ) {
        updateSyncState({ status: 'pending', nativeSuspended: false });
      }
    }
    const markFailed = () => {
      setCategorySnapshot({
        key,
        items: lastGoodCategoryItemsRef.current[key] || [],
        status: 'failed',
      });
      // WS86: act on the latest config, not the fetch-start one.
      // Disabled during the fetch: no failure state/message for a
      // rotation the user turned off. Target/constraint changed
      // during the fetch: the installed config is now obsolete,
      // so suspend it (transactionally) instead of reporting the
      // previous list as preserved.
      const latest = latestRef.current.config;
      if (
        latest.enabled &&
        latest.sourceType === 'category' &&
        categoryKey(latest) === key &&
        !(lastGoodCategoryItemsRef.current[key] || []).length
      ) {
        const signature = configSignature(latest);
        if (suspendedForRef.current === signature) {
          updateSyncState({ status: 'failed', nativeSuspended: true });
          setMessage(
            'Saved. Could not load category wallpapers yet — the previous schedule stays paused and it will retry.',
          );
        } else if (syncStateRef.current.cancellationUnconfirmed) {
          updateSyncState({
            status: 'failed',
            nativeSuspended: false,
            cancellationUnconfirmed: true,
          });
        } else if (
          installedSignatureRef.current &&
          installedSignatureRef.current !== signature
        ) {
          suspendNative(latest, 'failed').then(confirmed => {
            if (confirmed) {
              setMessage(
                'Saved. Could not load category wallpapers yet — the previous schedule stays paused and it will retry.',
              );
            }
          });
        } else {
          updateSyncState({ status: 'failed', nativeSuspended: false });
          setMessage(
            'Could not load category wallpapers — keeping the previous rotation list. It will retry when the app returns to the foreground.',
          );
        }
      }
    };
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
          markFailed();
          return;
        }
        const items = Array.isArray(result.items) ? result.items : [];
        if (items.length > 0) {
          lastGoodCategoryItemsRef.current[key] = items;
        } else {
          delete lastGoodCategoryItemsRef.current[key];
        }
        setLastGoodByKey({ ...lastGoodCategoryItemsRef.current });
        persistLastGood();
        setCategorySnapshot({ key, items, status: 'ready' });
      })
      .catch(() => {
        if (!cancelled) {
          markFailed();
        }
      });
    return () => {
      cancelled = true;
    };
    // config is read for the enabled/signature checks above; the
    // fetch itself is keyed by source/category/provider/nonce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    loaded,
    config.sourceType,
    config.category,
    config.provider,
    categoryFetchNonce,
    suspendNative,
    updateSyncState,
    persistLastGood,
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
        lastGoodByKey,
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
      lastGoodByKey,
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

  // A syncAutomation throw means native schedule/cancel was not
  // confirmed (WS84/WS85): preserve the installed signature. For
  // disable/invalid configs the cancellation itself is
  // unconfirmed and retry-eligible on foreground; for a valid
  // enabled config it is an explicit sync failure.
  const handleSyncFailure = useCallback(
    (cfg, payloadForValidation) => {
      const check = validateAutomation(cfg, payloadForValidation);
      if (!cfg.enabled || !check.valid) {
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
        setMessage(
          cfg.enabled
            ? `${check.errors[0]} Could not confirm the previous schedule stopped — it will retry when the app returns to the foreground.`
            : 'Auto-rotation is off in settings, but could not confirm the previous schedule stopped. It will retry when the app returns to the foreground.',
        );
      } else {
        updateSyncState({
          status: 'failed',
          nativeSuspended:
            suspendedForRef.current === configSignature(cfg),
        });
        setMessage(
          'Could not sync auto-rotation yet — it will retry when the app returns to the foreground.',
        );
      }
    },
    [updateSyncState],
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
      // WS80: never leave a different installed config executing
      // while this one waits for its snapshot.
      if (
        !syncStateRef.current.cancellationUnconfirmed &&
        installedSignatureRef.current &&
        installedSignatureRef.current !== configSignature(cfg)
      ) {
        await suspendNative(cfg, snapshot.status);
      }
      return false;
    }
    try {
      const result = await syncAutomation(cfg, syncContext);
      // WS85: dedupe signature only for a confirmed installation;
      // an invalid/unavailable payload must never be promoted.
      if (result.synced) {
        lastSyncedSignatureRef.current = JSON.stringify(result.payload);
      }
      reconcileSyncResult(cfg, result);
      return result.synced;
    } catch {
      handleSyncFailure(cfg, nextPayload);
      return false;
    }
  }, [suspendNative, reconcileSyncResult, handleSyncFailure]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Status-aware read: 'failed' (backend read failure) is
        // explicit and blocks controls/persistence — the default
        // config must never be saved over unseen saved data.
        // Mocks/older services without the result API fall back to
        // the plain load.
        const [result, persistedLastGood, persistedSuspended] =
          await Promise.all([
          typeof loadAutomationResult === 'function'
            ? loadAutomationResult()
            : loadAutomation().then(loadedConfig => ({ config: loadedConfig, status: 'ready' })),
          // WS80: persisted last-good snapshots let offline
          // settings install immediately after a restart.
          typeof loadCategoryLastGood === 'function'
            ? loadCategoryLastGood().catch(() => ({}))
            : Promise.resolve({}),
          typeof loadAutomationSuspended === 'function'
            ? loadAutomationSuspended().catch(() => null)
            : Promise.resolve(null),
        ]);
        lastGoodCategoryItemsRef.current = {
          ...(persistedLastGood || {}),
          ...lastGoodCategoryItemsRef.current,
        };
        setLastGoodByKey({ ...lastGoodCategoryItemsRef.current });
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
        // Suspended state survives restart: native work was
        // confirmed-cancelled for exactly this saved config.
        if (
          persistedSuspended &&
          result.config.enabled &&
          persistedSuspended === configSignature(result.config)
        ) {
          suspendedForRef.current = persistedSuspended;
          updateSyncState({ status: 'pending', nativeSuspended: true });
        }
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
  }, [updateSyncState]);

  // A failed category fetch — or an unconfirmed cancellation
  // (WS84) — retries when the app returns to the foreground
  // instead of staying gated until a category switch or restart.
  useEffect(() => {
    if (
      categorySnapshot.status !== 'failed' &&
      syncState.status !== 'failed' &&
      !syncState.cancellationUnconfirmed
    ) {
      return undefined;
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        return;
      }
      setCategoryFetchNonce(nonce => nonce + 1);
      setSyncRetryNonce(nonce => nonce + 1);
      if (syncStateRef.current.cancellationUnconfirmed) {
        const latest = latestRef.current.config;
        if (latest.enabled) {
          suspendNative(latest, 'failed');
        } else if (applyConfigRef.current) {
          // Disable whose cancellation was unconfirmed: re-apply
          // the disabled config to retry the native cancel.
          applyConfigRef.current(latest);
        }
      }
    });
    return () => subscription?.remove?.();
  }, [
    categorySnapshot.status,
    syncState.status,
    syncState.cancellationUnconfirmed,
    suspendNative,
  ]);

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
        // Category snapshot pending/failed with no last-good
        // list: save the requested config, but do not push an
        // empty snapshot. WS80: only a same-config refresh may
        // leave native executing (it already runs exactly this
        // config, with its previous list). Any incompatible
        // change — source/category/provider/target/interval/
        // constraints, or first enable — suspends native work
        // immediately so the obsolete config cannot run; the
        // saved config installs on recovery. Disable never
        // reaches here (disabled configs always push/cancel).
        await saveAutomation(normalized);
        const snapshot = snapshotForConfig(
          normalized,
          categorySnapshot,
          lastGoodCategoryItemsRef.current,
        );
        const signature = configSignature(normalized);
        const sameConfigRefresh =
          !syncStateRef.current.cancellationUnconfirmed &&
          ((config.enabled && configSignature(config) === signature) ||
            installedSignatureRef.current === signature);
        if (sameConfigRefresh && suspendedForRef.current !== signature) {
          updateSyncState({
            status: snapshot.status === 'failed' ? 'failed' : 'pending',
            nativeSuspended: false,
          });
          setMessage(
            snapshot.status === 'failed'
              ? 'Saved. Could not load category wallpapers yet — keeping the previous rotation list and retrying.'
              : 'Saved. Auto-rotation will sync when the category wallpapers load.',
          );
        } else {
          const confirmed = await suspendNative(
            normalized,
            snapshot.status,
          );
          if (confirmed) {
            setMessage(
              snapshot.status === 'failed'
                ? 'Saved. Could not load category wallpapers yet — the previous schedule stays paused and it will retry.'
                : 'Saved. Previous schedule paused — auto-rotation will sync when the category wallpapers load.',
            );
          }
          // Unconfirmed: suspendNative already set the explicit
          // unconfirmed message/state (WS84).
        }
        if (snapshot.status === 'failed') {
          setCategoryFetchNonce(nonce => nonce + 1);
        }
        return;
      }
      let result;
      try {
        result = await syncAutomation(normalized, nextContext);
      } catch {
        handleSyncFailure(normalized, nextPayload);
        return;
      }
      if (result.synced) {
        lastSyncedSignatureRef.current = JSON.stringify(result.payload);
      }
      reconcileSyncResult(normalized, result);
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
    [
      loaded,
      loadError,
      config,
      contextForConfig,
      categorySnapshot,
      suspendNative,
      updateSyncState,
      reconcileSyncResult,
      handleSyncFailure,
    ],
  );
  useEffect(() => {
    applyConfigRef.current = applyConfig;
  }, [applyConfig]);

  // Keep the native offline snapshot fresh when
  // favourites/collections/vault/category items change while
  // rotation is enabled — independent of Settings visibility.
  // Also the recovery path (WS80/WS82): once a pending category
  // snapshot becomes ready, the saved requested config installs
  // here and any pending/retry message reconciles.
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
      // Pending/failed with no last-good list: never push empty
      // (WS72), and never leave a different installed config
      // executing (WS80). Same-config refresh preserves native.
      if (
        !syncStateRef.current.cancellationUnconfirmed &&
        installedSignatureRef.current &&
        installedSignatureRef.current !== configSignature(config)
      ) {
        suspendNative(config, categorySnapshot.status);
      }
      return undefined;
    }
    const signature = JSON.stringify(nextPayload);
    if (
      signature === lastSyncedSignatureRef.current &&
      installedSignatureRef.current === configSignature(config)
    ) {
      // Confirmed-installed exactly this payload (WS85: dedupe
      // never promotes an invalid/unconfirmed payload): reconcile
      // any pending/retry message instead of leaving it stale.
      if (['pending', 'failed'].includes(syncStateRef.current.status)) {
        reconcileSyncResult(config, {
          synced: true,
          validation: { warnings: [] },
        });
      }
      return undefined;
    }
    const timer = setTimeout(() => {
      if (signature === lastSyncedSignatureRef.current) {
        return;
      }
      syncAutomation(config, context)
        .then(result => {
          if (result.synced) {
            lastSyncedSignatureRef.current = JSON.stringify(result.payload);
          }
          reconcileSyncResult(config, result);
        })
        .catch(() => {
          // WS82/WS84: automatic failure reconciles the message
          // and arms the foreground retry.
          handleSyncFailure(config, nextPayload);
        });
    }, 600);
    return () => clearTimeout(timer);
  }, [
    loaded,
    isReady,
    config,
    context,
    categorySnapshot,
    syncRetryNonce,
    suspendNative,
    updateSyncState,
    reconcileSyncResult,
    handleSyncFailure,
  ]);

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
      !snapshotReady(
        config,
        nextPayload,
        categorySnapshot,
        lastGoodCategoryItemsRef.current,
      )
    ) {
      // WS81: Rotate Now stores its payload natively first, so
      // snapshot readiness applies whether or not periodic
      // rotation is enabled — cancellation (disabled) is
      // separate from readiness. With the category snapshot
      // pending/failed and no last-good list it would wipe the
      // stored offline list. Wait for the fetch.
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
      syncState,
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
      syncState,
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
