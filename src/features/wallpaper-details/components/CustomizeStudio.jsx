import React, { useEffect, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Aperture,
  Blend,
  Check,
  ChevronDown,
  Circle,
  CircleDashed,
  CircleDot,
  CloudSun,
  Columns2,
  Contrast,
  Crop,
  Droplet,
  Droplets,
  Eclipse,
  Expand,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Moon,
  MoonStar,
  Palette,
  Pipette,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  SunDim,
  Thermometer,
  Undo2,
  Wind,
  X,
} from 'lucide-react-native';
import {
  applyFilterPreset,
  DEFAULT_EDITS,
  describeEdits,
  EDIT_LIMITS,
  FILTER_PRESETS,
} from '../../../utils/customization';

// True-black editor palette (screenshot layout, dark version).
const BG = '#000000';
const CARD = '#1B1B1B';
const CARD_SELECTED = '#262626';
const BORDER = 'rgba(255,255,255,0.14)';
const TEXT = '#F5F6F8';
const MUTED = '#9BA1AD';
const DISABLED = '#4A4F59';

// Every adjustment tool as a horizontal card, in screenshot order
// first (Exposure, Brightness, Contrast, Highlights, Shadows).
// display: how the ruler value reads; centre tools read 0 at rest.
const TOOLS = [
  { key: 'exposure', label: 'Exposure', Icon: Aperture, display: 'signed' },
  { key: 'brightness', label: 'Brightness', Icon: Sun, display: 'signed' },
  { key: 'contrast', label: 'Contrast', Icon: Contrast, display: 'offset' },
  { key: 'highlights', label: 'Highlights', Icon: SunDim, display: 'signed' },
  { key: 'shadows', label: 'Shadows', Icon: Eclipse, display: 'signed' },
  { key: 'whites', label: 'Whites', Icon: Circle, display: 'signed' },
  { key: 'blacks', label: 'Blacks', Icon: CircleDot, display: 'signed' },
  { key: 'saturation', label: 'Saturation', Icon: Droplet, display: 'offset' },
  { key: 'vibrance', label: 'Vibrance', Icon: Sparkles, display: 'signed' },
  { key: 'temperature', label: 'Temp', Icon: Thermometer, display: 'signed' },
  { key: 'tint', label: 'Tint', Icon: Pipette, display: 'signed' },
  { key: 'hue', label: 'Hue', Icon: Palette, display: 'degrees' },
  { key: 'sharpness', label: 'Sharpness', Icon: Focus, display: 'percent' },
  { key: 'fade', label: 'Fade', Icon: CloudSun, display: 'percent' },
  { key: 'dehaze', label: 'Dehaze', Icon: Wind, display: 'percent' },
  {
    key: 'vignette',
    label: 'Vignette',
    Icon: CircleDashed,
    display: 'percent',
  },
  { key: 'dim', label: 'Dim', Icon: MoonStar, display: 'percent' },
  { key: 'blur', label: 'Blur', Icon: Droplets, display: 'raw' },
];

const TABS = [
  { id: 'crop', label: 'Crop', Icon: Crop },
  { id: 'adjust', label: 'Adjust', Icon: SlidersHorizontal },
  { id: 'filters', label: 'Filters', Icon: Layers },
];

function rulerValue(tool, value) {
  if (!tool) return '0';
  switch (tool.display) {
    case 'signed':
      return `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
    case 'offset': {
      const off = Math.round((value - 1) * 100);
      return `${off > 0 ? '+' : ''}${off}`;
    }
    case 'degrees':
      return `${Math.round(value)}°`;
    case 'percent':
      return `${Math.round(value * 100)}`;
    case 'raw':
      return `${Math.round(value)}`;
    default:
      return '0';
  }
}

/**
 * Ruler slider: tick marks with a centre indicator, value read
 * above the centre like the reference editor. Drag or tap along
 * the ruler; screen readers get adjustable actions.
 */
function RulerSlider({ label, value, min, max, step, display, onChange }) {
  const widthRef = useRef(0);
  const pageXRef = useRef(null);
  const rulerRef = useRef(null);
  const [width, setWidth] = useState(0);
  // PanResponder is created once, so it must read the latest
  // tool/range/callback through a ref. Closing over the first
  // render's props meant dragging after switching tools kept
  // editing the first tool (Contrast) with its range.
  const latest = useRef({ value, min, max, step, onChange });
  latest.current = { value, min, max, step, onChange };

  const clampValue = raw => {
    const { min: lo, max: hi, step: st } = latest.current;
    const stepped = st > 0 ? Math.round(raw / st) * st : raw;
    return Math.max(lo, Math.min(hi, Number(stepped.toFixed(4))));
  };
  const valueFromEvent = e => {
    const { value: current, min: lo, max: hi } = latest.current;
    if (!widthRef.current) return current;
    // locationX is relative to the touch target; tick children
    // used to steal it, giving near-zero x. Ticks are now
    // pointerEvents="none", and pageX minus the ruler's own
    // page position is used when available as a second guard.
    const { locationX, pageX } = e.nativeEvent;
    const x =
      pageXRef.current != null && typeof pageX === 'number'
        ? pageX - pageXRef.current
        : locationX;
    const ratio = Math.max(0, Math.min(1, x / widthRef.current));
    return clampValue(lo + ratio * (hi - lo));
  };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => latest.current.onChange(valueFromEvent(e)),
      onPanResponderMove: e => latest.current.onChange(valueFromEvent(e)),
    }),
  ).current;

  const ratio = max > min ? (value - min) / (max - min) : 0;
  const ticks = 41;
  return (
    <View style={styles.rulerWrap}>
      <Text style={styles.rulerValue}>{display}</Text>
      <View
        ref={rulerRef}
        {...pan.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value, text: display }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => {
          const delta = (max - min) / 20;
          if (e.nativeEvent.actionName === 'increment') {
            onChange(clampValue(value + delta));
          } else if (e.nativeEvent.actionName === 'decrement') {
            onChange(clampValue(value - delta));
          }
        }}
        onLayout={e => {
          widthRef.current = e.nativeEvent.layout.width;
          setWidth(e.nativeEvent.layout.width);
          rulerRef.current?.measure?.((x, y, w, h, pageX) => {
            if (typeof pageX === 'number') pageXRef.current = pageX;
          });
        }}
        style={styles.ruler}
      >
        {Array.from({ length: ticks }).map((_, i) => (
          <View
            key={i}
            pointerEvents="none"
            style={[
              styles.tick,
              i % 5 === 0 ? styles.tickMajor : styles.tickMinor,
              i === (ticks - 1) / 2 && styles.tickCentre,
            ]}
          />
        ))}
        <View
          pointerEvents="none"
          style={[
            styles.rulerIndicator,
            { left: width ? Math.max(0, width * ratio - 1.5) : 0 },
          ]}
        />
      </View>
    </View>
  );
}

/**
 * Full-screen editor matching Shoaib's reference: X / Resolution /
 * check on top, photo centred (the viewer shows through the
 * middle), undo/redo + before-after under the photo, one ruler
 * slider, horizontal tool cards, Crop/Adjust/Filters tabs.
 * True-black, compact. Before/after: press-and-hold the compare
 * icon, or tap the eye to lock the original view.
 */
export function CustomizeStudio({
  studioVisible,
  setStudioVisible,
  theme,
  edits,
  updateEdit,
  setEdits,
  compareOriginal = false,
  onCompareChange,
  cropZoom = 1,
  onCropZoom,
  dimensions,
}) {
  const [tab, setTab] = useState('adjust');
  const [toolKey, setToolKey] = useState('contrast');
  const [compareLocked, setCompareLocked] = useState(false);
  const [resolutionOpen, setResolutionOpen] = useState(false);
  const [history, setHistory] = useState([]);
  const [future, setFuture] = useState([]);
  const applyingHistory = useRef(false);
  const lastSnapshot = useRef(null);

  // Debounced edit history for undo/redo.
  useEffect(() => {
    if (!studioVisible || applyingHistory.current) {
      applyingHistory.current = false;
      return undefined;
    }
    const snapshot = JSON.stringify({ edits, cropZoom });
    if (snapshot === lastSnapshot.current) return undefined;
    const timer = setTimeout(() => {
      if (lastSnapshot.current) {
        setHistory(h => [...h.slice(-29), lastSnapshot.current]);
        setFuture([]);
      }
      lastSnapshot.current = snapshot;
    }, 700);
    return () => clearTimeout(timer);
  }, [edits, cropZoom, studioVisible]);

  if (!studioVisible) {
    return null;
  }

  const tool = TOOLS.find(t => t.key === toolKey) || TOOLS[2];
  const accent = theme?.colors?.primary || '#10B981';
  const sourceRes =
    dimensions?.width && dimensions?.height
      ? `${dimensions.width} × ${dimensions.height}`
      : null;

  const restore = snapshot => {
    const parsed = JSON.parse(snapshot);
    applyingHistory.current = true;
    lastSnapshot.current = snapshot;
    setEdits(parsed.edits);
    onCropZoom?.(parsed.cropZoom);
  };
  const undo = () => {
    if (!history.length) return;
    const prev = history[history.length - 1];
    setFuture(f => [JSON.stringify({ edits, cropZoom }), ...f]);
    setHistory(history.slice(0, -1));
    restore(prev);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setHistory(h => [...h, JSON.stringify({ edits, cropZoom })]);
    setFuture(future.slice(1));
    restore(next);
  };

  const holdCompare = holding => {
    if (!compareLocked) onCompareChange?.(holding);
  };
  const toggleCompare = () => {
    const next = !compareLocked;
    setCompareLocked(next);
    onCompareChange?.(next);
  };
  const close = () => {
    setCompareLocked(false);
    setResolutionOpen(false);
    onCompareChange?.(false);
    setStudioVisible(false);
  };
  const resetAll = () => {
    setEdits(DEFAULT_EDITS);
    onCropZoom?.(1);
  };

  const stepFor = key => (key === 'hue' ? 1 : key === 'blur' ? 0.5 : 0.01);

  return (
    <View style={styles.root}>
      {/* Top bar: X, Resolution, check */}
      <View style={styles.topBar}>
        <Pressable
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Close editor"
          style={styles.topCircle}
        >
          <X size={20} color={TEXT} />
        </Pressable>
        <View style={styles.topRight}>
          <Pressable
            onPress={() => setResolutionOpen(o => !o)}
            accessibilityRole="button"
            accessibilityLabel="Resolution"
            accessibilityState={{ expanded: resolutionOpen }}
            style={styles.resolutionPill}
          >
            <Text style={styles.resolutionText}>Resolution</Text>
            <ChevronDown size={16} color={TEXT} />
          </Pressable>
          <Pressable
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Done editing"
            style={[styles.checkPill, { backgroundColor: accent }]}
          >
            <Check size={20} color="#000000" />
          </Pressable>
        </View>
      </View>

      {resolutionOpen && (
        <View style={styles.resolutionMenu}>
          <View style={styles.resolutionRow}>
            <Text style={styles.resolutionLabel}>Source</Text>
            <Text style={styles.resolutionValue}>
              {sourceRes || 'Original size'}
            </Text>
            <Check size={16} color={accent} />
          </View>
          <View style={styles.resolutionRow}>
            <Text style={styles.resolutionLabel}>Apply render</Text>
            <Text style={styles.resolutionValue}>Screen size</Text>
          </View>
        </View>
      )}

      {/* Photo centre: viewer shows through, black side bars inset it */}
      <View style={styles.photoRow} pointerEvents="none">
        <View style={styles.sideBar} />
        <View style={styles.photoSpacer} />
        <View style={styles.sideBar} />
      </View>

      {/* Bottom panel: fixed-height controls anchored under the
          photo. Wrapping them keeps the card ScrollView from
          expanding into the empty black gap seen in v1.2.1. */}
      <View style={styles.bottomPanel}>
        {/* Under-photo row: undo/redo left, before/after right */}
        <View style={styles.underPhoto}>
          <View style={styles.underLeft}>
            <Pressable
              onPress={undo}
              disabled={!history.length}
              accessibilityRole="button"
              accessibilityLabel="Undo edit"
              accessibilityState={{ disabled: !history.length }}
              style={styles.underBtn}
            >
              <Undo2 size={22} color={history.length ? TEXT : DISABLED} />
            </Pressable>
            <Pressable
              onPress={redo}
              disabled={!future.length}
              accessibilityRole="button"
              accessibilityLabel="Redo edit"
              accessibilityState={{ disabled: !future.length }}
              style={styles.underBtn}
            >
              <Redo2 size={22} color={future.length ? TEXT : DISABLED} />
            </Pressable>
            <Pressable
              onPress={resetAll}
              accessibilityRole="button"
              accessibilityLabel="Reset all edits"
              style={styles.underBtn}
            >
              <RotateCcw size={20} color={MUTED} />
            </Pressable>
          </View>
          <Text style={styles.editSummary} numberOfLines={1}>
            {compareOriginal ? 'Before — original' : describeEdits(edits)}
          </Text>
          <View style={styles.underRight}>
            <Pressable
              onPress={toggleCompare}
              accessibilityRole="button"
              accessibilityLabel={
                compareLocked ? 'Show edited version' : 'Show original version'
              }
              style={styles.underBtn}
            >
              {compareLocked ? (
                <EyeOff size={22} color={TEXT} />
              ) : (
                <Eye size={22} color={MUTED} />
              )}
            </Pressable>
            <Pressable
              onPressIn={() => holdCompare(true)}
              onPressOut={() => holdCompare(false)}
              accessibilityRole="button"
              accessibilityLabel="Press and hold to compare with original"
              style={styles.underBtn}
            >
              <Columns2 size={22} color={compareOriginal ? accent : TEXT} />
            </Pressable>
          </View>
        </View>

        {/* Ruler / mode content */}
        {tab === 'adjust' && (
          <RulerSlider
            label={tool.label}
            value={edits[tool.key]}
            min={EDIT_LIMITS[tool.key].min}
            max={EDIT_LIMITS[tool.key].max}
            step={stepFor(tool.key)}
            display={rulerValue(tool, edits[tool.key])}
            onChange={v => updateEdit(tool.key, v)}
          />
        )}
        {tab === 'crop' && (
          <RulerSlider
            label="Crop zoom"
            value={cropZoom}
            min={EDIT_LIMITS.cropZoom.min}
            max={EDIT_LIMITS.cropZoom.max}
            step={0.01}
            display={`${cropZoom.toFixed(2)}×`}
            onChange={v => onCropZoom?.(v)}
          />
        )}
        {tab === 'filters' && (
          <View style={styles.filterHint}>
            <Blend size={18} color={MUTED} />
            <Text style={styles.filterHintText}>
              {edits.filter === 'none'
                ? 'Pick a filter below'
                : `${FILTER_PRESETS[edits.filter]?.label || ''} filter applied`}
            </Text>
          </View>
        )}

        {/* Horizontal tool / filter / crop cards */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.cardScroll}
          contentContainerStyle={styles.cardRow}
        >
          {tab === 'adjust' &&
            TOOLS.map(({ key, label, Icon }) => {
              const selected = key === toolKey;
              const changed =
                Math.abs(edits[key] - EDIT_LIMITS[key].default) > 0.001;
              return (
                <Pressable
                  key={key}
                  onPress={() => setToolKey(key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${label} tool`}
                  accessibilityState={{ selected }}
                  style={[styles.toolCard, selected && styles.toolCardSelected]}
                >
                  <Icon size={20} color={TEXT} />
                  <Text style={styles.toolLabel}>{label}</Text>
                  {changed && (
                    <View
                      style={[styles.changedDot, { backgroundColor: accent }]}
                    />
                  )}
                </Pressable>
              );
            })}
          {tab === 'filters' &&
            Object.entries(FILTER_PRESETS).map(([name, preset]) => {
              const selected = edits.filter === name;
              return (
                <Pressable
                  key={name}
                  onPress={() => setEdits(applyFilterPreset(edits, name))}
                  accessibilityRole="button"
                  accessibilityLabel={`${preset.label} filter`}
                  accessibilityState={{ selected }}
                  style={[styles.toolCard, selected && styles.toolCardSelected]}
                >
                  <Layers size={20} color={TEXT} />
                  <Text style={styles.toolLabel}>{preset.label}</Text>
                </Pressable>
              );
            })}
          {tab === 'crop' && (
            <>
              <View style={[styles.toolCard, styles.toolCardSelected]}>
                <Expand size={20} color={TEXT} />
                <Text style={styles.toolLabel}>Zoom</Text>
              </View>
              <Pressable
                onPress={() => onCropZoom?.(1)}
                accessibilityRole="button"
                accessibilityLabel="Reset crop"
                style={styles.toolCard}
              >
                <RotateCcw size={20} color={TEXT} />
                <Text style={styles.toolLabel}>Reset</Text>
              </Pressable>
              <View style={styles.cropHintCard}>
                <Text style={styles.cropHintText}>
                  Pinch / pan the photo to frame it
                </Text>
              </View>
            </>
          )}
        </ScrollView>

        {/* Bottom tabs */}
        <View style={styles.tabBar}>
          {TABS.map(({ id, label, Icon }) => {
            const selected = tab === id;
            return (
              <Pressable
                key={id}
                onPress={() => setTab(id)}
                accessibilityRole="button"
                accessibilityLabel={`${label} tab`}
                accessibilityState={{ selected }}
                style={styles.tab}
              >
                <Icon size={20} color={selected ? TEXT : MUTED} />
                <Text style={[styles.tabLabel, selected && styles.tabLabelOn]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={resetAll}
            accessibilityRole="button"
            accessibilityLabel="Reset edits tab"
            style={styles.tab}
          >
            <Moon size={20} color={MUTED} />
            <Text style={styles.tabLabel}>Reset</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'column',
  },
  bottomPanel: {
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: BG,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: BG,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    flexGrow: 0,
    flexShrink: 0,
  },
  topCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: CARD,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  resolutionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: CARD,
  },
  resolutionText: { color: TEXT, fontSize: 16, fontWeight: '600' },
  checkPill: {
    width: 56,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resolutionMenu: {
    position: 'absolute',
    top: 72,
    right: 16,
    zIndex: 5,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 16,
    paddingVertical: 8,
    paddingHorizontal: 14,
    minWidth: 230,
  },
  resolutionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  resolutionLabel: { color: MUTED, fontSize: 14, flex: 1 },
  resolutionValue: { color: TEXT, fontSize: 14, fontWeight: '600' },
  photoRow: { flex: 1, flexShrink: 1, minHeight: 240, flexDirection: 'row' },
  sideBar: { width: 12, backgroundColor: BG },
  photoSpacer: { flex: 1 },
  underPhoto: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: BG,
    paddingHorizontal: 12,
    paddingTop: 6,
  },
  underLeft: { flexDirection: 'row', alignItems: 'center' },
  underRight: { flexDirection: 'row', alignItems: 'center' },
  underBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editSummary: {
    flex: 1,
    textAlign: 'center',
    color: MUTED,
    fontSize: 13,
  },
  rulerWrap: {
    backgroundColor: BG,
    paddingHorizontal: 28,
    paddingTop: 2,
    flexGrow: 0,
    flexShrink: 0,
  },
  rulerValue: {
    color: TEXT,
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
  },
  ruler: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tick: { width: 1.5, backgroundColor: '#5A606B', borderRadius: 1 },
  tickMinor: { height: 10 },
  tickMajor: { height: 18 },
  tickCentre: { height: 24, width: 2, backgroundColor: TEXT },
  rulerIndicator: {
    position: 'absolute',
    width: 3,
    height: 30,
    borderRadius: 2,
    backgroundColor: TEXT,
  },
  filterHint: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: BG,
    minHeight: 72,
  },
  filterHintText: { color: MUTED, fontSize: 15 },
  cardScroll: {
    flexGrow: 0,
    flexShrink: 0,
    height: 84,
    backgroundColor: BG,
  },
  cardRow: {
    backgroundColor: BG,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    height: 84,
    alignItems: 'center',
  },
  toolCard: {
    width: 68,
    height: 68,
    borderRadius: 14,
    backgroundColor: CARD,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  toolCardSelected: {
    backgroundColor: CARD_SELECTED,
    borderColor: TEXT,
  },
  toolLabel: { color: TEXT, fontSize: 12, fontWeight: '500' },
  changedDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  cropHintCard: {
    width: 130,
    height: 68,
    borderRadius: 14,
    backgroundColor: CARD,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  cropHintText: { color: MUTED, fontSize: 13, textAlign: 'center' },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: BG,
    paddingTop: 6,
    paddingBottom: 14,
    paddingHorizontal: 8,
    flexGrow: 0,
    flexShrink: 0,
  },
  tab: { flex: 1, alignItems: 'center', gap: 4, minHeight: 48 },
  tabLabel: { color: MUTED, fontSize: 13 },
  tabLabelOn: { color: TEXT, fontWeight: '600' },
});
