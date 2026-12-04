import React from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Compass, Search, Heart, Settings } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { AppText } from '../ui/AppText';

const TAB_ICONS = {
  Discover: Compass,
  Search: Search,
  Favorites: Heart,
  Settings: Settings,
};

export function BottomNavigation({ state, descriptors, navigation }) {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const barBackground = isDark
    ? 'rgba(17, 21, 29, 0.94)'
    : 'rgba(255, 255, 255, 0.94)';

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
            borderRadius: theme.radius.xl,
          },
          theme.shadows.lg,
        ]}
      >
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const label = options.tabBarLabel ?? options.title ?? route.name;
          const isFocused = state.index === index;
          const IconComponent = TAB_ICONS[route.name] || Compass;

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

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

          const tintColor = isFocused
            ? theme.colors.primary
            : theme.colors.textSecondary;

          return (
            <Pressable
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={options.tabBarAccessibilityLabel || label}
              onPress={onPress}
              onLongPress={onLongPress}
              style={styles.tabItem}
            >
              <View
                style={[
                  styles.pill,
                  {
                    backgroundColor: isFocused
                      ? theme.colors.glass
                      : 'transparent',
                    borderRadius: theme.radius.lg,
                  },
                ]}
              >
                <IconComponent
                  size={20}
                  color={tintColor}
                  strokeWidth={isFocused ? 2.2 : 1.8}
                />
                <AppText
                  variant="label"
                  weight={isFocused ? 'semibold' : 'medium'}
                  color={tintColor}
                  style={styles.label}
                  numberOfLines={1}
                >
                  {label}
                </AppText>
              </View>
            </Pressable>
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
    justifyContent: 'space-around',
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
  },
  pill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    width: '100%',
  },
  label: {
    marginTop: 4,
    fontSize: 11,
  },
});
