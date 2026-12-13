import React, { useRef, useState } from 'react';
import {
  View,
  Image,
  ScrollView,
  StatusBar,
  ActivityIndicator,
  Modal,
  Pressable,
  Animated,
  PanResponder,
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
  X,
  RotateCcw,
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

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const IMAGE_HEADERS = {
  'User-Agent': 'WallSync-Android/1.0 (https://github.com/wallsync; contact@wallsync.app)',
};
function getTouchDistance(touches) {
  if (!touches || touches.length < 2) {
    return 0;
  }
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
}

export function WallpaperDetailsScreen({ route, navigation }) {
  const { wallpaper } = route.params;
  const { theme, isDark } = useTheme();
  const { isFavorite, toggleFavorite } = useFavorites();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [statusMessage, setStatusMessage] = useState('');
  const [statusTone, setStatusTone] = useState('primary');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [applySheetVisible, setApplySheetVisible] = useState(false);
  const [applying, setApplying] = useState(false);
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [isZoomed, setIsZoomed] = useState(false);

  const hudOpacity = useRef(new Animated.Value(1)).current;
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const translateXAnim = useRef(new Animated.Value(0)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;

  const gestureStateRef = useRef({
    scale: 1,
    baseScale: 1,
    initialDistance: 0,
    isPinching: false,
    offsetX: 0,
    offsetY: 0,
    lastPanX: 0,
    lastPanY: 0,
    moved: false,
    lastTapTime: 0,
  });

  const clampOffset = (value, maxAxisOffset) =>
    Math.max(-maxAxisOffset, Math.min(maxAxisOffset, value));

  const animateToTransform = (nextScale, nextX, nextY) => {
    const g = gestureStateRef.current;
    g.scale = nextScale;
    g.offsetX = nextX;
    g.offsetY = nextY;
    setIsZoomed(nextScale > 1.02);

    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: nextScale,
        friction: 7,
        tension: 120,
        useNativeDriver: true,
      }),
      Animated.spring(translateXAnim, {
        toValue: nextX,
        friction: 7,
        tension: 120,
        useNativeDriver: true,
      }),
      Animated.spring(translateYAnim, {
        toValue: nextY,
        friction: 7,
        tension: 120,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const resetZoom = () => {
    animateToTransform(1, 0, 0);
  };

  const toggleHud = () => {
    setHudVisible(prev => {
      const next = !prev;
      Animated.timing(hudOpacity, {
        toValue: next ? 1 : 0,
        duration: 210,
        useNativeDriver: true,
      }).start();
      return next;
    });
  };

  const handleTap = () => {
    const now = Date.now();
    const g = gestureStateRef.current;
    const isDoubleTap = now - g.lastTapTime < 260;
    g.lastTapTime = now;

    if (isDoubleTap) {
      if (g.scale > 1.05) {
        animateToTransform(1, 0, 0);
      } else {
        animateToTransform(2.4, 0, 0);
      }
      return;
    }

    toggleHud();
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > 3 || Math.abs(gesture.dy) > 3,

      onPanResponderGrant: evt => {
        const g = gestureStateRef.current;
        const touches = evt.nativeEvent.touches;
        g.moved = false;
        g.lastPanX = 0;
        g.lastPanY = 0;

        if (touches.length >= 2) {
          g.isPinching = true;
          g.initialDistance = getTouchDistance(touches);
          g.baseScale = g.scale;
        } else {
          g.isPinching = false;
        }
      },

      onPanResponderMove: (evt, gesture) => {
        const g = gestureStateRef.current;
        const touches = evt.nativeEvent.touches;

        if (Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5) {
          g.moved = true;
        }

        if (touches.length >= 2) {
          g.moved = true;
          const currentDistance = getTouchDistance(touches);
          if (!g.isPinching || g.initialDistance <= 0) {
            g.isPinching = true;
            g.initialDistance = currentDistance;
            g.baseScale = g.scale;
            return;
          }

          const rawScale = g.baseScale * (currentDistance / g.initialDistance);
          const clampedScale = Math.max(
            MIN_SCALE,
            Math.min(MAX_SCALE, rawScale),
          );
          g.scale = clampedScale;
          scaleAnim.setValue(clampedScale);
          setIsZoomed(clampedScale > 1.02);
        } else if (!g.isPinching && g.scale > 1.02) {
          const deltaX = gesture.dx - g.lastPanX;
          const deltaY = gesture.dy - g.lastPanY;
          g.lastPanX = gesture.dx;
          g.lastPanY = gesture.dy;

          const maxX = ((g.scale - 1) * screenWidth) / 2;
          const maxY = ((g.scale - 1) * screenHeight) / 2;

          g.offsetX = clampOffset(g.offsetX + deltaX, maxX);
          g.offsetY = clampOffset(g.offsetY + deltaY, maxY);

          translateXAnim.setValue(g.offsetX);
          translateYAnim.setValue(g.offsetY);
        }
      },

      onPanResponderRelease: () => {
        const g = gestureStateRef.current;
        const wasPinching = g.isPinching;
        g.isPinching = false;
        g.initialDistance = 0;

        if (g.scale <= 1.02) {
          if (
            wasPinching ||
            g.offsetX !== 0 ||
            g.offsetY !== 0 ||
            g.scale !== 1
          ) {
            animateToTransform(1, 0, 0);
          }
        } else {
          const maxX = ((g.scale - 1) * screenWidth) / 2;
          const maxY = ((g.scale - 1) * screenHeight) / 2;
          const clampedX = clampOffset(g.offsetX, maxX);
          const clampedY = clampOffset(g.offsetY, maxY);
          if (clampedX !== g.offsetX || clampedY !== g.offsetY) {
            animateToTransform(g.scale, clampedX, clampedY);
          }
        }

        if (!g.moved && !wasPinching) {
          handleTap();
        }
      },
    }),
  ).current;

  const liked = isFavorite(wallpaper.id);
  const { source, license, metadata } = wallpaper;
  const primaryIconColor = isDark ? '#090B10' : '#FFFFFF';

  const handleApplyTarget = async (targetKey, targetLabel) => {
    setApplySheetVisible(false);
    setApplying(true);
    setStatusTone('primary');
    setStatusMessage(`Applying to ${targetLabel}...`);

    try {
      const targetUri = source.originalUrl || source.previewUrl;
      await applyWallpaperFromUri(targetUri, targetKey);
      setStatusTone('success');
      setStatusMessage(`Applied to ${targetLabel}.`);
    } catch (error) {
      setStatusTone('danger');
      setStatusMessage(error?.message || 'Failed to apply wallpaper.');
    } finally {
      setApplying(false);
    }
  };

  const handlePlaceholderAction = label => {
    setStatusTone('primary');
    setStatusMessage(`${label} queued — connects in Phase 5–6.`);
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

      {/* Interactive Zoomable & Pannable Wallpaper Canvas */}
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          imageDimensions,
          {
            transform: [
              { translateX: translateXAnim },
              { translateY: translateYAnim },
              { scale: scaleAnim },
            ],
          },
        ]}
      >
        {Boolean(source.previewUrl) && (
          <Image
            source={{ uri: source.previewUrl,headers:IMAGE_HEADERS }}
            resizeMode="cover"
            onError={e => {
              setStatusTone('danger');
              setStatusMessage(
                `Preview load error: ${e.nativeEvent?.error || 'unknown'}`,
              );
            }}
            style={imageDimensions}
          />
        )}

        {Boolean(source.originalUrl) && !fullFailed && (
          <Image
            source={{ uri: source.originalUrl,headers:IMAGE_HEADERS }}
            resizeMode="cover"
            onLoad={() => setFullLoaded(true)}
            onError={() => setFullFailed(true)}
            style={[imageDimensions, { opacity: fullLoaded ? 1 : 0 }]}
          />
        )}
      </Animated.View>

      {/* Subtle Scrim (fades out when HUD is hidden) */}
      <Animated.View
        pointerEvents="none"
        style={[
          imageDimensions,
          {
            backgroundColor: 'rgba(0, 0, 0, 0.25)',
            opacity: hudOpacity,
          },
        ]}
      />

      {/* Top Bar */}
      <Animated.View
        pointerEvents={hudVisible ? 'box-none' : 'none'}
        style={[
          styles.topBar,
          {
            paddingTop: insets.top + theme.spacing.xs,
            paddingHorizontal: theme.spacing.md,
            opacity: hudOpacity,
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
          {isZoomed && (
            <IconButton
              icon={<RotateCcw size={18} color="#F4F5F8" />}
              accessibilityLabel="Reset zoom"
              onPress={resetZoom}
              style={styles.darkGlassBtn}
            />
          )}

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
      </Animated.View>

      {/* Bottom Details Sheet (fades out on wallpaper tap) */}
      <Animated.View
        pointerEvents={hudVisible ? 'box-none' : 'none'}
        style={[styles.bottomSheetWrap, { opacity: hudOpacity }]}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.sheetScroll,
            {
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
                <AppText variant="caption" color={statusTone}>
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
                title={applying ? 'Applying...' : 'Apply Wallpaper'}
                variant="primary"
                loading={applying}
                leftIcon={<Wallpaper size={17} color={primaryIconColor} />}
                onPress={() => setApplySheetVisible(true)}
                style={styles.primaryAction}
              />
              <IconButton
                icon={<Sliders size={18} color={theme.colors.text} />}
                variant="glass"
                size="lg"
                accessibilityLabel="Customize wallpaper"
                onPress={() =>
                  handlePlaceholderAction('Non-destructive editor')
                }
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
      </Animated.View>

      <Modal
        visible={applySheetVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setApplySheetVisible(false)}
      >
        <View
          style={[
            styles.modalBackdrop,
            { backgroundColor: theme.colors.overlay },
          ]}
        >
          <GlassCard
            variant="surface"
            padding="lg"
            radius="xl"
            elevated
            style={styles.applySheet}
          >
            <View style={styles.sheetHeader}>
              <View>
                <AppText variant="label" color="primary">
                  WALLPAPER MANAGER
                </AppText>
                <AppText variant="heading" style={{ marginTop: 2 }}>
                  Set Wallpaper As
                </AppText>
              </View>
              <IconButton
                icon={<X size={18} color={theme.colors.text} />}
                size="sm"
                accessibilityLabel="Close target selector"
                onPress={() => setApplySheetVisible(false)}
              />
            </View>

            <View
              style={{ marginTop: theme.spacing.md, gap: theme.spacing.xs }}
            >
              {TARGET_OPTIONS.map(({ key, label, description, icon: Icon }) => (
                <Pressable
                  key={key}
                  onPress={() => handleApplyTarget(key, label)}
                  style={({ pressed }) => [
                    styles.targetOption,
                    {
                      backgroundColor: theme.colors.glass,
                      borderColor: theme.colors.glassBorder,
                      borderRadius: theme.radius.lg,
                      padding: theme.spacing.md,
                    },
                    pressed && styles.targetPressed,
                  ]}
                >
                  <View
                    style={[
                      styles.targetIconWrap,
                      {
                        backgroundColor: theme.colors.surfaceElevated,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  >
                    <Icon size={18} color={theme.colors.primary} />
                  </View>
                  <View style={{ flex: 1, marginLeft: theme.spacing.sm }}>
                    <AppText variant="bodyMedium" weight="semibold">
                      {label}
                    </AppText>
                    <AppText variant="caption" style={{ marginTop: 2 }}>
                      {description}
                    </AppText>
                  </View>
                </Pressable>
              ))}
            </View>
          </GlassCard>
        </View>
      </Modal>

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
  bottomSheetWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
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
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  applySheet: {
    width: '100%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  targetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  targetPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
  targetIconWrap: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
