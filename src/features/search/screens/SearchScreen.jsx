import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Search as SearchIcon } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  SearchInput,
} from '../../../components';

const PROVIDERS = [
  'All Providers',
  'NASA',
  'Openverse',
  'Wikimedia',
  'Unsplash',
];

export function SearchScreen() {
  const { theme } = useTheme();
  const [query, setQuery] = useState('');
  const [selectProvider, setSelectProvider] = useState('All Providers');

  return (
    <ScreenContainer scrollable>
      <ScreenHeader subtitle="Multi-Provider Catalog" title="Search" />

      <SearchInput
        value={query}
        onChangeText={setQuery}
        placeholder="Mountains, astrophotography, architecture..."
        style={{ marginBottom: theme.spacing.lg }}
      />

      <SectionHeader
        title="Sources"
        subtitle="Filter across independent photography catalogs"
      />

      <View style={styles.chipRow}>
        {PROVIDERS.map(provider => {
          const active = selectProvider === provider;
          return (
            <GlassCard
              key={provider}
              variant={active ? 'elevated' : 'glass'}
              padding="xs"
              radius="full"
              onPress={() => setSelectProvider(provider)}
              style={[
                styles.chip,
                active && { borderColor: theme.colors.primary },
              ]}
            >
              <AppText
                variant="caption"
                weight={active ? 'semibold' : 'regular'}
                color={active ? 'primary' : 'textSecondary'}
                style={{ paddingHorizontal: theme.spacing.xs }}
              >
                {provider}
              </AppText>
            </GlassCard>
          );
        })}
      </View>

      <GlassCard
        variant="glass"
        padding="xl"
        style={{ marginTop: theme.spacing.xl, alignItems: 'center' }}
      >
        <View
          style={[
            styles.emptyIconWrap,
            {
              backgroundColor: theme.colors.surfaceElevated,
              borderRadius: theme.radius.full,
              marginBottom: theme.spacing.md,
            },
          ]}
        >
          <SearchIcon size={22} color={theme.colors.primary} />
        </View>
        <AppText variant="subheading" align="center">
          {query ? `Searching "${query}"` : 'Ready to explore'}
        </AppText>

        <AppText
          variant="caption"
          align="center"
          style={{ marginTop: theme.spacing.xs }}
        >
          {query
            ? `Filtering ${selectProvider} for portrait high-resolution photography.`
            : 'Type a keyword above or pick a provider source to query verified photography'}
        </AppText>
      </GlassCard>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    alignSelf: 'flex-start',
  },
  emptyIconWrap: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
