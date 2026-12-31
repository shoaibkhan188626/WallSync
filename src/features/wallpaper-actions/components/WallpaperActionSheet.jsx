import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { CachedImage } from '../../../components/ui/CachedImage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Download,
  FolderPlus,
  Heart,
  Images,
  Info,
  Layers,
  Lock,
  Share2,
  Smartphone,
  User,
  Wallpaper,
  X,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import {
  applyWallpaperFromUri,
  saveWallpaperToGallery,
  WALLPAPER_TARGETS,
} from '../../../services/wallpaperService';
import { shareWallpaper } from '../../../services/shareService';
import { getWallpaperScrollMode } from '../../../services/scrollMode';
import { recordApply } from '../../../services/historyService';
import { DEFAULT_EDITS } from '../../../utils/customization';
import { providerLabel } from '../../../utils/attribution';
import { photographerFromWallpaper } from '../../../utils/photographer';
import { CollectionPickerModal } from '../../collections/components/CollectionPickerModal';
import { AppText, GlassCard, IconButton } from '../../../components';

const TARGET_OPTIONS = [
  { key: WALLPAPER_TARGETS.HOME, label: 'Home Screen', icon: Smartphone },
  { key: WALLPAPER_TARGETS.LOCK, label: 'Lock Screen', icon: Lock },
  { key: WALLPAPER_TARGETS.BOTH, label: 'Home & Lock Screens', icon: Layers },
];

/**
 * Long-press wallpaper options for every grid (Discover, Search,
 * Favourites/collections, photographer profile) via the shared
 * WallpaperCard. Bottom sheet in the existing glass pattern.
 *
 * No duplicate logic: apply/download/share/collection/favourite all
 * call the same services and flows as Details. Status is sheet-local
 * (busy spinner, success auto-dismiss, error stays open for retry),
 * mirroring Details' toast copy. Info routes to Details with the
 * info sheet pre-opened; Similar routes to Details, whose compact
 * sheet carries the similar rail. "More by photographer" is hidden
 * entirely when the item has no photographer identity (legacy
 * items) — never a dead row.
 */
export function WallpaperActionSheet({
  wallpaper,
  visible,
  onClose,
  navigation,
  isFavorite = false,
  onToggleFavorite,
}) {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const [view, setView] = useState('actions');
  const [busy, setBusy] = useState(null);
  const [status, setStatus] = useState(null);
  const [pickerVisible, setPickerVisible] = useState(false);
  const closeTimerRef = useRef(null);

  useEffect(() => {
    if (visible) {
      setView('actions');
      setBusy(null);
      setStatus(null);
      setPickerVisible(false);
    }
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
      }
    };
  }, [visible, wallpaper?.id]);

  if (!wallpaper) {
    return null;
  }

  const { source, metadata } = wallpaper;
  const photographer = photographerFromWallpaper(wallpaper);
  const providerName = providerLabel(source.provider) || source.provider;

  // Stack screens push (Details -> profile -> Details chains);
  // tab screens only navigate, which bubbles to the root stack.
  const go = (name, params) => {
    onClose();
    if (typeof navigation?.push === 'function') {
      navigation.push(name, params);
    } else {
      navigation?.navigate(name, params);
    }
  };

  const succeed = message => {
    setBusy(null);
    setStatus({ message, tone: 'success' });
    closeTimerRef.current = setTimeout(onClose, 900);
  };

  const fail = (error, fallback) => {
    setBusy(null);
    setStatus({ message: error?.message || fallback, tone: 'danger' });
  };

  const handleApplyTarget = async (targetKey, targetLabel) => {
    setBusy(`target-${targetKey}`);
    setStatus({ message: `Applying to ${targetLabel}...`, tone: 'primary' });
    try {
      const targetUri = source.originalUrl || source.previewUrl;
      const scrollMode = await getWallpaperScrollMode();
      await applyWallpaperFromUri(
        targetUri,
        targetKey,
        undefined,
        undefined,
        scrollMode,
      );
      recordApply({
        wallpaper,
        target: targetKey,
        crop: { scale: 1, offsetX: 0, offsetY: 0 },
        edits: DEFAULT_EDITS,
        origin: 'manual',
      }).catch(() => {});
      succeed(`Applied to ${targetLabel}.`);
    } catch (error) {
      fail(error, 'Failed to apply wallpaper.');
    }
  };

  const handleDownload = async () => {
    setBusy('download');
    setStatus({ message: 'Saving to gallery...', tone: 'primary' });
    try {
      const targetUri = source.originalUrl || source.previewUrl;
      await saveWallpaperToGallery(targetUri, {
        title: metadata.title,
        provider: source.provider,
      });
      succeed('Saved to Pictures/WallSync.');
    } catch (error) {
      fail(error, 'Failed to save wallpaper.');
    }
  };

  const handleShare = async () => {
    setBusy('share');
    setStatus(null);
    try {
      await shareWallpaper(wallpaper);
      setBusy(null);
      onClose();
    } catch (error) {
      fail(error, 'Could not share this wallpaper.');
    }
  };

  const handleToggleFavorite = () => {
    onToggleFavorite?.(wallpaper);
    setStatus({
      message: isFavorite ? 'Removed from favourites.' : 'Added to favourites.',
      tone: 'success',
    });
  };

  const actions = [
    {
      key: 'apply',
      label: 'Apply',
      icon: Wallpaper,
      chevron: true,
      onPress: () => setView('applyTargets'),
    },
    {
      key: 'download',
      label: 'Download',
      icon: Download,
      onPress: handleDownload,
    },
    {
      key: 'favorite',
      label: isFavorite ? 'Remove from favourites' : 'Add to favourites',
      icon: Heart,
      filled: isFavorite,
      onPress: handleToggleFavorite,
    },
    {
      key: 'collection',
      label: 'Add to collection',
      icon: FolderPlus,
      chevron: true,
      // Picker replaces this sheet (two stacked modals are flaky);
      // closing the picker finishes the flow.
      onPress: () => setPickerVisible(true),
    },
    {
      key: 'share',
      label: 'Share',
      icon: Share2,
      onPress: handleShare,
    },
    {
      key: 'info',
      label: 'Info',
      icon: Info,
      chevron: true,
      onPress: () => go('WallpaperDetails', { wallpaper, openInfo: true }),
    },
    ...(photographer
      ? [
          {
            key: 'photographer',
            label: 'More by photographer',
            icon: User,
            chevron: true,
            onPress: () => go('Photographer', { photographer }),
          },
        ]
      : []),
    {
      key: 'similar',
      label: 'Similar wallpapers',
      icon: Images,
      chevron: true,
      onPress: () => go('WallpaperDetails', { wallpaper }),
    },
  ];

  const renderRow = ({ key, label, icon: Icon, chevron, filled, onPress }) => (
    <Pressable
      key={key}
      onPress={onPress}
      disabled={Boolean(busy)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(busy) }}
      style={({ pressed }) => [
        styles.actionRow,
        pressed && styles.pressed,
        Boolean(busy) && styles.disabledRow,
      ]}
    >
      <View
        style={[
          styles.actionIcon,
          {
            backgroundColor: theme.colors.surfaceElevated,
            borderRadius: theme.radius.full,
          },
        ]}
      >
        {busy === key ? (
          <ActivityIndicator size="small" color={theme.colors.primary} />
        ) : (
          <Icon
            size={17}
            color={
              key === 'favorite' && filled
                ? theme.colors.danger
                : theme.colors.primary
            }
            fill={
              key === 'favorite' && filled ? theme.colors.danger : 'transparent'
            }
          />
        )}
      </View>
      <AppText
        variant="bodyMedium"
        weight="semibold"
        style={styles.actionLabel}
      >
        {label}
      </AppText>
      {chevron && <ChevronRight size={16} color={theme.colors.textSecondary} />}
    </Pressable>
  );

  return (
    <>
      <Modal
        visible={visible && !pickerVisible}
        transparent
        animationType={reducedMotion ? 'none' : 'slide'}
        onRequestClose={onClose}
      >
        <Pressable
          style={[styles.backdrop, { backgroundColor: theme.colors.overlay }]}
          onPress={onClose}
          accessibilityLabel="Close wallpaper options"
        >
          <Pressable
            style={{ paddingBottom: insets.bottom + theme.spacing.sm }}
            onPress={() => {}}
          >
            <GlassCard
              variant="surface"
              padding="md"
              radius="xl"
              elevated
              testID="wallpaper-action-sheet"
            >
              <View style={styles.header}>
                <CachedImage
                  source={{ uri: source.previewUrl }}
                  resizeMode="cover"
                  style={[
                    styles.thumbnail,
                    {
                      backgroundColor:
                        metadata.dominantColor || theme.colors.surfaceElevated,
                    },
                  ]}
                />
                <View style={styles.headerText}>
                  <AppText variant="subheading" numberOfLines={2}>
                    {metadata.title}
                  </AppText>
                  <AppText
                    variant="caption"
                    numberOfLines={1}
                    style={{ marginTop: 2 }}
                  >
                    {`${providerName} · ${source.photographer}`}
                  </AppText>
                </View>
                <IconButton
                  icon={<X size={18} color={theme.colors.text} />}
                  size="sm"
                  accessibilityLabel="Close wallpaper options"
                  onPress={onClose}
                />
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                style={styles.actionList}
              >
                {view === 'applyTargets' ? (
                  <>
                    <AppText
                      variant="label"
                      color="primary"
                      style={{
                        marginTop: theme.spacing.sm,
                        letterSpacing: 1.1,
                      }}
                    >
                      SET WALLPAPER AS
                    </AppText>
                    {TARGET_OPTIONS.map(({ key, label, icon }) =>
                      renderRow({
                        key: `target-${key}`,
                        label,
                        icon,
                        onPress: () => handleApplyTarget(key, label),
                      }),
                    )}
                  </>
                ) : (
                  actions.map(renderRow)
                )}
              </ScrollView>

              {status && (
                <View accessibilityLiveRegion="polite" style={styles.statusRow}>
                  {status.tone === 'danger' ? (
                    <AlertCircle size={16} color={theme.colors.danger} />
                  ) : status.tone === 'success' ? (
                    <Check size={16} color={theme.colors.success} />
                  ) : (
                    <ActivityIndicator
                      size="small"
                      color={theme.colors.primary}
                    />
                  )}
                  <AppText
                    variant="caption"
                    color={
                      status.tone === 'danger'
                        ? 'danger'
                        : status.tone === 'success'
                        ? 'success'
                        : 'textSecondary'
                    }
                    weight="semibold"
                    style={{ marginLeft: 8, flex: 1 }}
                  >
                    {status.message}
                  </AppText>
                </View>
              )}
            </GlassCard>
          </Pressable>
        </Pressable>
      </Modal>

      <CollectionPickerModal
        visible={pickerVisible}
        onClose={() => {
          setPickerVisible(false);
          onClose();
        }}
        wallpaper={wallpaper}
      />
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  thumbnail: {
    width: 44,
    height: 60,
    borderRadius: 10,
  },
  headerText: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  actionList: {
    maxHeight: 460,
    marginTop: 8,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingHorizontal: 4,
  },
  actionIcon: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    flex: 1,
    marginLeft: 12,
  },
  pressed: {
    opacity: 0.7,
  },
  disabledRow: {
    opacity: 0.55,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 10,
    paddingHorizontal: 4,
  },
});
