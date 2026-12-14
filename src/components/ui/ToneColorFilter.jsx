import React from 'react';
import { View, ScrollView, Pressable, StyleSheet } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { WALLPAPER_COLORS, WALLPAPER_TONES } from '../../utils/constants';
import { AppText } from './AppText';
import { CategoryPillList } from './CategoryPillList';

// Swatches that need a dark check mark when selected.
const LIGHT_SWATCHES = new Set(['white', 'yellow']);

/**
 * Phase B tone/colour filter, shared by Discover and Search.
 * Tone reuses the glass category pills (All / Dark / AMOLED).
 * Colour is a swatch row: 'All' pill plus the nine contract colours;
 * tapping the selected swatch again (or All) clears to null.
 */
export function ToneColorFilter({
  tone,
  onToneChange,
  color,
  onColorChange,
  style,
}) {
  const { theme, isDark } = useTheme();
  const activeTextColor = isDark ? '#090B10' : '#FFFFFF';
  const allColorsSelected = !color;

  return (
    <View style={style}>
      <CategoryPillList
        categories={WALLPAPER_TONES}
        selectedId={tone}
        onSelect={onToneChange}
        accessibilityLabelPrefix="Tone"
        style={{ marginBottom: theme.spacing.sm }}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.swatchRow}
      >
        <Pressable
          onPress={() => onColorChange(null)}
          accessibilityRole="button"
          accessibilityLabel="Colour All"
          accessibilityState={{ selected: allColorsSelected }}
          style={[
            styles.allPill,
            {
              backgroundColor: allColorsSelected
                ? theme.colors.primary
                : theme.colors.glass,
              borderColor: allColorsSelected
                ? theme.colors.primary
                : theme.colors.glassBorder,
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <AppText
            variant="caption"
            weight={allColorsSelected ? 'semibold' : 'medium'}
            color={allColorsSelected ? activeTextColor : 'textSecondary'}
          >
            All
          </AppText>
        </Pressable>
        {WALLPAPER_COLORS.map(item => {
          const isSelected = item.id === color;
          return (
            <Pressable
              key={item.id}
              onPress={() => onColorChange(isSelected ? null : item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Colour ${item.label}`}
              accessibilityState={{ selected: isSelected }}
              style={styles.swatchTouch}
            >
              <View
                style={[
                  styles.swatch,
                  isSelected ? styles.swatchSelected : styles.swatchIdle,
                  {
                    backgroundColor: item.swatch,
                    borderColor: isSelected
                      ? theme.colors.primary
                      : theme.colors.glassBorder,
                  },
                ]}
              >
                {isSelected && (
                  <Check
                    size={15}
                    color={
                      LIGHT_SWATCHES.has(item.id) ? '#171B24' : '#FFFFFF'
                    }
                    strokeWidth={3}
                  />
                )}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  swatchRow: {
    alignItems: 'center',
    gap: 4,
    paddingRight: 16,
  },
  allPill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    marginRight: 4,
  },
  swatchTouch: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchSelected: {
    borderWidth: 2.5,
  },
  swatchIdle: {
    borderWidth: 1,
  },
});
