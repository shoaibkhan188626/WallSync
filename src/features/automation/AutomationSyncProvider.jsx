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
  loadAutomationPendingCancellation,
  loadAutomationResult,
  loadAutomationSuspended,
  loadCategoryLastGood,
  rotateNow,
  saveAutomation,
  saveAutomationPendingCancellation,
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
  // WS90: pending-cancellation marker mirrored in a ref. Persisted
  // before any native cancel attempt, cleared only on confirmed
  // cancellation or a successful install; restored at hydration
  // so a failed/interrupted cancel stays explicit across restart.
  const pendingCancellationRef = useRef(null);
  const pendingRetryAttemptedRef = useRef('');
  // True only for a marker restored at hydration: in-session
  // failures stay explicit until foreground/re-apply, they are
  // not silently retried by the hydration reconcile effect.
  const pendingRestoredRef = useRef(false);
  // Latest config/context/snapshot for stable callbacks and for
  // async completions (WS86): a fetch rejecting after the user
  // disabled rotation or changed target/constraints must act on
  // the current config, never the one captured at fetch start.
  const latestRef = useRef({ config, context: null, categorySnapshot, loaded });
  const applyConfigRef = useRef(null);
  // WS99: automatic re-applies (foreground retry of a retained
  // request, cancellation-unconfirmed re-apply, hydration
  // reconcile) must not manufacture a newer user intention, so
  // they enter through separate entry points that keep the
  // original request identity / current-config guard.
  const retryPendingConfigRef = useRef(null);
  const reapplyCurrentConfigRef = useRef(null);
  // WS95: a requested config whose cancellation marker could not
  // be persisted AND whose pre-emptive cancel was not confirmed.
  // The previous config stays durable (and in memory); this is
  // retried on foreground instead of being silently dropped.
  const pendingRequestedConfigRef = useRef(null);
  // WS97: reactive mirror — the obligation is independent of
  // syncState, so an unrelated successful sync (syncNow, a
  // favourites debounce) reconciling syncState to synced can
  // neither clear it nor disarm the foreground retry. It clears
  // only when the requested config itself is reconciled into
  // the durable config, or superseded by a newer request.
  const [pendingRequestedConfig, setPendingRequestedConfig] = useState(null);
  // WS99: explicit user requests carry an identity assigned at
  // submission time, not execution time. The FIFO queue
  // serialises execution, but a foreground retry of an older
  // retained request can be enqueued AFTER a newer explicit
  // request that is still waiting — enqueue order is not user
  // intent order. The retry keeps its original request id, so
  // at execution it can tell it has been superseded and stand
  // down instead of overriding the newer explicit decision.
  const explicitRequestSeqRef = useRef(0);
  const latestExplicitRequestIdRef = useRef(0);
  const pendingRequestedIdRef = useRef(null);
  const updatePendingRequestedConfig = useCallback((next, requestId) => {
    pendingRequestedConfigRef.current = next;
    // No id means the obligation came from an automatic
    // re-apply of the durable config; its retry may only run
    // while that config is still the durable one (WS99).
    pendingRequestedIdRef.current = next ? (requestId ?? 'automatic') : null;
    setPendingRequestedConfig(next);
  }, []);
  const sameRequestedConfig = useCallback(
    (a, b) =>
      !!a &&
      !!b &&
      a.enabled === b.enabled &&
      configSignature(a) === configSignature(b),
    [],
  );
  // WS96: every native-mutation workflow (apply, syncNow,
  // debounced sync, suspend, rotate) runs through one FIFO queue.
  // Overlapping schedule/cancel operations can therefore never
  // complete out of order, and a stale completion can never clear
  // a newer operation's marker or overwrite its state: the newer
  // workflow simply has not started yet. Internal helpers below
  // assume the caller already holds the queue; only the public
  // wrappers enqueue, so queued workflows never deadlock on
  // themselves.
  const mutationQueueRef = useRef(Promise.resolve());
  const enqueueMutation = useCallback(task => {
    const run = mutationQueueRef.current.then(() => task());
    // A failed workflow must not poison the queue for the next.
    mutationQueueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }, []);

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

  // WS90/WS95: write the marker before attempting cancellation
  // (awaited so it is durable before native is touched) and
  // report whether it actually persisted. A storage failure is
  // explicit, never swallowed: callers may only make an
  // incompatible config durable when the marker persisted, the
  // cancellation is confirmed, or a replacement is installed.
  // Clearing is fire-and-forget but the ref drops immediately so
  // no retry fires for a confirmed cancellation.
  const persistPendingCancellation = useCallback(async marker => {
    const record = { ...marker, persisted: false };
    pendingCancellationRef.current = record;
    if (typeof saveAutomationPendingCancellation !== 'function') {
      return false;
    }
    try {
      await saveAutomationPendingCancellation({
        signature: marker.signature,
        enabled: marker.enabled,
      });
      record.persisted = true;
      return true;
    } catch {
      return false;
    }
  }, []);
  // One native cancel attempt; true only on explicit confirmation.
  const attemptCancelAutomation = useCallback(async () => {
    if (typeof cancelAutomation !== 'function') {
      return false;
    }
    try {
      const result = await cancelAutomation();
      return result?.cancelled === true;
    } catch {
      return false;
    }
  }, []);
  const clearPendingCancellation = useCallback(() => {
    pendingRestoredRef.current = false;
    if (!pendingCancellationRef.current) {
      return;
    }
    pendingCancellationRef.current = null;
    if (typeof saveAutomationPendingCancellation === 'function') {
      saveAutomationPendingCancellation(null).catch(() => {});
    }
  }, []);

  // syncAutomation wrapper (WS90): a disabled/invalid config makes
  // the service cancel native work, so persist the pending marker
  // before the attempt. The marker is NOT cleared here (WS93):
  // reconcileSyncResult inspects the result first and clears only
  // on a confirmed install/cancellation. A native-unavailable
  // disabled/invalid result confirmed nothing — native was never
  // touched — so the marker and the unconfirmed state must
  // survive for hydration/foreground retry.
  const syncWithCancellationMarker = useCallback(
    async (cfg, syncContext, payloadForValidation, options = {}) => {
      const check = validateAutomation(cfg, payloadForValidation);
      if (
        (!cfg.enabled || !check.valid) &&
        !options.markerAlreadyPersisted &&
        !options.cancellationAlreadyConfirmed
      ) {
        const markerPersisted = await persistPendingCancellation({
          signature: configSignature(cfg),
          enabled: cfg.enabled,
        });
        if (!markerPersisted) {
          // WS95: syncAutomation persists the config before it
          // cancels, so without a durable marker it may only run
          // once cancellation is already confirmed. Otherwise
          // nothing is saved and the failure stays explicit.
          const confirmed = await attemptCancelAutomation();
          if (!confirmed) {
            return {
              config: cfg,
              payload: payloadForValidation,
              validation: check,
              synced: false,
              reason: 'marker-persistence-failed',
            };
          }
          clearPendingCancellation();
        }
      }
      return syncAutomation(cfg, syncContext);
    },
    [
      persistPendingCancellation,
      attemptCancelAutomation,
      clearPendingCancellation,
    ],
  );

  // WS80/WS84: cancel native periodic work so an obsolete config
  // cannot keep executing while the requested config's category
  // snapshot is pending/failed. Transactional: installed/
  // suspended state only changes after cancellation is confirmed
  // ({cancelled: true}). A rejection or {cancelled: false}
  // preserves the installed signature, records an explicit
  // unconfirmed state, and stays retry-eligible on foreground.
  // Returns true only when suspension is confirmed.
  const suspendNativeInternal = useCallback(
    async (cfg, snapshotStatus, options = {}) => {
      const signature = configSignature(cfg);
      // WS96: a suspend queued for a config that is no longer the
      // latest requested one is stale — the newer workflow owns
      // native state, and this cancel must not land after it.
      const latest = latestRef.current.config;
      if (
        latest &&
        (configSignature(latest) !== signature ||
          latest.enabled !== cfg.enabled)
      ) {
        return false;
      }
      if (suspendedForRef.current === signature) {
        updateSyncState({
          status: snapshotStatus === 'failed' ? 'failed' : 'pending',
          nativeSuspended: true,
          cancellationUnconfirmed: false,
        });
        return true;
      }
      // WS90: marker first — if this cancel fails or the app
      // dies mid-attempt, hydration restores the unconfirmed
      // state and retries instead of forgetting the old schedule
      // may still be executing. WS95: a marker that failed to
      // persist is named in the failure message; the cancel is
      // still attempted, and only its confirmation clears this.
      let markerPersisted = options.markerAlreadyPersisted === true;
      if (!markerPersisted && !options.cancellationAlreadyConfirmed) {
        markerPersisted = await persistPendingCancellation({
          signature,
          enabled: true,
        });
      }
      const confirmed =
        options.cancellationAlreadyConfirmed === true ||
        (await attemptCancelAutomation());
      if (!confirmed) {
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
        setMessage(
          markerPersisted
            ? 'Saved. Could not confirm the previous schedule paused, so it may still run the old settings. It will retry when the app returns to the foreground.'
            : 'Could not save the retry marker or confirm the previous schedule paused, so it may still run the old settings. It will retry when the app returns to the foreground.',
        );
        return false;
      }
      suspendedForRef.current = signature;
      installedSignatureRef.current = null;
      lastSyncedSignatureRef.current = '';
      clearPendingCancellation();
      persistSuspended(signature);
      updateSyncState({
        status: snapshotStatus === 'failed' ? 'failed' : 'pending',
        nativeSuspended: true,
        cancellationUnconfirmed: false,
      });
      return true;
    },
    [
      updateSyncState,
      persistSuspended,
      persistPendingCancellation,
      attemptCancelAutomation,
      clearPendingCancellation,
    ],
  );
  const suspendNative = useCallback(
    (cfg, snapshotStatus) =>
      enqueueMutation(() => suspendNativeInternal(cfg, snapshotStatus)),
    [enqueueMutation, suspendNativeInternal],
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
      // WS97: an unrelated sync succeeding does not discharge a
      // preserved requested config. Its outcome still updates
      // installed/marker bookkeeping below, but the explicit
      // unconfirmed state and message are restored afterwards.
      const pendingObligation =
        pendingRequestedConfigRef.current &&
        !sameRequestedConfig(pendingRequestedConfigRef.current, cfg)
          ? pendingRequestedConfigRef.current
          : null;
      const restorePendingObligation = () => {
        if (!pendingObligation) return false;
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
        setMessage(
          'Could not save the retry marker or confirm the previous schedule stopped, so your previous settings are kept. It will retry when the app returns to the foreground.',
        );
        return true;
      };
      if (result?.reason === 'marker-persistence-failed') {
        // WS95: neither the marker nor the cancellation could be
        // confirmed, and syncAutomation was never called, so the
        // previous durable config and schedule are untouched.
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
        setMessage(
          'Could not save the retry marker or confirm the previous schedule stopped, so your previous settings are kept. It will retry when the app returns to the foreground.',
        );
        return;
      }
      if (result?.reason === 'native-unavailable') {
        // WS93: reconcile the result BEFORE clearing anything.
        // Native-unavailable means the schedule/cancel never
        // reached WorkManager, so a disabled/invalid config has
        // NOT stopped the previous schedule: keep the pending
        // marker, keep the installed signature, and report
        // unconfirmed — never "off". Only a valid enabled config
        // with no cancellation owed is plain unavailable.
        const cancellationOwed =
          !cfg.enabled ||
          (result.validation && !result.validation.valid) ||
          pendingCancellationRef.current != null;
        updateSyncState({
          status: cancellationOwed ? 'failed' : 'unavailable',
          nativeSuspended: cancellationOwed
            ? false
            : syncStateRef.current.nativeSuspended,
          cancellationUnconfirmed:
            cancellationOwed ||
            syncStateRef.current.cancellationUnconfirmed,
        });
        if (cancellationOwed) {
          setMessage(
            cfg.enabled
              ? 'Saved. Could not confirm the previous schedule paused, so it may still run the old settings. It will retry when the app returns to the foreground.'
              : 'Auto-rotation is off in settings, but could not confirm the previous schedule stopped. It will retry when the app returns to the foreground.',
          );
        } else if (wasWaiting) {
          setMessage(
            'Saved. Native scheduler unavailable — rebuild the Android app.',
          );
        }
        return;
      }
      if (!cfg.enabled) {
        // WS89: confirmed cancellation invalidates BOTH signatures
        // — installed and last-synced payload — so restoring the
        // identical config later can never dedupe against a
        // schedule that no longer exists.
        installedSignatureRef.current = null;
        lastSyncedSignatureRef.current = '';
        suspendedForRef.current = null;
        clearPendingCancellation();
        persistSuspended(null);
        updateSyncState({
          status: 'disabled',
          nativeSuspended: false,
          cancellationUnconfirmed: false,
        });
        restorePendingObligation();
        return;
      }
      if (result?.synced) {
        installedSignatureRef.current = configSignature(cfg);
        suspendedForRef.current = null;
        clearPendingCancellation();
        persistSuspended(null);
        updateSyncState({
          status: 'synced',
          nativeSuspended: false,
          cancellationUnconfirmed: false,
        });
        if (restorePendingObligation()) {
          // WS97: obligation still owed; keep its message.
        } else if (wasWaiting) {
          setMessage(
            result.validation?.warnings?.[0] ||
              `Auto-rotation synced — rotating every ${cfg.intervalHours}h via WorkManager.`,
          );
        }
      } else if (result?.reason === 'invalid') {
        // WS89: same invalidation as disable — e.g. removing the
        // sole favourite cancels native work; restoring that exact
        // favourite must reinstall, not dedupe on the old payload
        // signature.
        installedSignatureRef.current = null;
        lastSyncedSignatureRef.current = '';
        suspendedForRef.current = null;
        clearPendingCancellation();
        persistSuspended(null);
        updateSyncState({
          status: 'failed',
          nativeSuspended: true,
          cancellationUnconfirmed: false,
        });
        if (restorePendingObligation()) {
          // WS97: as above.
        } else if (wasWaiting && result.validation?.errors?.[0]) {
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
    [
      updateSyncState,
      persistSuspended,
      clearPendingCancellation,
      sameRequestedConfig,
    ],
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
    (cfg, vaultManifestOverride) => {
      // WS96: a queued apply executes against the latest
      // context/snapshot at execution time, not the ones captured
      // when it was invoked behind another mutation.
      const baseContext = latestRef.current.context || context;
      const snapshot = latestRef.current.categorySnapshot || categorySnapshot;
      return {
        ...baseContext,
        vaultManifest: vaultManifestOverride ?? baseContext.vaultManifest,
        categoryWallpapers: snapshotForConfig(
          cfg,
          snapshot,
          lastGoodCategoryItemsRef.current,
        ).items,
      };
    },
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
      } else if (pendingCancellationRef.current) {
        // WS94: an incompatible config was persisted with a
        // cancellation obligation and the install then failed —
        // the previous schedule may still be executing the old
        // config, so this is unconfirmed, not a plain sync
        // failure. Foreground/hydration retries the install (or
        // the suspension) and clears the marker only on confirm.
        updateSyncState({
          status: 'failed',
          nativeSuspended: false,
          cancellationUnconfirmed: true,
        });
        setMessage(
          'Saved. Could not confirm the previous schedule paused, so it may still run the old settings. It will retry when the app returns to the foreground.',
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
  const syncNowInternal = useCallback(async nextManifest => {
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
        await suspendNativeInternal(cfg, snapshot.status);
      }
      return false;
    }
    try {
      const result = await syncWithCancellationMarker(
        cfg,
        syncContext,
        nextPayload,
      );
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
  }, [
    suspendNativeInternal,
    reconcileSyncResult,
    handleSyncFailure,
    syncWithCancellationMarker,
  ]);
  const syncNow = useCallback(
    nextManifest => enqueueMutation(() => syncNowInternal(nextManifest)),
    [enqueueMutation, syncNowInternal],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Status-aware read: 'failed' (backend read failure) is
        // explicit and blocks controls/persistence — the default
        // config must never be saved over unseen saved data.
        // Mocks/older services without the result API fall back to
        // the plain load.
        const [
          result,
          persistedLastGood,
          persistedSuspended,
          persistedPendingCancellation,
        ] = await Promise.all([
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
          // WS90: a cancellation that failed (or was interrupted
          // by process death) before restart.
          typeof loadAutomationPendingCancellation === 'function'
            ? loadAutomationPendingCancellation().catch(() => null)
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
        if (persistedPendingCancellation) {
          // WS90: restore the explicit unconfirmed state; the
          // reconcile effect below retries once after hydration
          // (disable/invalid re-applies, a category config whose
          // snapshot is not ready re-suspends, anything else
          // installs via the debounced sync and clears it). This
          // takes precedence over the suspended marker: pending
          // means cancellation was never confirmed.
          pendingCancellationRef.current = {
            ...persistedPendingCancellation,
            persisted: true,
          };
          pendingRestoredRef.current = true;
          updateSyncState({
            status: 'failed',
            nativeSuspended: false,
            cancellationUnconfirmed: true,
          });
          setMessage(
            result.config.enabled
              ? 'Saved. Could not confirm the previous schedule paused, so it may still run the old settings. It will retry.'
              : 'Auto-rotation is off in settings, but could not confirm the previous schedule stopped. It will retry.',
          );
        } else if (
          persistedSuspended &&
          result.config.enabled &&
          persistedSuspended === configSignature(result.config)
        ) {
          // Suspended state survives restart: native work was
          // confirmed-cancelled for exactly this saved config.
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
      !syncState.cancellationUnconfirmed &&
      !pendingRequestedConfig
    ) {
      return undefined;
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        return;
      }
      setCategoryFetchNonce(nonce => nonce + 1);
      setSyncRetryNonce(nonce => nonce + 1);
      // WS97: check the preserved request first and
      // unconditionally — an unrelated sync may have reconciled
      // cancellationUnconfirmed away, but the obligation itself
      // survives until this retry reconciles or a newer request
      // supersedes it. It is not cleared here: applyConfig
      // clears it only once the config becomes durable, and
      // re-arms it if marker+cancel fail again.
      const pendingRequested = pendingRequestedConfigRef.current;
      if (pendingRequested && retryPendingConfigRef.current) {
        // WS99: retry with the retained request's original id —
        // if a newer explicit request was submitted while this
        // retry queued behind it, the retry stands down.
        retryPendingConfigRef.current(
          pendingRequested,
          pendingRequestedIdRef.current,
        );
        return;
      }
      if (syncStateRef.current.cancellationUnconfirmed) {
        const latest = latestRef.current.config;
        // WS90: if the requested config can now install (valid,
        // snapshot ready), the debounced sync above replaces the
        // old schedule and clears the marker — firing a cancel
        // here could land after that install and kill it.
        const latestPayload = buildAutomationPayload(latest, {
          ...latestRef.current.context,
          apiBaseUrl: API_BASE_URL,
        });
        const installable =
          latest.enabled &&
          validateAutomation(latest, latestPayload).valid &&
          canPushPayload(
            latest,
            latestPayload,
            latestRef.current.categorySnapshot,
            lastGoodCategoryItemsRef.current,
          );
        if (latest.enabled && !installable) {
          // Invalid enabled configs re-apply so the service
          // cancel confirms; category-pending configs suspend.
          if (
            validateAutomation(latest, latestPayload).valid &&
            reapplyCurrentConfigRef.current
          ) {
            suspendNative(latest, 'failed');
          } else if (reapplyCurrentConfigRef.current) {
            reapplyCurrentConfigRef.current(latest);
          }
        } else if (!latest.enabled && reapplyCurrentConfigRef.current) {
          // Disable whose cancellation was unconfirmed: re-apply
          // the disabled config to retry the native cancel.
          reapplyCurrentConfigRef.current(latest);
        }
      }
    });
    return () => subscription?.remove?.();
  }, [
    categorySnapshot.status,
    syncState.status,
    syncState.cancellationUnconfirmed,
    pendingRequestedConfig,
    suspendNative,
  ]);

  const applyConfigInternal = useCallback(
    async (next, request = {}) => {
      // WS99: a superseded request stands down at execution.
      // Explicit requests and retained-request retries carry
      // the id assigned when the user submitted them; if a
      // newer explicit request exists by the time this queued
      // operation runs, applying this one would override the
      // user's latest decision (the newer request is ahead in
      // the queue or already applied). Automatic re-applies of
      // the durable config carry no id and instead must still
      // match the current config at execution.
      if (
        typeof request.requestId === 'number' &&
        request.requestId < latestExplicitRequestIdRef.current
      ) {
        if (pendingRequestedIdRef.current === request.requestId) {
          updatePendingRequestedConfig(null);
        }
        return;
      }
      if (
        request.requestId === 'automatic' &&
        !sameRequestedConfig(
          normalizeAutomation(next),
          latestRef.current.config,
        )
      ) {
        updatePendingRequestedConfig(null);
        return;
      }
      if (request.automatic) {
        const current = latestRef.current.config;
        if (
          !sameRequestedConfig(normalizeAutomation(next), current) ||
          (pendingRequestedConfigRef.current &&
            !sameRequestedConfig(
              pendingRequestedConfigRef.current,
              normalizeAutomation(next),
            ))
        ) {
          return;
        }
      }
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
      // WS96: execution-time previous config (this apply may have
      // queued behind another mutation).
      const previousConfig = latestRef.current.config || config;
      // WS97: a newer, different request supersedes a preserved
      // WS95 retry. Re-applying the preserved config itself does
      // not clear it up front — it clears only once reconciled
      // into the durable config below, and re-arms on failure.
      if (
        pendingRequestedConfigRef.current &&
        !sameRequestedConfig(pendingRequestedConfigRef.current, normalized)
      ) {
        updatePendingRequestedConfig(null);
      }
      const nextContext = contextForConfig(normalized);
      const nextPayload = buildAutomationPayload(normalized, {
        ...nextContext,
        apiBaseUrl: API_BASE_URL,
      });
      // WS94: persist the cancellation obligation BEFORE the
      // incompatible config is persisted (saveAutomation below, or
      // syncAutomation's internal save). Persisting the config
      // first left an interruption window: process death after
      // the save but before suspendNative's marker meant restart
      // saw the new saved config, no marker, and an unknown
      // installed state it treated as that config — while native
      // kept executing the previous one. Marker-first closes it:
      // hydration restores the obligation and retries the
      // suspension/install, clearing only on confirmation. A
      // same-config refresh owes no cancellation and writes no
      // marker; an already-unconfirmed cancellation is refreshed
      // to the newest requested config.
      //
      // WS95: if the marker itself cannot be persisted, the
      // config may only become durable after cancellation is
      // confirmed (or, below, a replacement installs). So attempt
      // the cancel now, before setConfig/save/sync: confirmed
      // means the old schedule is gone and saving is safe; not
      // confirmed means the previous config stays durable and in
      // memory, the failure is explicit, and the requested
      // config is kept for foreground retry.
      const requestedSignature = configSignature(normalized);
      const incompatible =
        (requestedSignature !== configSignature(previousConfig) ||
          normalized.enabled !== previousConfig.enabled) &&
        installedSignatureRef.current !== requestedSignature;
      const check = validateAutomation(normalized, nextPayload);
      const cancellationOwed =
        incompatible ||
        !normalized.enabled ||
        !check.valid ||
        syncStateRef.current.cancellationUnconfirmed;
      let markerPersisted = false;
      let cancellationConfirmed = false;
      if (cancellationOwed) {
        markerPersisted = await persistPendingCancellation({
          signature: requestedSignature,
          enabled: normalized.enabled,
        });
        if (!markerPersisted) {
          cancellationConfirmed = await attemptCancelAutomation();
          if (!cancellationConfirmed) {
            updatePendingRequestedConfig(normalized, request.requestId);
            updateSyncState({
              status: 'failed',
              nativeSuspended: false,
              cancellationUnconfirmed: true,
            });
            setMessage(
              'Could not save the retry marker or confirm the previous schedule stopped, so your previous settings are kept. It will retry when the app returns to the foreground.',
            );
            return;
          }
          // Old schedule confirmed gone: no obligation remains.
          clearPendingCancellation();
          installedSignatureRef.current = null;
          lastSyncedSignatureRef.current = '';
          suspendedForRef.current = null;
        }
      }
      setConfig(normalized);
      latestRef.current = { ...latestRef.current, config: normalized };
      const currentSnapshot =
        latestRef.current.categorySnapshot || categorySnapshot;
      if (
        !canPushPayload(
          normalized,
          nextPayload,
          currentSnapshot,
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
          currentSnapshot,
          lastGoodCategoryItemsRef.current,
        );
        const signature = configSignature(normalized);
        const sameConfigRefresh =
          !syncStateRef.current.cancellationUnconfirmed &&
          ((previousConfig.enabled &&
            configSignature(previousConfig) === signature) ||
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
          const confirmed = await suspendNativeInternal(
            normalized,
            snapshot.status,
            {
              markerAlreadyPersisted: markerPersisted,
              cancellationAlreadyConfirmed: cancellationConfirmed,
            },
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
        // WS97: requested config is now the durable saved config
        // (suspension/install continues under the normal marker
        // obligation), so the preserved-request obligation is
        // reconciled.
        if (
          sameRequestedConfig(pendingRequestedConfigRef.current, normalized)
        ) {
          updatePendingRequestedConfig(null);
        }
        return;
      }
      let result;
      try {
        result = await syncWithCancellationMarker(
          normalized,
          nextContext,
          nextPayload,
          {
            markerAlreadyPersisted: markerPersisted,
            cancellationAlreadyConfirmed: cancellationConfirmed,
          },
        );
      } catch {
        handleSyncFailure(normalized, nextPayload);
        if (
          sameRequestedConfig(pendingRequestedConfigRef.current, normalized)
        ) {
          updatePendingRequestedConfig(null);
        }
        return;
      }
      if (result.synced) {
        lastSyncedSignatureRef.current = JSON.stringify(result.payload);
      }
      reconcileSyncResult(normalized, result);
      if (result.reason === 'marker-persistence-failed') {
        // Not durable: keep/re-arm the preserved request (WS97).
        updatePendingRequestedConfig(normalized, request.requestId);
        // Reconcile already set the explicit WS95 message/state.
      } else if (result.reason === 'native-unavailable' && !normalized.enabled) {
        // WS93: never report "off" when the cancel never reached
        // native; reconcile already set the unconfirmed state.
        setMessage(
          'Auto-rotation is off in settings, but could not confirm the previous schedule stopped. It will retry when the app returns to the foreground.',
        );
      } else if (
        result.reason === 'native-unavailable' &&
        !result.validation.valid
      ) {
        setMessage(
          `${result.validation.errors[0]} Could not confirm the previous schedule stopped — it will retry when the app returns to the foreground.`,
        );
      } else if (!normalized.enabled) {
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
      if (
        result.reason !== 'marker-persistence-failed' &&
        sameRequestedConfig(pendingRequestedConfigRef.current, normalized)
      ) {
        updatePendingRequestedConfig(null);
      }
    },
    [
      loaded,
      loadError,
      config,
      contextForConfig,
      categorySnapshot,
      suspendNativeInternal,
      updateSyncState,
      reconcileSyncResult,
      handleSyncFailure,
      syncWithCancellationMarker,
      persistPendingCancellation,
      attemptCancelAutomation,
      clearPendingCancellation,
      sameRequestedConfig,
      updatePendingRequestedConfig,
    ],
  );
  // WS99: identity is assigned synchronously at submission,
  // before enqueueing, so queue position can never make an
  // older intention look newer than a later explicit decision.
  const applyConfig = useCallback(
    next => {
      explicitRequestSeqRef.current += 1;
      const requestId = explicitRequestSeqRef.current;
      latestExplicitRequestIdRef.current = requestId;
      return enqueueMutation(() =>
        applyConfigInternal(next, { requestId }),
      );
    },
    [enqueueMutation, applyConfigInternal],
  );
  const retryPendingConfig = useCallback(
    (next, requestId) =>
      enqueueMutation(() => applyConfigInternal(next, { requestId })),
    [enqueueMutation, applyConfigInternal],
  );
  const reapplyCurrentConfig = useCallback(
    next =>
      enqueueMutation(() =>
        applyConfigInternal(next, { automatic: true }),
      ),
    [enqueueMutation, applyConfigInternal],
  );
  useEffect(() => {
    applyConfigRef.current = applyConfig;
    retryPendingConfigRef.current = retryPendingConfig;
    reapplyCurrentConfigRef.current = reapplyCurrentConfig;
  }, [applyConfig, retryPendingConfig, reapplyCurrentConfig]);

  // WS90 hydration reconcile: a restored pending-cancellation
  // marker retries exactly once per marker. Disabled/invalid
  // configs re-apply (the service cancels and confirms); a
  // category config whose snapshot is not ready re-suspends;
  // any other enabled config installs through the debounced
  // sync, which clears the marker on confirmed install — so no
  // cancel is fired that could land after that install.
  useEffect(() => {
    if (!loaded || (config.enabled && !isReady)) {
      // Wait for favourites: an unready context would look like
      // an invalid empty-favourites config and cancel wrongly.
      return;
    }
    const marker = pendingCancellationRef.current;
    if (!marker || !pendingRestoredRef.current) {
      return;
    }
    const attemptKey = `${marker.signature}|${marker.enabled}`;
    if (pendingRetryAttemptedRef.current === attemptKey) {
      return;
    }
    const nextPayload = buildAutomationPayload(config, {
      ...context,
      apiBaseUrl: API_BASE_URL,
    });
    const check = validateAutomation(config, nextPayload);
    if (!config.enabled || !check.valid) {
      pendingRetryAttemptedRef.current = attemptKey;
      pendingRestoredRef.current = false;
      reapplyCurrentConfigRef.current?.(config);
    } else if (
      !canPushPayload(
        config,
        nextPayload,
        categorySnapshot,
        lastGoodCategoryItemsRef.current,
      )
    ) {
      pendingRetryAttemptedRef.current = attemptKey;
      pendingRestoredRef.current = false;
      suspendNative(config, categorySnapshot.status);
    }
    // Otherwise the debounced sync installs and clears the marker.
  }, [loaded, isReady, config, context, categorySnapshot, suspendNative]);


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
      // WS96: queued behind any in-flight mutation, and skipped
      // if a newer config was requested meanwhile — a stale
      // debounced sync must never install/cancel over it, clear
      // its marker, or overwrite its state.
      enqueueMutation(async () => {
        const latest = latestRef.current.config;
        if (
          latest &&
          (configSignature(latest) !== configSignature(config) ||
            latest.enabled !== config.enabled)
        ) {
          return;
        }
        // WS98: rebuild context and payload at execution time.
        // This sync may have queued behind another mutation while
        // favourites/collections/vault/category items changed
        // (A -> empty -> A): the captured context/payload would
        // install or cancel for a state that no longer exists.
        // The final native payload must reflect the latest
        // context for this config.
        const latestContext = latestRef.current.context || context;
        const latestSnapshot =
          latestRef.current.categorySnapshot || categorySnapshot;
        const executionContext = {
          ...latestContext,
          categoryWallpapers: snapshotForConfig(
            config,
            latestSnapshot,
            lastGoodCategoryItemsRef.current,
          ).items,
        };
        const executionPayload = buildAutomationPayload(config, {
          ...executionContext,
          apiBaseUrl: API_BASE_URL,
        });
        if (
          !canPushPayload(
            config,
            executionPayload,
            latestSnapshot,
            lastGoodCategoryItemsRef.current,
          )
        ) {
          if (
            !syncStateRef.current.cancellationUnconfirmed &&
            installedSignatureRef.current &&
            installedSignatureRef.current !== configSignature(config)
          ) {
            await suspendNativeInternal(config, latestSnapshot.status);
          }
          return;
        }
        // WS89: dedupe only against a confirmed-installed
        // schedule. A payload signature alone must never suppress
        // reinstall after a confirmed cancellation removed that
        // schedule (sole favourite removed, then restored
        // identically).
        if (
          JSON.stringify(executionPayload) ===
            lastSyncedSignatureRef.current &&
          installedSignatureRef.current === configSignature(config)
        ) {
          return;
        }
        try {
          const result = await syncWithCancellationMarker(
            config,
            executionContext,
            executionPayload,
          );
          if (result.synced) {
            lastSyncedSignatureRef.current = JSON.stringify(result.payload);
          }
          reconcileSyncResult(config, result);
        } catch {
          // WS82/WS84: automatic failure reconciles the message
          // and arms the foreground retry.
          handleSyncFailure(config, executionPayload);
        }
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
    suspendNativeInternal,
    updateSyncState,
    reconcileSyncResult,
    handleSyncFailure,
    syncWithCancellationMarker,
    enqueueMutation,
  ]);

  const handleRotateNowInternal = useCallback(async () => {
    if (!loaded) {
      setMessage(
        loadError ||
          'Auto-rotation settings are still loading — try again in a moment.',
      );
      return;
    }
    // WS96: execution-time config/context (may have queued).
    const cfg = latestRef.current.config || config;
    const ctx = latestRef.current.context || context;
    const snapshot = latestRef.current.categorySnapshot || categorySnapshot;
    const nextPayload = buildAutomationPayload(cfg, {
      ...ctx,
      apiBaseUrl: API_BASE_URL,
    });
    if (
      !snapshotReady(
        cfg,
        nextPayload,
        snapshot,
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
        snapshot.status === 'failed'
          ? 'Could not load category wallpapers — keeping the previous rotation list. Check connection and try again.'
          : 'Category wallpapers are still loading — try again in a moment.',
      );
      if (snapshot.status === 'failed') {
        setCategoryFetchNonce(nonce => nonce + 1);
      }
      return;
    }
    setRotating(true);
    try {
      await rotateNow(cfg, ctx);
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
  const handleRotateNow = useCallback(
    () => enqueueMutation(() => handleRotateNowInternal()),
    [enqueueMutation, handleRotateNowInternal],
  );

  const value = useMemo(
    () => ({
      config,
      loaded,
      loadError,
      categorySnapshotStatus: categorySnapshot.status,
      syncState,
      pendingRequestedConfig,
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
      pendingRequestedConfig,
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
