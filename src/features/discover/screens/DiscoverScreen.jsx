import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Sparkles, RefreshCw, SlidersHorizontal } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  AppButton,
  IconButton,
  SearchInput,
} from '../../../components';

const CURATED_CATEGORIES = [
  'Nature & Landscapes',
  'Architecture',
  'Space & Astro',
  'Automotive',
  'Wildlife & Macro',
  'Cinematic',
];

export function DiscoverScreen({ navigation }) {
  const { theme } = useTheme();

  return (
    <ScreenContainer scrollable>
      <ScreenHeader
        subtitle="WallSync Studio"
        title="Discover"
        rightAction={
          <IconButton
            icon={<SlidersHorizontal size={18} color={theme.colors.text} />}
            accessibilityLabel="Filter feed"
            onPress={() => navigation.navigate('Search')}
          />
        }
      />

      <SearchInput
        placeholder="Search photography, cameras, places..."
        onPress={() => navigation.navigate('Search')}
        style={{ marginBottom: theme.spacing.lg }}
      />

      <GlassCard
        variant="glass"
        elevated
        style={{ marginBottom: theme.spacing.xl }}
      >
        <View style={styles.badgeRow}>
          <Sparkles size={15} color={theme.colors.primary} />
          <AppText
            variant="label"
            color="primary"
            style={{ marginLeft: theme.spacing.xxs, letterSpacing: 1 }}
          >
            AUTO WALLPAPER ENGINE
          </AppText>
        </View>

        <AppText
          variant="heading"
          style={{
            marginTop: theme.spacing.xs,
            marginBottom: theme.spacing.xxs,
          }}
        >
          Independent Home & Lock Automation
        </AppText>

        <AppText variant="caption" style={{ marginBottom: theme.spacing.md }}>
          Schedule time-based, collection-driven, and offline-ready rotations
          across both screens.
        </AppText>

        <AppButton
          title="Configure Automation"
          variant="glass"
          size="sm"
          leftIcon={<RefreshCw size={15} color={theme.colors.primary} />}
          onPress={() => navigation.navigate('Settings')}
        />
      </GlassCard>

      <SectionHeader
        title="Photography Categories"
        subtitle="Curated high-resolution collections"
        actionLabel="Explore all"
        onActionPress={() => navigation.navigate('Search')}
      />

      <View style={styles.categoryGrid}>
        {CURATED_CATEGORIES.map(category => (
          <GlassCard
            key={category}
            variant="surface"
            padding="md"
            style={styles.categoryCard}
            onPress={() => navigation.navigate('Search')}
          >
            <AppText variant="bodyMedium" weight="semibold" numberOfLines={1}>
              {category}
            </AppText>
            <AppText variant="caption" style={{ marginTop: theme.spacing.xxs }}>
              Curated feed
            </AppText>
          </GlassCard>
        ))}
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  categoryCard: {
    width: '48%',
  },
});
