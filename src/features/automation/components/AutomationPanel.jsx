import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Pressable,
  Switch,
  StyleSheet,
  ToastAndroid,
  Platform,
} from 'react-native';
import {
  RefreshCw,
  Wifi,
  BatteryCharging,
  Moon,
  BatteryWarning,
  Minus,
  Plus,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { API_BASE_URL } from '../../../config/api';
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
} from '../../../utils/constants';
import { fetchDiscoverWallpapers } from '../../../services/wallpaperApi';
import {
  AUTOMATION_INTERVALS_HOURS,
  AUTOMATION_MODE_OPTIONS,
  automationProviderLabel,
  buildAutomationPayload,
  formatHourLabel,
  normalizeAutomation,
  validateAutomation,
} from '../../../utils/automation';
import {
  loadVaultManifest,
  subscribeVaultManifest,
} from '../../../services/vaultService';
import {
  getAutomationStatus,
  loadAutomation,
  rotateNow,
  syncAutomation,
} from '../../../services/automationService';
import { GlassCard, AppText, AppButton, Divider } from '../../../components';

const TARGET_OPTIONS = [
  { key: 'home', label: 'Home' },
  { key: 'lock', label: 'Lock' },
  { key: 'both', label: 'Both' },
];
const SOURCE_OPTIONS = [
  { key: 'favourites', label: 'Favourites' },
  { key: 'collection', label: 'Collection' },
  { key: 'category', label: 'Live category' },
];

function ChipRow({ options, selectedKey, onSelect, theme }) {
  return (
    <View style={styles.chipRow}>
      {options.map(({ key, label }) => {
        const selected = key === selectedKey;
        return (
          <Pressable
            key={String(key)}
            onPress={() => onSelect(key)}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            style={[
              styles.chip,
              {
                backgroundColor: selected ? theme.colors.primary : theme.colors.glass,
                borderColor: selected ? theme.colors.primary : theme.colors.glassBorder,
                borderRadius: theme.radius.full,
              },
            ]}
          >
            <AppText
              variant="caption"
              weight="semibold"
              color={selected ? theme.colors.background : 'text'}
            >
              {label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function HourStepper({ label, hour, onChange, theme }) {
  const step = delta => onChange((hour + delta + 24) % 24);
  return (
    <View style={styles.hourStepper}>
      <AppText variant="caption" style={styles.flex1}>
        {label}
      </AppText>
      <Pressable
        onPress={() => step(-1)}
        accessibilityRole="button"
        accessibilityLabel={`${label} one hour earlier`}
        style={[styles.stepBtn, { borderColor: theme.colors.glassBorder }]}
      >
        <Minus size={15} color={theme.colors.text} />
      </Pressable>
      <AppText variant="caption" weight="semibold" style={styles.hourValue}>
        {formatHourLabel(hour)}
      </AppText>
      <Pressable
        onPress={() => step(1)}
        accessibilityRole="button"
        accessibilityLabel={`${label} one hour later`}
        style={[styles.stepBtn, { borderColor: theme.colors.glassBorder }]}
      >
        <Plus size={15} color={theme.colors.text} />
      </Pressable>
    </View>
  );
}

export function AutomationPanel() {
  const { theme } = useTheme();
  const { favoriteIds, collections, savedWallpapersMap, getSavedWallpaperById, isReady } =
    useFavorites();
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
  const [categorySnapshot, setCategorySnapshot] = useState({ key: '', items: [] });

  // Phase C: vault manifest drives file:// preference in snapshot
  // URLs; subscribe so vault sync/clear updates payloads live.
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
    if (config.sourceType !== 'category') {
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
  }, [config.sourceType, config.category, config.provider]);

  const context = useMemo(
    () => ({
      favoriteWallpapers: favoriteIds.map(id => getSavedWallpaperById(id)).filter(Boolean),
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
    () => buildAutomationPayload(config, { ...context, apiBaseUrl: API_BASE_URL }),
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
        setMessage('Saved. Native scheduler unavailable — rebuild the Android app.');
      }
    },
    [context],
  );

  // Keep the native offline snapshot fresh when favourites/collections
  // change while rotation is enabled.
  useEffect(() => {
    if (!loaded || !isReady || !config.enabled) {
      return undefined;
    }
    const payload = buildAutomationPayload(config, { ...context, apiBaseUrl: API_BASE_URL });
    const signature = JSON.stringify(payload);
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

  const handleRotateNow = async () => {
    setRotating(true);
    try {
      await rotateNow(config, context);
      setMessage('Rotation queued — wallpaper will change shortly.');
      setTimeout(() => {
        getAutomationStatus().then(setStatus).catch(() => {});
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
  };

  const lastRunText = status?.lastRunAt
    ? `Last rotation: ${new Date(status.lastRunAt).toLocaleString()}`
    : 'No rotation has run yet.';

  return (
    <GlassCard variant="surface" padding="lg" radius="xl">
      <View style={styles.row}>
        <View style={{ flex: 1, marginRight: theme.spacing.sm }}>
          <AppText variant="bodyMedium" weight="semibold">
            Auto-rotate wallpaper
          </AppText>
          <AppText variant="caption" style={{ marginTop: 2 }}>
            WorkManager schedule — survives app close and reboot.
          </AppText>
        </View>
        <Switch
          value={config.enabled}
          onValueChange={enabled => applyConfig({ ...config, enabled })}
          accessibilityLabel="Enable auto-rotation"
        />
      </View>

      <Divider spacing="md" />
      <AppText variant="label">TARGET</AppText>
      <ChipRow
        theme={theme}
        options={TARGET_OPTIONS}
        selectedKey={config.target}
        onSelect={target => applyConfig({ ...config, target })}
      />

      <AppText variant="label" style={styles.sectionLabel}>
        EVERY
      </AppText>
      <ChipRow
        theme={theme}
        options={AUTOMATION_INTERVALS_HOURS.map(h => ({ key: h, label: `${h}h` }))}
        selectedKey={config.intervalHours}
        onSelect={intervalHours => applyConfig({ ...config, intervalHours })}
      />

      <AppText variant="label" style={styles.sectionLabel}>
        SOURCE
      </AppText>
      <ChipRow
        theme={theme}
        options={SOURCE_OPTIONS}
        selectedKey={config.sourceType}
        onSelect={sourceType => applyConfig({ ...config, sourceType })}
      />

      {config.sourceType === 'collection' &&
        (collections.length === 0 ? (
          <AppText variant="caption" color="textSecondary" style={{ marginTop: theme.spacing.sm }}>
            No collections yet — create one from a wallpaper's details.
          </AppText>
        ) : (
          <ChipRow
            theme={theme}
            options={collections.map(c => ({ key: c.id, label: c.name }))}
            selectedKey={config.collectionId}
            onSelect={collectionId => applyConfig({ ...config, collectionId })}
          />
        ))}

      {config.sourceType === 'category' && (
        <ChipRow
          theme={theme}
          options={WALLPAPER_CATEGORIES.map(c => ({ key: c.id, label: c.label }))}
          selectedKey={config.category}
          onSelect={category => applyConfig({ ...config, category })}
        />
      )}

      <AppText variant="label" style={styles.sectionLabel}>
        PROVIDER
      </AppText>
      <ChipRow
        theme={theme}
        options={WALLPAPER_PROVIDERS.map(p => ({ key: p.id, label: p.label }))}
        selectedKey={config.provider}
        onSelect={provider => applyConfig({ ...config, provider })}
      />
      <AppText
        variant="caption"
        color="textSecondary"
        style={{ marginTop: theme.spacing.xs }}
      >
        {config.provider === 'all'
          ? 'Rotate from every source.'
          : config.sourceType === 'category'
            ? `Live category fetches only ${automationProviderLabel(config.provider)} wallpapers.`
            : `Only ${automationProviderLabel(config.provider)} wallpapers in your ${
                config.sourceType === 'collection' ? 'collection' : 'favourites'
              } rotate.`}
      </AppText>
      {config.provider !== 'all' &&
        config.sourceType !== 'category' &&
        payload.snapshotUrls.length === 0 && (
          <AppText
            variant="caption"
            color="danger"
            style={{ marginTop: theme.spacing.xs }}
          >
            {validation.errors[0]}
          </AppText>
        )}

      <AppText variant="label" style={styles.sectionLabel}>
        MODE
      </AppText>
      <ChipRow
        theme={theme}
        options={AUTOMATION_MODE_OPTIONS}
        selectedKey={config.mode}
        onSelect={mode => applyConfig({ ...config, mode })}
      />
      <AppText
        variant="caption"
        color="textSecondary"
        style={{ marginTop: theme.spacing.xs }}
      >
        {AUTOMATION_MODE_OPTIONS.find(o => o.key === config.mode)?.description}
      </AppText>

      <Divider spacing="md" />
      <View style={styles.row}>
        <Moon size={17} color={theme.colors.textSecondary} />
        <View style={styles.rowText}>
          <AppText variant="caption">Time-aware (dark at night)</AppText>
          <AppText variant="caption" color="textSecondary">
            {config.timeAware
              ? `Prefers dark wallpapers ${formatHourLabel(config.nightStartHour)}–${formatHourLabel(config.nightEndHour)}. Falls back to any wallpaper if none are dark.`
              : 'Prefer dark wallpapers during night hours.'}
          </AppText>
        </View>
        <Switch
          value={config.timeAware}
          onValueChange={timeAware => applyConfig({ ...config, timeAware })}
          accessibilityLabel="Time-aware rotation"
        />
      </View>
      {config.timeAware && (
        <View style={{ marginTop: theme.spacing.sm }}>
          <HourStepper
            theme={theme}
            label="Night starts"
            hour={config.nightStartHour}
            onChange={nightStartHour => applyConfig({ ...config, nightStartHour })}
          />
          <HourStepper
            theme={theme}
            label="Night ends"
            hour={config.nightEndHour}
            onChange={nightEndHour => applyConfig({ ...config, nightEndHour })}
          />
        </View>
      )}
      <View style={[styles.row, { marginTop: theme.spacing.sm }]}>
        <BatteryWarning size={17} color={theme.colors.textSecondary} />
        <View style={styles.rowText}>
          <AppText variant="caption">Pause on battery saver</AppText>
          <AppText variant="caption" color="textSecondary">
            Scheduled rotation waits; Rotate Now, widget and tile still work.
          </AppText>
        </View>
        <Switch
          value={config.pauseOnBatterySaver}
          onValueChange={pauseOnBatterySaver =>
            applyConfig({ ...config, pauseOnBatterySaver })
          }
          accessibilityLabel="Pause rotation on battery saver"
        />
      </View>

      <Divider spacing="md" />
      <View style={styles.row}>
        <Wifi size={17} color={theme.colors.textSecondary} />
        <AppText variant="caption" style={{ flex: 1, marginLeft: theme.spacing.sm }}>
          Wi-Fi only (unmetered network)
        </AppText>
        <Switch
          value={config.wifiOnly}
          onValueChange={wifiOnly => applyConfig({ ...config, wifiOnly })}
          accessibilityLabel="Wi-Fi only"
        />
      </View>
      <View style={[styles.row, { marginTop: theme.spacing.sm }]}>
        <BatteryCharging size={17} color={theme.colors.textSecondary} />
        <AppText variant="caption" style={{ flex: 1, marginLeft: theme.spacing.sm }}>
          Only while charging
        </AppText>
        <Switch
          value={config.chargingOnly}
          onValueChange={chargingOnly => applyConfig({ ...config, chargingOnly })}
          accessibilityLabel="Only while charging"
        />
      </View>

      <AppButton
        title={rotating ? 'Queuing…' : 'Rotate Now'}
        variant="glass"
        loading={rotating}
        leftIcon={<RefreshCw size={16} color={theme.colors.text} />}
        onPress={handleRotateNow}
        style={{ marginTop: theme.spacing.md }}
      />

      {Boolean(message) && (
        <AppText variant="caption" color="textSecondary" style={{ marginTop: theme.spacing.sm }}>
          {message}
        </AppText>
      )}
      {!validation.valid && config.enabled && (
        <AppText variant="caption" color="danger" style={{ marginTop: theme.spacing.xs }}>
          {validation.errors[0]}
        </AppText>
      )}
      <AppText variant="caption" color="textSecondary" style={{ marginTop: theme.spacing.xs }}>
        {lastRunText}
        {status?.lastError ? ` Last error: ${status.lastError}` : ''}
      </AppText>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: {
    minHeight: 38,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  sectionLabel: { marginTop: 16 },
  hourStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hourValue: { minWidth: 48, textAlign: 'center' },
  flex1: { flex: 1 },
  rowText: { flex: 1, marginLeft: 12 },
});
