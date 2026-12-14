import React from 'react';
import { View, Pressable, Linking, StyleSheet } from 'react-native';
import { ArrowLeft, ExternalLink } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { PROVIDER_LICENCES } from '../../../utils/attribution';
import {
  ScreenContainer,
  ScreenHeader,
  GlassCard,
  AppText,
  IconButton,
  Divider,
} from '../../../components';

// Phase A: provider licence summaries. Per-wallpaper credit (creator,
// exact licence, source link) lives on each wallpaper's Details screen;
// this screen explains where the images come from and under what terms
// WallSync accepts them.
export function LicencesScreen({ navigation }) {
  const { theme } = useTheme();

  return (
    <ScreenContainer scrollable>
      <ScreenHeader
        subtitle="Credits"
        title="Licences & attribution"
        leftAction={
          <IconButton
            icon={<ArrowLeft size={18} color={theme.colors.text} />}
            size="sm"
            accessibilityLabel="Go back"
            onPress={() => navigation.goBack()}
          />
        }
      />

      <AppText variant="caption" color="textSecondary">
        WallSync only shows wallpapers whose licence allows commercial use
        and redistribution. The creator and exact licence for an individual
        wallpaper are shown on its details screen.
      </AppText>

      <Divider spacing="lg" />

      {PROVIDER_LICENCES.map((provider, index) => (
        <GlassCard
          key={provider.id}
          variant="surface"
          padding="lg"
          radius="xl"
          style={index > 0 ? { marginTop: theme.spacing.md } : undefined}
        >
          <AppText variant="bodyMedium" weight="semibold">
            {provider.label}
          </AppText>
          <AppText
            variant="caption"
            color="textSecondary"
            style={{ marginTop: theme.spacing.xs }}
          >
            {provider.summary}
          </AppText>
          <Pressable
            onPress={() => Linking.openURL(provider.url).catch(() => {})}
            accessibilityRole="link"
            accessibilityLabel={`${provider.label} licence information`}
            style={({ pressed }) => [
              styles.linkRow,
              { marginTop: theme.spacing.sm },
              pressed && styles.linkPressed,
            ]}
          >
            <ExternalLink size={14} color={theme.colors.primary} />
            <AppText
              variant="caption"
              weight="semibold"
              color="primary"
              style={{ marginLeft: theme.spacing.xs }}
            >
              Licence information
            </AppText>
          </Pressable>
        </GlassCard>
      ))}

      <View style={{ height: theme.spacing.xl }} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  linkRow: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
  linkPressed: { opacity: 0.7 },
});
