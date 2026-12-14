import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Moon, Sun, Smartphone, ShieldCheck } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { AutomationPanel } from '../../automation/components/AutomationPanel';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  Divider,
} from '../../../components';

const THEME_OPTIONS = [
  { key: 'dark', label: 'Dark Glass', icon: Moon },
  { key: 'light', label: 'Light Glass', icon: Sun },
  { key: 'system', label: 'System', icon: Smartphone },
];

export function SettingsScreen() {
  const { theme, themePreference, setThemeMode } = useTheme();

  return (
    <ScreenContainer scrollable>
      <ScreenHeader subtitle="Preferences" title="Settings" />

      <SectionHeader
        title="Appearance"
        subtitle="Dark-first Modern Glass surface theme"
      />

      <View style={styles.themeRow}>
        {THEME_OPTIONS.map(({ key, label, icon: IconComponent }) => {
          const isSelected = themePreference === key;
          return (
            <GlassCard
              key={key}
              variant={isSelected ? 'elevated' : 'glass'}
              padding="md"
              onPress={() => setThemeMode(key)}
              accessibilityLabel={`${label} theme`}
              accessibilityState={{ selected: isSelected }}
              style={[
                styles.themeCard,
                isSelected && { borderColor: theme.colors.primary },
              ]}
            >
              <IconComponent
                size={20}
                color={isSelected ? theme.colors.primary : theme.colors.textSecondary}
              />
              <AppText
                variant="caption"
                weight={isSelected ? 'semibold' : 'medium'}
                color={isSelected ? 'text' : 'textSecondary'}
                style={{ marginTop: theme.spacing.xs }}
              >
                {label}
              </AppText>
            </GlassCard>
          );
        })}
      </View>

      <Divider spacing="xl" />

      <SectionHeader
        title="Auto-Rotation"
        subtitle="Scheduled wallpaper changes from favourites, a collection, or a live category"
      />

      <AutomationPanel />

      <Divider spacing="xl" />

      <SectionHeader
        title="Wallpaper Engine"
        subtitle="Native Android wallpaper application"
      />

      <GlassCard variant="surface">
        <View style={styles.row}>
          <ShieldCheck size={20} color={theme.colors.success} />
          <View style={{ flex: 1, marginLeft: theme.spacing.sm }}>
            <AppText variant="bodyMedium" weight="semibold">
              Wallpaper Engine Ready
            </AppText>
            <AppText variant="caption" style={{ marginTop: 2 }}>
              React Native 0.88.1 • Native Kotlin WallpaperManager bridge
            </AppText>
          </View>
        </View>
      </GlassCard>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  themeRow: {
    flexDirection: 'row',
    gap: 10,
  },
  themeCard: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});