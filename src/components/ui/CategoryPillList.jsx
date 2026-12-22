import React from 'react';
import { ScrollView, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';
import { AppText } from './AppText';

export function CategoryPillList({
  categories,
  selectedId,
  onSelect,
  style,
  accessibilityLabelPrefix = 'Category',
}) {
  const { theme, isDark } = useTheme();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      style={style}
    >
      {categories.map(item => {
        const isSelected = item.id === selectedId;
        const activeTextColor = isDark ? '#090B10' : '#FFFFFF';

        return (
          <Pressable
            key={item.id}
            onPress={() => onSelect(item.id)}
            accessibilityRole="button"
            accessibilityLabel={`${accessibilityLabelPrefix} ${item.label}`}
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
