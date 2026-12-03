import React from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

export function GlassCard({
  children,
  variant = 'glass',
  padding = 'md',
  radius = 'lg',
  elevated = false,
  onPress,
  style,
  contentStyle,
  ...rest
}) {
  const { theme } = useTheme();

  const backgroundMap = {
    glass: theme.colors.glass,
    surface: theme.colors.surface,
    elevated: theme.colors.surfaceElevated,
  };

  const resolvePadding =
    typeof padding === 'number' ? padding : theme.spacing.md;

  const resolvedRadius =
    typeof radius === 'number'
      ? radius
      : theme.radius[radius] ?? theme.radius.lg;

  const containerStyle = [
    StyleSheet.card,
    {
      backgroundColor: backgroundMap[variant] || theme.colors.glass,
      borderColor: theme.colors.glassBorder,
      borderRadius: resolvePadding,
    },
    elevated && theme.shadows.md,
    style,
  ];

  const innerStyle = [{ padding: resolvePadding }, contentStyle];

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [containerStyle, pressed && styles.pressed]}
        {...rest}
      >
        <View style={innerStyle}>{children} </View>
      </Pressable>
    );
  }

  return (
    <View style={containerStyle}>
      <View style={innerStyle}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.84,
    transform: [{ scale: 0.99 }],
  },
});
