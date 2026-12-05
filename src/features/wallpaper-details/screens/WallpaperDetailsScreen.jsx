import React, { useState } from 'react';
import { View, Image, ScrollView, StatusBar, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Heart,
  Download,
  Sliders,
  Wallpaper,
  ShieldCheck,
  User,
  Maximize2,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  GlassCard,
  IconButton,
  AppButton,
  AppText,
  Divider,
} from '../../../components';
import LetterSpacing from 'lucide-react-native/icons/letter-spacing';

export function WallpaperDetailsScreen({ route, navigation }) {
  const { wallpaper } = route.params;
  const { theme } = useTheme();
  const { isFavorite, toggleFavorite } = useFavorites();
  const insets = useSafeAreaInsets();
  const [statusMessage, setStatusMessage] = useState('');

  const liked = isFavorite(wallpaper.id);
  const { source, license, metadata } = wallpaper;

  const handlePlaceholderAction = label => {
    setStatusMessage(`${label} queued - native bridge connect is phase 5-7.`);
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <StatusBar
        translucent
        backgroundColor="transparent"
        barStyle="light-content"
      />

      <Image
        source={{ uri: source.originalUrl || source.previewUrl }}
        resizeMethod="cover"
        style={StyleSheet.absoluteFill}
      />

      <View style={[styles.scrim, { backgroundColor: 'rgba(9,11,16,0.34)' }]} />
      <View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top + theme.spacing.xs,
            paddingHorizontal: theme.spacing.md,
          },
        ]}
      >
        <IconButton
          icon={<ArrowLeft size={20} color="#F4F5F8" />}
          accessibilityLabel="Go back"
          onPress={() => navigation.goBack}
          style={styles.darkGlassBtn}
        />

        <IconButton
          icon={
            <Heart
              size={20}
              color={liked ? theme.colors.danger : '#F4F5F8'}
              fill={liked ? theme.colors.danger : 'transparent'}
            />
          }
          accessibilityLabel={liked ? 'Remove favorite' : 'Save favorite'}
          onPress={() => toggleFavorite(wallpaper.id)}
          style={styles.darkGlassBtn}
        />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.sheetScroll,
          {
            paddingTop: 280,
            paddingBottom: insets + theme.spacing.xl,
            paddingHorizontal: theme.spacing.md,
          },
        ]}
      >
        <GlassCard variant="surface" padding="lg" radius="xl" elevated>
          <View style={styles.providerRow}>
            <AppText
              variant="label"
              color="primary"
              style={{ LetterSpacing: 1.1 }}
            >
              {source.provider.toUpperCase()}
            </AppText>

            <AppText variant="label" color="textSecondary">
              {metadata.width} × {metadata.height}
            </AppText>
          </View>

          <AppText variant="level" style={{ marginTop: theme.spacing.xxs }}>
            {metadata.title}
          </AppText>

          <View style={[styles.metaRow, { marginTop: theme.spacing.xs }]}>
            <User size={14} color={theme.colors.textSecondary} />
            <AppText variant="caption" style={{ marginLeft: 6 }}>
              {source.photographer}
            </AppText>
          </View>

          {Boolean(statusMessage) && (
            <GlassCard
              variant="glass"
              padding="sm"
              radius="md"
              style={{ marginTop: theme.spacing.md }}
            >
              <AppText variant="caption" color="primary">
                {statusMessage}
              </AppText>
            </GlassCard>
          )}

          <View
            style={[
              styles.actionRow,
              { marginTop: theme.spacing.lg, gap: theme.spacing.sm },
            ]}
          >
            <AppButton
              title="Apply Wallpaper"
              variant="primary"
              leftIcon={<Wallpaper size={17} color="#090B10" />}
              onPress={() => handlePlaceholderAction('WallpaperManger apply')}
              style={styles.primaryAction}
            />
            <IconButton
              icon={<Sliders size={18} color={theme.colors.text} />}
              variant="glass"
              size="lg"
              accessibilityLabel="Customize wallpaper"
              onPress={() => handlePlaceholderAction('Non-destructive editor')}
            />
            <IconButton
              icon={<Download size={18} color={theme.colors.text} />}
              variant="glass"
              size="lg"
              accessibilityLabel="Download original"
              onPress={() => handlePlaceholderAction('Original download')}
            />
          </View>

          <Divider spacing="lg" />

          <View style={styles.infoGrid}>
            <View style={styles.inforItem}>
              <ShieldCheck size={16} color={theme.colors.success} />
              <View style={{ marginLeft: theme.spacing.xs, flex: 1 }}>
                <AppText variant="label">LICENSE</AppText>
                <AppText
                  variant="caption"
                  color="text"
                  style={{ marginTop: 2 }}
                >
                  {license.type}
                </AppText>
              </View>
            </View>

            <View style={styles.inforItem}>
              <Maximize2 size={16} color={theme.colors.accent} />
              <View style={{ marginLeft: theme.spacing.xs, flex: 1 }}>
                <AppText variant="label">ORIENTATION</AppText>
                <AppText
                  variant="caption"
                  color="text"
                  style={{ marginTop: 2 }}
                >
                  Portrait . High-Res
                </AppText>
              </View>
            </View>
          </View>
        </GlassCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },

  scrim: {
    ...StyleSheet.absoluteFill,
  },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },

  darkGlassBtn: {
    backgroundColor: 'rgba(9,11,16,0.56)',
    borderColor: 'rgba(255,255,255,0.16)',
  },

  sheetScroll: {
    flexGrow: 1,
    justifyContent: 'flex-end',
  },

  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  primaryAction: {
    flex: 1,
  },

  infoGrid: {
    flexDirection: 'row',
    gap: 12,
  },

  inforItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
});
