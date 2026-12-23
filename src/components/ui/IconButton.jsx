import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

const SIZE_MAP = {
  sm: 44,
  md: 48,
  lg: 48,
};

export function IconButton({
  icon,
  onPress,
  size = 'md',
  variant = 'glass',
  disabled = false,
  accessibilityLabel,
  style,
  ...rest
}) {
  const { theme } = useTheme();
  const dimension =
    typeof size === 'number' ? size : SIZE_MAP[size] || SIZE_MAP.md;
  // Pad the touch area to at least 48dp without enlarging the visual.
  const hitSlop = Math.max(0, Math.ceil((48 - dimension) / 2));

  const variantStyles = {
    glass: {
      backgroundColor: theme.colors.glass,
      borderColor: theme.colors.glassBorder,
      borderWidth: 1,
    },

    surface: {
      backgroundColor: theme.colors.surfaceElevated,
      borderColor: theme.colors.glassBorder,
      borderWidth: 1,
    },

    primary: {
      backgroundColor: theme.colors.primary,
      borderWidth: 0,
    },

    ghost: {
      backgroundColor: 'transparent',
      borderWidth: 0,
    },
  };

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={hitSlop}
      style={({ pressed }) => [
        styles.button,
        {
          width: dimension,
          height: dimension,
          borderRadius: theme.radius.full,
        },
        variantStyles[variant] || variantStyles.glass,
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
      {...rest}
    >
      {icon}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.95 }],
  },
  disabled: {
    opacity: 0.4,
  },
});
