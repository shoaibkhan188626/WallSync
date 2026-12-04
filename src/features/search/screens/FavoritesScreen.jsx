import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Heart, FolderPlus } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import {
  ScreenContainer,
  ScreenHeader,
  SectionHeader,
  GlassCard,
  AppText,
  AppButton,
  IconButton,
} from '../../../components';

export function FavoritesScreen({ navigation }) {
  const { theme } = useTheme();

  return (
    <ScreenContainer scrollable>
      <ScreenHeader
        subtitle="Offline Vault"
        title="Favorites"
        rightAction={
          <IconButton
            icon={<FolderPlus size={18} color={theme.colors.text} />}
            accessibilityLabel="Create collection"
            onPress={() => {}}
          />
        }
      />

      <SectionHeader
        title="Collections"
        subtitle="Curate groups for home & lock screen rotation"
      />

      <GlassCard
        variant="glass"
        padding="xl"
        style={{ marginTop: theme.spacing.sm }}
      >
        <View style={styles.center}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderRadius: theme.radius.full,
                marginBottom: theme.spacing.md,
              },
            ]}
          >
            <Heart size={22} color={theme.colors.primary} />
          </View>

          <AppText variant="subheading" align="center">
            No saved wallpapers yet
          </AppText>

          <AppText
            variant="caption"
            align="center"
            style={{
              marginTop: theme.spacing.xs,
              marginBottom: theme.spacing.lg,
            }}
          >
            Bookmark wallpapers from Discover or Search to keep them available
            offline and assign them to automated rotation schedules.
          </AppText>

          <AppButton
            title="Browse Discover"
            variant="primary"
            size="sm"
            onPress={() => navigation.navigate('Discover')}
          />
        </View>
      </GlassCard>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
  },

  iconCircle: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
