import React, { useEffect, useRef } from 'react';
import { View, Animated, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

const SKELETON_ITEMS = [0, 1, 2, 3, 4, 5];

export function WallpaperGridSkeleton({ count = 6 }) {
  const { theme } = useTheme();
  const pulseAnim = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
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
  }, [pulseAnim]);

  const items = SKELETON_ITEMS.slice(0, count);

  return (
    <View style={styles.grid}>
      {items.map(key => (
        <Animated.View
          key={key}
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surfaceElevated,
              borderColor: theme.colors.glassBorder,
              borderRadius: theme.radius.lg,
              opacity: pulseAnim,
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  card: {
    width: '48.2%',
    aspectRatio: 0.62,
    borderWidth: 1,
  },
});
