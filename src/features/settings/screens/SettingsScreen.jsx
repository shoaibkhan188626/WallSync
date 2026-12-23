import React, { useState } from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import {
  Moon,
  Sun,
  Smartphone,
  ShieldCheck,
  Scale,
  ChevronRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { AutomationPanel } from '../../automation/components/AutomationPanel';
import { HistoryPanel } from '../../history/components/HistoryPanel';
import { VaultPanel } from '../../vault/components/VaultPanel';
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

/**
 * Collapsed-by-default settings section: a summary row that
 * expands to reveal the full panel, so Settings opens as a short
 * list of sections instead of every control at once. The panel
 * only mounts while expanded; its own state reloads on open.
 */
function CollapsibleSection({ title, summary, expanded, onToggle, children }) {
  const { theme } = useTheme();
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <View>
      <GlassCard variant="surface" padding="sm">
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={
            expanded ? 'Double tap to collapse' : 'Double tap to expand'
          }
          accessibilityState={{ expanded }}
          style={styles.sectionHeaderRow}
        >
          <View style={styles.flex}>
            <AppText variant="subheading">{title}</AppText>
            <AppText variant="caption" style={styles.cardSubtitle}>
              {summary}
            </AppText>
          </View>
          <Chevron
            size={20}
            color={theme.colors.textSecondary}
            style={{ marginLeft: theme.spacing.sm }}
          />
        </Pressable>
      </GlassCard>
      {expanded && <View style={styles.sectionBody}>{children}</View>}
    </View>
  );
}

export function SettingsScreen({ navigation }) {
  const { theme, themePreference, setThemeMode } = useTheme();
  const [automationExpanded, setAutomationExpanded] = useState(false);
  const [vaultExpanded, setVaultExpanded] = useState(false);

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

      <CollapsibleSection
        title="Auto-Rotation"
        summary="Scheduled wallpaper changes from favourites, a collection, or a live category"
        expanded={automationExpanded}
        onToggle={() => setAutomationExpanded(prev => !prev)}
      >
        <AutomationPanel />
      </CollapsibleSection>

      <Divider spacing="xl" />

      <CollapsibleSection
        title="Offline Vault"
        summary="Favourite originals stored on this device for network-free rotation"
        expanded={vaultExpanded}
        onToggle={() => setVaultExpanded(prev => !prev)}
      >
        <VaultPanel />
      </CollapsibleSection>

      <Divider spacing="xl" />

      <SectionHeader
        title="History"
        subtitle="Recently applied wallpapers — tap to reapply, or undo the last change"
      />

      <HistoryPanel />

      <Divider spacing="xl" />

      <SectionHeader
        title="About"
        subtitle="Where wallpapers come from and under what licence"
      />

      <GlassCard
        variant="surface"
        onPress={() => navigation.navigate('Licences')}
        accessibilityLabel="Licences and attribution"
      >
        <View style={styles.row}>
          <Scale size={20} color={theme.colors.primary} />
          <View style={[styles.flex, { marginLeft: theme.spacing.sm }]}>
            <AppText variant="bodyMedium" weight="semibold">
              Licences & attribution
            </AppText>
            <AppText variant="caption" style={styles.cardSubtitle}>
              Provider licences and creator credits
            </AppText>
          </View>
          <ChevronRight size={18} color={theme.colors.textSecondary} />
        </View>
      </GlassCard>

      <Divider spacing="xl" />

      <SectionHeader
        title="Applying wallpapers"
        subtitle="How WallSync sets your home and lock screens"
      />

      <GlassCard variant="surface">
        <View style={styles.row}>
          <ShieldCheck size={20} color={theme.colors.success} />
          <View style={{ flex: 1, marginLeft: theme.spacing.sm }}>
            <AppText variant="bodyMedium" weight="semibold">
              Ready to apply wallpapers
            </AppText>
            <AppText variant="caption" style={{ marginTop: 2 }}>
              WallSync can set your home screen, lock screen, or both.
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
    minHeight: 48,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  sectionBody: {
    marginTop: 12,
  },
  flex: { flex: 1 },
  cardSubtitle: { marginTop: 2 },
});