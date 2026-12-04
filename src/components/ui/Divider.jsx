import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

export function Divider({ spacing = 'md', style }) {
  const { theme } = useTheme();
  const verticalMargin =
    typeof spacing === 'number'
      ? spacing
      : theme.spacing[spacing] ?? theme.spacing.md;

  return (
    <View
      style={[
        styles.divider,
        {
          backgroundColor: theme.colors.glassBorder,
          marginVertical: verticalMargin,
        },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  divider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
});
