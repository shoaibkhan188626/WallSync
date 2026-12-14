import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Lock,
  Flashlight,
  Camera,
  Wifi,
  Signal,
  BatteryFull,
  Bell,
  MessageCircle,
  Calendar,
  Clock,
  Image as ImageIcon,
  Music,
  Map,
  Settings,
  Phone,
  Globe,
  Search,
  ChevronUp,
} from 'lucide-react-native';
import { AppText } from '../../../components';
import {
  formatPreviewClock,
  formatPreviewDate,
  msUntilNextMinute,
  LOCK_PREVIEW_LAYOUT,
} from '../../../utils/lockPreview';

const TEXT_SHADOW = {
  textShadowColor: 'rgba(0, 0, 0, 0.45)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 6,
};

// Clearly generic placeholders — no fake personal content. They exist
// only so the user can judge subject placement behind real UI.
const GENERIC_NOTIFICATIONS = [
  { icon: MessageCircle, app: 'Messages', text: 'Notification preview' },
  { icon: Calendar, app: 'Calendar', text: 'Upcoming event preview' },
];

const HOME_APPS = [
  { icon: Phone, label: 'Phone', color: '#2E7D32' },
  { icon: MessageCircle, label: 'Messages', color: '#1565C0' },
  { icon: Globe, label: 'Browser', color: '#6A1B9A' },
  { icon: Camera, label: 'Camera', color: '#37474F' },
  { icon: ImageIcon, label: 'Photos', color: '#AD1457' },
  { icon: Clock, label: 'Clock', color: '#283593' },
  { icon: Music, label: 'Music', color: '#C62828' },
  { icon: Map, label: 'Maps', color: '#00695C' },
  { icon: Calendar, label: 'Calendar', color: '#EF6C00' },
  { icon: Bell, label: 'Alerts', color: '#4527A0' },
  { icon: Settings, label: 'Settings', color: '#455A64' },
  { icon: Search, label: 'Search', color: '#00838F' },
];

function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer;
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(new Date());
        schedule();
      }, msUntilNextMinute(new Date()) + 50);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

function StatusRow({ now }) {
  return (
    <View style={styles.statusRow}>
      <AppText variant="caption" weight="semibold" color="#FFFFFF" style={TEXT_SHADOW}>
        {formatPreviewClock(now)}
      </AppText>
      <View style={styles.statusIcons}>
        <Signal size={15} color="#FFFFFF" />
        <Wifi size={15} color="#FFFFFF" />
        <BatteryFull size={19} color="#FFFFFF" />
      </View>
    </View>
  );
}

function LockOverlay({ now, insets }) {
  return (
    <View style={styles.fill}>
      <View style={[styles.statusWrap, { paddingTop: insets.top + 6 }]}>
        <StatusRow now={now} />
      </View>

      <View style={styles.lockClock}>
        <Lock size={20} color="#FFFFFF" />
        <AppText
          variant="bodyMedium"
          color="#FFFFFF"
          style={[styles.lockDate, TEXT_SHADOW]}
        >
          {formatPreviewDate(now)}
        </AppText>
        <AppText
          variant="display"
          color="#FFFFFF"
          style={[styles.lockClockText, TEXT_SHADOW]}
        >
          {formatPreviewClock(now)}
        </AppText>
      </View>

      <View style={styles.notifications}>
        {GENERIC_NOTIFICATIONS.map(({ icon: Icon, app, text }) => (
          <View key={app} style={styles.notificationPill}>
            <View style={styles.notificationIcon}>
              <Icon size={17} color="#FFFFFF" />
            </View>
            <View style={styles.flex}>
              <AppText variant="caption" weight="semibold" color="#FFFFFF">
                {app}
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.82)">
                {text}
              </AppText>
            </View>
          </View>
        ))}
      </View>

      <View
        style={[
          styles.lockBottom,
          { paddingBottom: insets.bottom + 14 },
        ]}
      >
        <View style={styles.shortcut}>
          <Flashlight size={22} color="#FFFFFF" />
        </View>
        <View style={styles.center}>
          <ChevronUp size={18} color="rgba(255,255,255,0.9)" />
          <AppText variant="caption" color="#FFFFFF" style={TEXT_SHADOW}>
            Swipe up to open
          </AppText>
          <View style={styles.homeIndicator} />
        </View>
        <View style={styles.shortcut}>
          <Camera size={22} color="#FFFFFF" />
        </View>
      </View>
    </View>
  );
}

function HomeOverlay({ now, insets }) {
  const dock = HOME_APPS.slice(0, 4);
  return (
    <View style={styles.fill}>
      <View style={[styles.statusWrap, { paddingTop: insets.top + 6 }]}>
        <StatusRow now={now} />
      </View>

      <View style={styles.homeClock}>
        <AppText
          variant="display"
          color="#FFFFFF"
          style={[styles.homeClockText, TEXT_SHADOW]}
        >
          {formatPreviewClock(now)}
        </AppText>
        <AppText variant="bodyMedium" color="#FFFFFF" style={TEXT_SHADOW}>
          {formatPreviewDate(now)}
        </AppText>
      </View>

      <View style={styles.iconGrid}>
        {HOME_APPS.map(({ icon: Icon, label, color }) => (
          <View key={label} style={styles.appCell}>
            <View style={[styles.appIcon, { backgroundColor: color }]}>
              <Icon size={26} color="#FFFFFF" />
            </View>
            <AppText variant="label" color="#FFFFFF" style={[styles.appLabel, TEXT_SHADOW]}>
              {label}
            </AppText>
          </View>
        ))}
      </View>

      <View style={styles.flex} />
      <View
        style={[
          styles.dockWrap,
          { paddingBottom: insets.bottom + 14 },
        ]}
      >
        <View style={styles.searchPill}>
          <Search size={16} color="rgba(255,255,255,0.9)" />
          <AppText variant="caption" color="rgba(255,255,255,0.9)" style={styles.searchLabel}>
            Search
          </AppText>
        </View>
        <View style={styles.dock}>
          {dock.map(({ icon: Icon, label, color }) => (
            <View key={label} style={[styles.appIcon, { backgroundColor: color }]}>
              <Icon size={26} color="#FFFFFF" />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * Phase D preview overlay. Rendered above the wallpaper canvas and
 * edits, below the HUD. pointerEvents="none" throughout so pinch/pan
 * crop gestures keep working underneath; it never touches apply,
 * download, or crop state.
 */
export function LockScreenPreview({ mode, insets }) {
  const now = useMinuteClock();
  if (mode !== 'lock' && mode !== 'home') {
    return null;
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {mode === 'lock' ? (
        <LockOverlay now={now} insets={insets} />
      ) : (
        <HomeOverlay now={now} insets={insets} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  center: { alignItems: 'center' },
  statusWrap: { paddingHorizontal: 20 },
  lockClock: {
    alignItems: 'center',
    marginTop: LOCK_PREVIEW_LAYOUT.clockTopOffset,
    paddingHorizontal: 24,
  },
  lockDate: { marginTop: 18, fontSize: LOCK_PREVIEW_LAYOUT.dateFontSize },
  lockClockText: {
    fontSize: LOCK_PREVIEW_LAYOUT.clockFontSize,
    lineHeight: LOCK_PREVIEW_LAYOUT.clockFontSize + 8,
    fontWeight: '300',
  },
  homeClockText: { fontSize: 54, lineHeight: 60, fontWeight: '300' },
  searchLabel: { marginLeft: 8 },
  statusRow: {
    height: LOCK_PREVIEW_LAYOUT.statusBarHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusIcons: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  notifications: {
    alignItems: 'center',
    marginTop: 28,
    paddingHorizontal: 18,
    gap: 10,
  },
  notificationPill: {
    width: '100%',
    maxWidth: LOCK_PREVIEW_LAYOUT.notificationMaxWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 24,
    backgroundColor: 'rgba(20, 22, 28, 0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  notificationIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  lockBottom: {
    paddingHorizontal: 28,
    marginTop: 'auto',
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  shortcut: {
    width: LOCK_PREVIEW_LAYOUT.shortcutSize,
    height: LOCK_PREVIEW_LAYOUT.shortcutSize,
    borderRadius: LOCK_PREVIEW_LAYOUT.shortcutSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(20, 22, 28, 0.5)',
  },
  homeIndicator: {
    marginTop: 10,
    width: 120,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
  homeClock: { alignItems: 'center', marginTop: 36, paddingHorizontal: 24 },
  iconGrid: {
    marginTop: 34,
    paddingHorizontal: 22,
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  appCell: {
    width: `${100 / LOCK_PREVIEW_LAYOUT.homeColumns}%`,
    alignItems: 'center',
    marginBottom: 22,
  },
  appIcon: {
    width: LOCK_PREVIEW_LAYOUT.homeIconSize,
    height: LOCK_PREVIEW_LAYOUT.homeIconSize,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appLabel: { marginTop: 5, fontSize: 11 },
  dockWrap: { gap: 14, paddingHorizontal: 18 },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: 'rgba(20, 22, 28, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  dock: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 12,
    borderRadius: 28,
    backgroundColor: 'rgba(20, 22, 28, 0.4)',
  },
});
