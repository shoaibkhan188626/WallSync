import React from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';
import { AppText } from '../ui/AppText';

export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onActionPress,
  rightElement,
  style,
}) {
  const { theme } = useTheme();

  return (
    <View style={[styles.container, { marginBottom: theme.spacing.sm }, style]}>
      <View style={styles.textBlock}>
        <AppText variant="subheading" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle && (
          <AppText variant="caption" numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </AppText>
        )}
      </View>

      {rightElement
        ? rightElement
        : actionLabel &&
          onActionPress && (
            <Pressable
              onPress={onActionPress}
              hitSlop={8}
              accessibilityRole="button"
            >
              <AppText variant="caption" weight="semibold" color="primary">
                {actionLabel}
              </AppText>
            </Pressable>
          )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  textBlock: {
    flex: 1,
  },
  subtitle: {
    marginTop: 2,
  },
});
