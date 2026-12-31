import React, { useContext } from 'react';
import { View, Pressable, Switch, StyleSheet } from 'react-native';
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
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
} from '../../../utils/constants';
import {
  AUTOMATION_INTERVALS_HOURS,
  AUTOMATION_MODE_OPTIONS,
  automationProviderLabel,
  formatHourLabel,
} from '../../../utils/automation';
import {
  AutomationSyncContext,
  AutomationSyncProvider,
  useAutomationSync,
} from '../AutomationSyncProvider';
import { GlassCard, AppText, AppButton, Divider } from '../../../components';
import { formatAutomationStatus } from '../automationStatus';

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

function ChipRow({ options, selectedKey, onSelect, theme, disabled = false }) {
  return (
    <View style={styles.chipRow}>
      {options.map(({ key, label, badge }) => {
        const selected = key === selectedKey;
        return (
          <Pressable
            key={String(key)}
            disabled={disabled}
            onPress={() => onSelect(key)}
            accessibilityRole="button"
            accessibilityLabel={badge ? `${label}, ${badge}` : label}
            accessibilityState={{ selected, disabled }}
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
            {badge ? (
              <View
                style={[
                  styles.recommendedBadge,
                  {
                    backgroundColor: selected
                      ? theme.colors.background
                      : theme.colors.primary,
                    borderRadius: theme.radius.full,
                  },
                ]}
              >
                <AppText
                  variant="caption"
                  weight="bold"
                  color={selected ? 'text' : theme.colors.background}
                  style={styles.recommendedBadgeText}
                >
                  {badge}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function HourStepper({ label, hour, onChange, theme, disabled = false }) {
  const step = delta => onChange((hour + delta + 24) % 24);
  return (
    <View style={styles.hourStepper}>
      <AppText variant="caption" style={styles.flex1}>
        {label}
      </AppText>
      <Pressable
        disabled={disabled}
        accessibilityState={{ disabled }}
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
        disabled={disabled}
        accessibilityState={{ disabled }}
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

function AutomationPanelControls() {
  const { theme } = useTheme();
  const {
    config,
    loaded,
    loadError,
    syncState,
    message,
    status,
    rotating,
    payload,
    validation,
    collections,
    applyConfig,
    handleRotateNow,
  } = useAutomationSync();

  // WS76: no control may persist anything before hydration, and
  // a failed read keeps controls disabled with an explicit error.
  const controlsDisabled = !loaded;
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
          disabled={controlsDisabled}
          value={config.enabled}
          onValueChange={enabled => applyConfig({ ...config, enabled })}
          accessibilityLabel="Enable auto-rotation"
        />
      </View>

      <Divider spacing="md" />
      <AppText variant="label">TARGET</AppText>
      <ChipRow
        disabled={controlsDisabled}
        theme={theme}
        options={TARGET_OPTIONS}
        selectedKey={config.target}
        onSelect={target => applyConfig({ ...config, target })}
      />

      <AppText variant="label" style={styles.sectionLabel}>
        EVERY
      </AppText>
      <ChipRow
        disabled={controlsDisabled}
        theme={theme}
        options={AUTOMATION_INTERVALS_HOURS.map(h => ({ key: h, label: `${h}h` }))}
        selectedKey={config.intervalHours}
        onSelect={intervalHours => applyConfig({ ...config, intervalHours })}
      />

      <AppText variant="label" style={styles.sectionLabel}>
        SOURCE
      </AppText>
      <ChipRow
        disabled={controlsDisabled}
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
            disabled={controlsDisabled}
            theme={theme}
            options={collections.map(c => ({ key: c.id, label: c.name }))}
            selectedKey={config.collectionId}
            onSelect={collectionId => applyConfig({ ...config, collectionId })}
          />
        ))}

      {config.sourceType === 'category' && (
        <ChipRow
          disabled={controlsDisabled}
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
        disabled={controlsDisabled}
        theme={theme}
        options={WALLPAPER_PROVIDERS.map(p => ({
          key: p.id,
          label: p.label,
          badge: p.recommended ? 'Recommended' : undefined,
        }))}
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
      {WALLPAPER_PROVIDERS.find(p => p.id === config.provider)?.note ? (
        <AppText
          variant="caption"
          color="textSecondary"
          style={{ marginTop: theme.spacing.xs }}
        >
          {WALLPAPER_PROVIDERS.find(p => p.id === config.provider).note}
        </AppText>
      ) : null}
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
        disabled={controlsDisabled}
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
          disabled={controlsDisabled}
          value={config.timeAware}
          onValueChange={timeAware => applyConfig({ ...config, timeAware })}
          accessibilityLabel="Time-aware rotation"
        />
      </View>
      {config.timeAware && (
        <View style={{ marginTop: theme.spacing.sm }}>
          <HourStepper
            disabled={controlsDisabled}
            theme={theme}
            label="Night starts"
            hour={config.nightStartHour}
            onChange={nightStartHour => applyConfig({ ...config, nightStartHour })}
          />
          <HourStepper
            disabled={controlsDisabled}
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
          disabled={controlsDisabled}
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
          disabled={controlsDisabled}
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
          disabled={controlsDisabled}
          value={config.chargingOnly}
          onValueChange={chargingOnly => applyConfig({ ...config, chargingOnly })}
          accessibilityLabel="Only while charging"
        />
      </View>

      <AppButton
        disabled={controlsDisabled}
        title={rotating ? 'Queuing…' : 'Rotate Now'}
        variant="glass"
        loading={rotating}
        leftIcon={<RefreshCw size={16} color={theme.colors.text} />}
        onPress={handleRotateNow}
        style={{ marginTop: theme.spacing.md }}
      />

      {controlsDisabled && (
        <AppText variant="caption" color="danger" style={{ marginTop: theme.spacing.sm }}>
          {loadError ||
            'Loading auto-rotation settings…'}
        </AppText>
      )}
      {loaded && (
        <AppText
          variant="caption"
          color={
            syncState?.status === 'failed' ||
            syncState?.cancellationUnconfirmed
              ? 'danger'
              : 'textSecondary'
          }
          style={{ marginTop: theme.spacing.sm }}
        >
          {formatAutomationStatus({ config, syncState, loaded, loadError, validation })}
        </AppText>
      )}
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
    minHeight: 48,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
  },
  recommendedBadge: { paddingHorizontal: 6, paddingVertical: 2 },
  recommendedBadgeText: { fontSize: 9, letterSpacing: 0.4 },
  sectionLabel: { marginTop: 16 },
  hourStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  stepBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hourValue: { minWidth: 48, textAlign: 'center' },
  flex1: { flex: 1 },
  rowText: { flex: 1, marginLeft: 12 },
});

/**
 * Pure UI over AutomationSyncProvider (WS62): synchronisation is
 * owned by the always-mounted provider in AppProviders, so
 * collapsing this panel in Settings never stops native snapshot
 * updates. Rendered standalone (tests), it mounts its own
 * provider so the controls still work.
 */
export function AutomationPanel() {
  const sync = useContext(AutomationSyncContext);
  if (sync) {
    return <AutomationPanelControls />;
  }
  return (
    <AutomationSyncProvider>
      <AutomationPanelControls />
    </AutomationSyncProvider>
  );
}
