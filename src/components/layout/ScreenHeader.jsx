import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';
import { AppText } from '../ui/AppText';

export function ScreenHeader({
  title,
  subtitle,
  leftAction,
  rightAction,
  style,
}) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: theme.spacing.sm,
          paddingBottom: theme.spacing.md,
        },
        style,
      ]}
    >
      <View style={styles.leftGroup}>
        {leftAction && (
          <View style={{ marginRight: theme.spacing.md }}>{leftAction}</View>
        )}
        <View style={styles.titleBlock}>
          {subtitle && (
            <AppText
              variant="label"
              color="textSecondary"
              style={styles.subtitle}
              numberOfLines={1}
            >
              {subtitle.toUpperCase()}
            </AppText>
          )}
          <AppText variant="title" numberOfLines={1}>
            {title}
          </AppText>
        </View>
      </View>
      {rightAction && <View style={styles.rightGroup}>{rightAction}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  leftGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },

  titleBlock: {
    flex: 1,
  },

  subtitle: {
    letterSpacing: 1.1,
    marginBottom: 2,
  },

  rightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 12,
  },
});
