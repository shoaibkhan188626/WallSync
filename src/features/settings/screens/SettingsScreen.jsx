import React, { useContext, useEffect, useRef, useState } from 'react';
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
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { AutomationSyncContext } from '../../automation/AutomationSyncContext';
import { formatAutomationStatus } from '../../automation/automationStatus';
import { useTabRetapScroll } from '../../../hooks/useTabRetapScroll';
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
 * list of sections instead of every control at once.
 * keepMountedAfterExpand: once opened, the panel stays mounted
 * (hidden) while collapsed, so in-flight work and its progress /
 * result state survive a collapse — used by the Vault, where
 * collapsing mid-download must not lose the download state.
 */
function CollapsibleSection({
  title,
  summary,
  expanded,
  onToggle,
  keepMountedAfterExpand = false,
  children,
}) {
  const [hasExpanded, setHasExpanded] = useState(expanded);
  useEffect(() => {
    if (expanded) {
      setHasExpanded(true);
    }
  }, [expanded]);
  const renderChildren =
    expanded || (keepMountedAfterExpand && hasExpanded);
  const { theme } = useTheme();
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <View>
      <GlassCard variant="surface" padding="sm">
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityValue={{ text: summary }}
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
      {renderChildren && (
        <View
          style={[
            styles.sectionBody,
            !expanded && styles.sectionBodyHidden,
          ]}
          accessibilityElementsHidden={!expanded}
          importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
        >
          {children}
        </View>
      )}
    </View>
  );
}

export function SettingsScreen({ navigation }) {
  const { theme, themePreference, setThemeMode } = useTheme();
  const reducedMotion = useReducedMotion();
  const [automationExpanded, setAutomationExpanded] = useState(false);
  const [vaultExpanded, setVaultExpanded] = useState(false);
  const [vaultStatus, setVaultStatus] = useState(null);
  const scrollRef = useRef(null);

  // Auto-rotation status stays visible here even after the
  // Discover card is dismissed. It consumes the provider's live
  // config (WS75) — no duplicate storage read, and the summary
  // updates while editing inside the expanded section.
  const automationSync = useContext(AutomationSyncContext);
  const automation = automationSync?.loaded ? automationSync.config : null;

  // Re-tapping the already-focused Settings tab scrolls back to
  // the top, like the grid tabs (deferred past tabPress dispatch).
  useTabRetapScroll(navigation, () => {
    scrollRef.current?.scrollTo({
      y: 0,
      animated: !reducedMotion,
    });
  });

  const automationSummary = formatAutomationStatus({
    config: automation,
    syncState: automationSync?.syncState,
    loaded: automationSync?.loaded,
    loadError: automationSync?.loadError,
  });

  const vaultSummary =
    vaultStatus?.busy && vaultStatus.progress
      ? `Downloading ${vaultStatus.progress.done}/${vaultStatus.progress.total}…`
      : vaultStatus?.busy
        ? 'Updating offline vault…'
        : vaultStatus?.message
          ? vaultStatus.message
          : 'Favourite originals stored on this device for network-free rotation';

  return (
    <ScreenContainer scrollable scrollRef={scrollRef}>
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
        summary={automationSummary}
        expanded={automationExpanded}
        onToggle={() => setAutomationExpanded(prev => !prev)}
      >
        <AutomationPanel />
      </CollapsibleSection>

      <Divider spacing="xl" />

      <CollapsibleSection
        title="Offline Vault"
        summary={vaultSummary}
        keepMountedAfterExpand
        expanded={vaultExpanded}
        onToggle={() => setVaultExpanded(prev => !prev)}
      >
        <VaultPanel onStatusChange={setVaultStatus} />
      </CollapsibleSection>
      {/* Live region outside the collapsible/header so TalkBack
          announces vault finish/failure even while collapsed
          (the panel's own region is accessibility-hidden then). */}
      <View
        accessibilityLiveRegion="polite"
        style={styles.vaultLiveRegion}
        pointerEvents="none"
      >
        <AppText variant="caption">
          {vaultStatus && !vaultStatus.busy ? vaultStatus.message || '' : ''}
        </AppText>
      </View>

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
  vaultLiveRegion: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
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
  sectionBodyHidden: {
    display: 'none',
  },
  flex: { flex: 1 },
  cardSubtitle: { marginTop: 2 },
});