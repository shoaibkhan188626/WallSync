import React, { useState } from 'react';
import {
  View,
  Image,
  ScrollView,
  StatusBar,
  ActivityIndicator,
  useWindowDimensions,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Heart,
  FolderPlus,
  Download,
  Sliders,
  Wallpaper,
  ShieldCheck,
  User,
  Maximize2,
  Smartphone,
  Lock,
  Layers,
  x,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  applyWallpaperFromUri,
  WALLPAPER_TARGETS,
} from '../../../services/wallpaperService';
import { CollectionPickerModal } from '../../collections/components/CollectionPickerModal';
import {
  GlassCard,
  IconButton,
  AppButton,
  AppText,
  Divider,
} from '../../../components';

const TARGET_OPTIONS = [
  {
    key: WALLPAPER_TARGETS.HOME,
    label: 'Home Screen',
    description: 'Set wallpaper on your launcher home screen only',
    icon: Smartphone,
  },
  {
    key: WALLPAPER_TARGETS.LOCK,
    label: 'Lock Screen',
    description: 'Set wallpaper on your device lock screen only',
    icon: Lock,
  },
  {
    key: WALLPAPER_TARGETS.BOTH,
    label: 'Home & Lock Screens',
    description: 'Apply across both home and lock screens together',
    icon: Layers,
  },
];

export function WallpaperDetailsScreen({ route, navigation }) {
  const { wallpaper } = route.params;
  const { theme, isDark } = useTheme();
  const { isFavorite, toggleFavorite } = useFavorites();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [statusMessage, setStatusMessage] = useState('');
  const [statusTone,setStatusTone]=useState('primary')
  const [pickerVisible, setPickerVisible] = useState(false);
  const [applySheetVisible,setApplySheetVisible]=useState(false)
  const [applying,setApplying]=useState(false)
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);

  const liked = isFavorite(wallpaper.id);
  const { source, license, metadata } = wallpaper;
  const primaryIconColor = isDark ? '#090B10' : '#FFFFFF';

  const handlePlaceholderAction = label => {
    setStatusMessage(`${label} queued — native bridge connects in Phase 5–7.`);
  };

  const imageDimensions = {
    position: 'absolute',
    top: 0,
    left: 0,
    width: screenWidth,
    height: screenHeight,
  };

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: metadata.dominantColor || theme.colors.background },
      ]}
    >
      <StatusBar
        translucent
        backgroundColor="transparent"
        barStyle="light-content"
      />

      {Boolean(source.previewUrl) && (
        <Image
          source={{ uri: source.previewUrl }}
          resizeMode="cover"
          onError={e =>
            setStatusMessage(
              `Preview load error: ${e.nativeEvent?.error || 'unknown'}`,
            )
          }
          style={imageDimensions}
        />
      )}

      {Boolean(source.originalUrl) && !fullFailed && (
        <Image
          source={{ uri: source.originalUrl }}
          resizeMode="cover"
          onLoad={() => setFullLoaded(true)}
          onError={() => setFullFailed(true)}
          style={[imageDimensions, { opacity: fullLoaded ? 1 : 0 }]}
        />
      )}

      <View
        pointerEvents="none"
        style={[imageDimensions, { backgroundColor: 'rgba(9, 11, 16, 0.25)' }]}
      />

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
          onPress={() => navigation.goBack()}
          style={styles.darkGlassBtn}
        />

        <View style={styles.topRightActions}>
          {!fullLoaded && !fullFailed && (
            <View style={styles.hdPill}>
              <ActivityIndicator size="small" color="#F4F5F8" />
              <AppText
                variant="label"
                color="#F4F5F8"
                style={{ marginLeft: 6, fontSize: 10 }}
              >
                HD
              </AppText>
            </View>
          )}

          <IconButton
            icon={<FolderPlus size={19} color="#F4F5F8" />}
            accessibilityLabel="Add to collection"
            onPress={() => setPickerVisible(true)}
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
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.sheetScroll,
          {
            paddingTop: Math.round(screenHeight * 0.42),
            paddingBottom: insets.bottom + theme.spacing.xl,
            paddingHorizontal: theme.spacing.md,
          },
        ]}
      >
        <GlassCard variant="surface" padding="lg" radius="xl" elevated>
          <View style={styles.providerRow}>
            <AppText
              variant="label"
              color="primary"
              style={{ letterSpacing: 1.1 }}
            >
              {source.provider.toUpperCase()}
            </AppText>
            <AppText variant="label" color="textSecondary">
              {metadata.width} × {metadata.height}
            </AppText>
          </View>

          <AppText variant="title" style={{ marginTop: theme.spacing.xxs }}>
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
              leftIcon={<Wallpaper size={17} color={primaryIconColor} />}
              onPress={() => handlePlaceholderAction('WallpaperManager apply')}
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
            <View style={styles.infoItem}>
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

            <View style={styles.infoItem}>
              <Maximize2 size={16} color={theme.colors.accent} />
              <View style={{ marginLeft: theme.spacing.xs, flex: 1 }}>
                <AppText variant="label">ORIENTATION</AppText>
                <AppText
                  variant="caption"
                  color="text"
                  style={{ marginTop: 2 }}
                >
                  Portrait • High-Res
                </AppText>
              </View>
            </View>
          </View>
        </GlassCard>
      </ScrollView>

      <CollectionPickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        wallpaperId={wallpaper.id}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  topRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  hdPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(9, 11, 16, 0.56)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  darkGlassBtn: {
    backgroundColor: 'rgba(9, 11, 16, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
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
  infoItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
});
