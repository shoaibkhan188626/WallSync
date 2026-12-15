import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ChevronRight, User } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { providerLabel } from '../../../utils/attribution';
import { AppText } from '../../../components';

/**
 * Photographer name row for the Details sheet and info sheet.
 * Tappable (chevron affordance) only when `photographer` carries a
 * real provider-scoped id from photographerInfo. Legacy items
 * without one render the plain name — no fake link, no dead button.
 */
export function PhotographerLink({
  name,
  photographer,
  onPress,
  showIcon = true,
  style,
}) {
  const { theme } = useTheme();
  const displayName = name || photographer?.name;
  if (!displayName) {
    return null;
  }

  const content = (
    <>
      {showIcon && <User size={14} color={theme.colors.textSecondary} />}
      <AppText
        variant="caption"
        color={photographer ? 'primary' : 'textSecondary'}
        weight={photographer ? 'semibold' : undefined}
        numberOfLines={1}
        style={[styles.name, showIcon && styles.nameWithIcon]}
      >
        {displayName}
      </AppText>
      {photographer && (
        <ChevronRight size={15} color={theme.colors.primary} />
      )}
    </>
  );

  if (!photographer) {
    return <View style={[styles.row, style]}>{content}</View>;
  }

  const provider = providerLabel(photographer.provider) || photographer.provider;
  return (
    <Pressable
      onPress={() => onPress?.(photographer)}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`View wallpapers by ${displayName} on ${provider}`}
      style={({ pressed }) => [
        styles.row,
        styles.tappable,
        pressed && styles.pressed,
        style,
      ]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  tappable: {
    // Compact sheet, but keep a real touch target via hitSlop.
    paddingVertical: 2,
  },
  name: {
    flexShrink: 1,
  },
  nameWithIcon: {
    marginLeft: 6,
  },
  pressed: {
    opacity: 0.7,
  },
});
