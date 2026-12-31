import React, { useRef, useState } from 'react';
import { View, PanResponder, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';
import { AppText } from './AppText';

// Minimal dependency-free slider (no @react-native-community/slider in the
// project). Drag or tap the track; screen readers get adjustable actions.
export function SliderControl({
  label,
  value,
  min,
  max,
  step = 0.01,
  formatValue,
  onChange,
  compact = false,
}) {
  const { theme } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const widthRef = useRef(0);

  const clampValue = raw => {
    const stepped = step > 0 ? Math.round(raw / step) * step : raw;
    return Math.max(min, Math.min(max, Number(stepped.toFixed(4))));
  };

  const valueFromLocation = locationX => {
    if (!widthRef.current) {
      return value;
    }
    const ratio = Math.max(0, Math.min(1, locationX / widthRef.current));
    return clampValue(min + ratio * (max - min));
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: evt =>
        onChange(valueFromLocation(evt.nativeEvent.locationX)),
      onPanResponderMove: evt =>
        onChange(valueFromLocation(evt.nativeEvent.locationX)),
    }),
  ).current;

  const ratio = max > min ? (value - min) / (max - min) : 0;
  const display = formatValue ? formatValue(value) : String(value);

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <View style={styles.labelRow}>
        <AppText variant="caption" weight="semibold">
          {label}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          {display}
        </AppText>
      </View>
      <View
        {...panResponder.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value, text: display }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => {
          const delta = (max - min) / 20;
          if (event.nativeEvent.actionName === 'increment') {
            onChange(clampValue(value + delta));
          } else if (event.nativeEvent.actionName === 'decrement') {
            onChange(clampValue(value - delta));
          }
        }}
        onLayout={event => {
          widthRef.current = event.nativeEvent.layout.width;
          setTrackWidth(event.nativeEvent.layout.width);
        }}
        style={[styles.touchArea, compact && styles.touchAreaCompact]}
      >
        >
        <View
          style={[
            styles.track,
            {
              backgroundColor: theme.colors.glassBorder,
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <View
            style={[
              styles.fill,
              {
                width: trackWidth ? trackWidth * ratio : 0,
                backgroundColor: theme.colors.primary,
                borderRadius: theme.radius.full,
              },
            ]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              left: trackWidth ? Math.max(0, trackWidth * ratio - 11) : 0,
              backgroundColor: theme.colors.primary,
              borderColor: theme.colors.background,
            },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 14 },
  wrapCompact: { marginTop: 6 },
  touchAreaCompact: { height: 36 },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  touchArea: {
    height: 48,
    justifyContent: 'center',
  },
  track: { height: 6, overflow: 'hidden' },
  fill: { height: 6 },
  thumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
  },
});
