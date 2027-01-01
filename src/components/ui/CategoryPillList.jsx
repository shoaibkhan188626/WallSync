import React from 'react';
import { ScrollView, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';
import { AppText } from './AppText';

export function CategoryPillList({
  categories,
  selectedId,
  onSelect,
  onLongPress,
  pinnedIds,
  style,
  accessibilityLabelPrefix = 'Category',
}) {
  const { theme } = useTheme();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      style={style}
    >
      {categories.map(item => {
        const isSelected = item.id === selectedId;
        const activeTextColor = theme.colors.onPrimary;

        return (
          <Pressable
            onLongPress={onLongPress ? () => onLongPress(item.id) : undefined}
            key={item.id}
            onPress={() => onSelect(item.id)}
            accessibilityRole="button"
            accessibilityLabel={`${accessibilityLabelPrefix} ${pinnedIds?.includes(item.id) ? `📌 ${item.label}` : item.label}`}
            accessibilityState={{ selected: isSelected }}
            style={[
              styles.pill,
              {
                backgroundColor: isSelected
                  ? theme.colors.primary
                  : theme.colors.glass,
                borderColor: isSelected
                  ? theme.colors.primary
                  : theme.colors.glassBorder,
                borderRadius: theme.radius.full,
              },
            ]}
          >
            <AppText
              variant="caption"
              weight={isSelected ? 'semibold' : 'medium'}
              color={isSelected ? activeTextColor : 'textSecondary'}
            >
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 8,
    paddingRight: 16,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
  },
});
