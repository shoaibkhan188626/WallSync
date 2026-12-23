import React, { useEffect, useRef, useState } from 'react';
import { View, Animated, AccessibilityInfo, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

const SKELETON_ITEMS = [0, 1, 2, 3, 4, 5];
// Staggered aspect ratios mirroring the masonry grid so the
// loading state does not jump when real cards arrive.
const SKELETON_ASPECTS = [0.62, 0.78, 0.7, 0.55, 0.84, 0.66];

export function WallpaperGridSkeleton({ count = 6 }) {
  const { theme } = useTheme();
  const pulseAnim = useRef(new Animated.Value(0.35)).current;
  const [reducedMotion, setReducedMotion] = useState(false);

  // Inline reduced-motion check (no shared-hook dependency):
  // read the current setting and follow live changes.
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        if (mounted) setReducedMotion(Boolean(enabled));
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      enabled => setReducedMotion(Boolean(enabled)),
    );
    return () => {
      mounted = false;
      subscription?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      // Static placeholder, no pulsing.
      pulseAnim.setValue(0.55);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.75,
          duration: 850,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.35,
          duration: 850,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim, reducedMotion]);

  const items = SKELETON_ITEMS.slice(0, count);
  const columns = [
    items.filter(key => key % 2 === 0),
    items.filter(key => key % 2 === 1),
  ];

  return (
    <View
      style={styles.grid}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      {columns.map((column, columnIndex) => (
        <View
          key={`skeleton-column-${columnIndex}`}
          style={[styles.column, columnIndex > 0 && styles.columnGap]}
        >
          {column.map(key => (
            <Animated.View
              key={key}
              style={[
                styles.card,
                {
                  aspectRatio:
                    SKELETON_ASPECTS[key % SKELETON_ASPECTS.length],
                  backgroundColor: theme.colors.surfaceElevated,
                  borderColor: theme.colors.glassBorder,
                  borderRadius: theme.radius.lg,
                  opacity: pulseAnim,
                },
              ]}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  column: {
    flex: 1,
  },
  columnGap: {
    marginLeft: 12,
  },
  card: {
    width: '100%',
    marginBottom: 12,
    borderWidth: 1,
  },
});
