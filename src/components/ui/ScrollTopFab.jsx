import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowUp } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { AppText } from './AppText';

// Shared back-to-top button for the wallpaper grids (Discover and
// Search). One threshold, one animation, one placement above the tab
// bar — the two screens must not drift apart.
export const SCROLL_TOP_THRESHOLD = 450;

export function shouldShowScrollTop(offsetY) {
  return Number(offsetY) > SCROLL_TOP_THRESHOLD;
}

export function ScrollTopFab({ visible, onPress, bottomOffset }) {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const fabAnim = useRef(new Animated.Value(0)).current;
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (reducedMotion) {
      fabAnim.setValue(visible ? 1 : 0);
      return;
    }
    Animated.spring(fabAnim, {
      toValue: visible ? 1 : 0,
      friction: 7,
      tension: 150,
      useNativeDriver: true,
    }).start();
  }, [visible, fabAnim, reducedMotion]);

  const fabTranslateY = fabAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [24, 0],
  });
  const fabScale = fabAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.85, 1],
  });

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[
        styles.scrollTopWrapper,
        {
          // Default clears the tab bar (Discover/Search); stack
          // screens without one (photographer profile) pass a
          // smaller bottomOffset.
          bottom:
            bottomOffset ??
            Math.max(insets.bottom, theme.spacing.sm) + 74,
          right: theme.spacing.md,
          opacity: fabAnim,
          transform: [{ translateY: fabTranslateY }, { scale: fabScale }],
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel="Scroll to top"
        style={({ pressed }) => [
          styles.scrollTopButton,
          {
            backgroundColor: isDark
              ? 'rgba(18, 18, 22, 0.94)'
              : 'rgba(255, 255, 255, 0.95)',
            borderColor: theme.colors.glassBorder,
            borderRadius: theme.radius.full,
          },
          theme.shadows.md,
          pressed && styles.fabPressed,
        ]}
      >
        <ArrowUp size={18} color={theme.colors.primary} strokeWidth={2.3} />
        <AppText
          variant="label"
          weight="semibold"
          color="text"
          style={{ marginLeft: 5, fontSize: 12 }}
        >
          Top
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  scrollTopWrapper: {
    position: 'absolute',
    zIndex: 20,
  },
  scrollTopButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 48,
    borderWidth: 1,
  },
  fabPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.96 }],
  },
});
