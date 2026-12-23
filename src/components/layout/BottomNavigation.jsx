import React, { useEffect, useRef } from 'react';
import { View, Pressable, Animated, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Compass, Search, Heart, Settings } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { AppText } from '../ui/AppText';

const TAB_ICONS = {
  Discover: Compass,
  Search: Search,
  Favorites: Heart,
  Settings: Settings,
};

function AnimatedTabItem({
  route,
  label,
  isFocused,
  accessibilityLabel,
  onPress,
  onLongPress,
  theme,
  activePillBg,
  activePillBorder,
  reducedMotion = false,
}) {
  const IconComponent = TAB_ICONS[route.name] || Compass;
  const focusAnim = useRef(new Animated.Value(isFocused ? 1 : 0)).current;
  const pressAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reducedMotion) {
      focusAnim.setValue(isFocused ? 1 : 0);
      return;
    }
    Animated.spring(focusAnim, {
      toValue: isFocused ? 1 : 0,
      friction: 6,
      tension: 140,
      useNativeDriver: true,
    }).start();
  }, [isFocused, focusAnim, reducedMotion]);

  const handlePressIn = () => {
    if (reducedMotion) {
      // No press scale at all under reduced motion.
      pressAnim.setValue(1);
      return;
    }
    Animated.spring(pressAnim, {
      toValue: 0.9,
      friction: 7,
      tension: 200,
      useNativeDriver: true,
    }).start();
  };

  const handlePressOut = () => {
    if (reducedMotion) {
      pressAnim.setValue(1);
      return;
    }
    Animated.spring(pressAnim, {
      toValue: 1,
      friction: 5,
      tension: 160,
      useNativeDriver: true,
    }).start();
  };

  const iconScale = focusAnim.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: reducedMotion ? [1, 1, 1] : [1, 1.18, 1.08],
  });

  const iconTranslateY = focusAnim.interpolate({
    inputRange: [0, 1],
    outputRange: reducedMotion ? [0, 0] : [0, -1.5],
  });

  const pillScale = focusAnim.interpolate({
    inputRange: [0, 1],
    outputRange: reducedMotion ? [1, 1] : [0.92, 1],
  });

  const tintColor = isFocused
    ? theme.colors.primary
    : theme.colors.textSecondary;

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      accessibilityLabel={accessibilityLabel || label}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.tabItem}
    >
      <Animated.View
        style={[
          styles.pill,
          {
            borderRadius: theme.radius.full,
            transform: [{ scale: pressAnim }],
          },
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.activeCapsule,
            {
              backgroundColor: activePillBg,
              borderColor: activePillBorder,
              borderRadius: theme.radius.full,
              opacity: focusAnim,
              transform: [{ scale: pillScale }],
            },
          ]}
        />

        <Animated.View
          style={{
            transform: [{ scale: iconScale }, { translateY: iconTranslateY }],
          }}
        >
          <IconComponent
            size={19}
            color={tintColor}
            strokeWidth={isFocused ? 2.25 : 1.75}
          />
        </Animated.View>

        <AppText
          variant="label"
          weight={isFocused ? 'semibold' : 'medium'}
          color={tintColor}
          style={styles.label}
          numberOfLines={1}
        >
          {label}
        </AppText>
      </Animated.View>
    </Pressable>
  );
}

export function BottomNavigation({ state, descriptors, navigation }) {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();

  const barBackground = theme.colors.barBackground;
  const activePillBg = theme.colors.primarySoft;
  const activePillBorder = theme.colors.primarySoftBorder;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        {
          paddingBottom: Math.max(insets.bottom, theme.spacing.sm),
          paddingHorizontal: theme.spacing.md,
        },
      ]}
    >
      <View
        style={[
          styles.bar,
          {
            backgroundColor: barBackground,
            borderColor: theme.colors.glassBorder,
            borderRadius: theme.radius.full,
          },
          theme.shadows.lg,
        ]}
      >
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const label = options.tabBarLabel ?? options.title ?? route.name;
          const isFocused = state.index === index;

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            // Focused re-tap: the screen's tabPress listener
            // scrolls to top (unless it prevents default).
            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name, route.params);
            }
          };

          const onLongPress = () => {
            navigation.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <AnimatedTabItem
              key={route.key}
              route={route}
              label={label}
              isFocused={isFocused}
              accessibilityLabel={options.tabBarAccessibilityLabel}
              onPress={onPress}
              onLongPress={onLongPress}
              theme={theme}
              activePillBg={activePillBg}
              activePillBorder={activePillBorder}
              reducedMotion={reducedMotion}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    padding: 6,
    gap: 4,
    overflow: 'hidden',
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  pill: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: 7,
    paddingHorizontal: 8,
    width: '100%',
    overflow: 'hidden',
  },
  activeCapsule: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 1,
  },
  label: {
    marginTop: 3,
    fontSize: 12,
  },
});
