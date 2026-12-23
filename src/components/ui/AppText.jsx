import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

const VARIANT_CONFIG = {
  display: {
    size: 'display',
    weight: 'bold',
    lineHeight: 'tight',
    colorKey: 'text',
  },
  title: { size: 'xxl', weight: 'bold', lineHeight: 'tight', colorKey: 'text' },
  heading: {
    size: 'xl',
    weight: 'semibold',
    lineHeight: 'tight',
    colorKey: 'text',
  },
  subheading: {
    size: 'lg',
    weight: 'semibold',
    lineHeight: 'normal',
    colorKey: 'text',
  },
  body: {
    size: 'md',
    weight: 'regular',
    lineHeight: 'normal',
    colorKey: 'text',
  },
  bodyMedium: {
    size: 'md',
    weight: 'medium',
    lineHeight: 'normal',
    colorKey: 'text',
  },
  caption: {
    size: 'sm',
    weight: 'regular',
    lineHeight: 'normal',
    colorKey: 'textSecondary',
  },
  label: {
    size: 'xs',
    weight: 'semibold',
    lineHeight: 'tight',
    colorKey: 'textSecondary',
  },
};

export function AppText({
  children,
  variant = 'body',
  color,
  weight,
  size,
  align,
  maxFontSizeMultiplier = 1.6,
  style,
  ...rest
}) {
  const { theme } = useTheme();
  const config = VARIANT_CONFIG[variant] || VARIANT_CONFIG.body;

  const fontSize = size
    ? theme.typography.sizes[size] || size
    : theme.typography.sizes[config.size];

  const fontWeight = weight
    ? theme.typography.weights[weight] || weight
    : theme.typography.weights[config.weight];

  const lineHeightMultiplier = theme.typography.lineHeights[config.lineHeight];

  const resolvedColor = color
    ? theme.colors[color] || color
    : theme.colors[config.colorKey];

  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[
        styles.base,
        {
          fontSize,
          fontWeight,
          lineHeight: Math.round(fontSize * lineHeightMultiplier),
          color: resolvedColor,
          textAlign: align,
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: {
    includeFontPadding: false,
  },
});
