import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  Linking,
  useWindowDimensions,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ArrowLeft,
  Heart,
  FolderPlus,
  Wallpaper,
  ShieldCheck,
  Maximize2,
  Smartphone,
  Lock,
  Layers,
  X,
  RotateCcw,
  Check,
  AlertCircle,
  ZoomIn,
  Download,
  SlidersHorizontal,
  ExternalLink,
  Share2,
  Eye,
  Home,
  Info,
} from 'lucide-react-native';
import Svg, {
  Defs,
  RadialGradient,
  LinearGradient,
  Stop,
  Rect,
} from 'react-native-svg';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import {
  applyWallpaperFromUri,
  saveWallpaperToGallery,
  WALLPAPER_TARGETS,
} from '../../../services/wallpaperService';
import {
  DEFAULT_EDITS,
  describeEdits,
  hasEdits,
  normalizeEdits,
} from '../../../utils/customization';
import { CollectionPickerModal } from '../../collections/components/CollectionPickerModal';
import { SimilarWallpapersRail } from '../components/SimilarWallpapersRail';
import { LockScreenPreview } from '../components/LockScreenPreview';
import { nextPreviewMode } from '../../../utils/lockPreview';
import {
  loadHistory,
  recordApply,
  syncRotationHistory,
} from '../../../services/historyService';
import { getAutomationStatus } from '../../../services/automationService';
import { loadVaultManifest } from '../../../services/vaultService';
import { IMAGE_HEADERS } from '../../../utils/constants';
import { knownDimensions, resolveHdBadge } from '../../../utils/hdBadge';
import { buildWallpaperInfo } from '../../../utils/wallpaperInfo';
import { formatBytes } from '../../../utils/vault';
import { buildAttribution } from '../../../utils/attribution';
import { photographerFromWallpaper } from '../../../utils/photographer';
import {
  DOUBLE_TAP_WINDOW_MS,
  buildDetailsListContext,
  normalizeDetailsListContext,
  resolveDetailsSwipe,
  resolveNeighbourIndex,
  resolveTap,
} from '../../../utils/detailsSwipe';
import { PhotographerLink } from '../../photographer/components/PhotographerLink';
import { shareWallpaper } from '../../../services/shareService';
import {
  GlassCard,
  IconButton,
  AppButton,
  AppText,
  Divider,
  SliderControl,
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

const ZOOM_HINT_STORAGE_KEY = 'wallsync:detailsZoomHintSeen';
const MIN_SCALE = 1;
const MAX_SCALE = 4;
function getTouchDistance(touches) {
  if (!touches || touches.length < 2) {
    return 0;
  }
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
}

export function WallpaperDetailsScreen({ route, navigation }) {
  // Swipe next/previous swaps the wallpaper in place; route params
  // only seed the first one (plus the loaded-list context the user
  // came from, when the entry point supplied it).
  const [wallpaper, setWallpaper] = useState(route.params.wallpaper);
  const [listContext, setListContext] = useState(() =>
    normalizeDetailsListContext(route.params?.listContext, route.params.wallpaper),
  );
  const { theme, isDark } = useTheme();
  const { isFavorite, toggleFavorite, isReady, favoriteIds, collections } =
    useFavorites();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [statusMessage, setStatusMessage] = useState('');
  const [statusTone, setStatusTone] = useState('primary');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [applySheetVisible, setApplySheetVisible] = useState(false);
  const [applying, setApplying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [studioVisible, setStudioVisible] = useState(false);
  const [attributionVisible, setAttributionVisible] = useState(false);
  // openInfo: long-press action sheet's Info action lands here with
  // the info sheet already open.
  const [infoVisible, setInfoVisible] = useState(
    route.params?.openInfo === true,
  );
  const [infoHistory, setInfoHistory] = useState([]);
  const [infoVaultManifest, setInfoVaultManifest] = useState({});
  const [edits, setEdits] = useState(DEFAULT_EDITS);
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  // Phase D: 'off' | 'lock' | 'home' preview overlay. Purely visual;
  // never feeds apply/download/crop state.
  const [previewMode, setPreviewMode] = useState('off');
  const [isZoomed, setIsZoomed] = useState(false);
  const [showZoomHint, setShowZoomHint] = useState(false);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef(null);
  const tapTimerRef = useRef(null);
  // Latest tap/swipe handlers for the once-created PanResponder:
  // its closures would otherwise freeze the first wallpaper/index.
  const gestureHandlersRef = useRef({});
  const contentFadeAnim = useRef(new Animated.Value(1)).current;
  const heartScaleAnim = useRef(new Animated.Value(0.6)).current;
  const heartOpacityAnim = useRef(new Animated.Value(0)).current;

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

  const dismissZoomHint = useCallback(() => {
    setShowZoomHint(false);
    AsyncStorage.setItem(ZOOM_HINT_STORAGE_KEY, '1').catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(ZOOM_HINT_STORAGE_KEY)
      .then(seen => {
        if (!cancelled && !seen) {
          setShowZoomHint(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
      }
    };
  }, []);

  const showStatus = useCallback(
    (message, tone = 'primary', autoDismiss = true) => {
      setStatusTone(tone);
      setStatusMessage(message);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      Animated.timing(toastOpacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
      if (autoDismiss) {
        toastTimerRef.current = setTimeout(() => {
          Animated.timing(toastOpacity, {
            toValue: 0,
            duration: 220,
            useNativeDriver: true,
          }).start(() => setStatusMessage(''));
        }, 3500);
      }
    },
    [toastOpacity],
  );

  const resetZoom = () => {
    dismissZoomHint();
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

  const triggerHeartBurst = () => {
    heartScaleAnim.setValue(0.6);
    heartOpacityAnim.setValue(1);
    Animated.parallel([
      Animated.spring(heartScaleAnim, {
        toValue: 1.15,
        friction: 5,
        tension: 140,
        useNativeDriver: true,
      }),
      Animated.timing(heartOpacityAnim, {
        toValue: 0,
        duration: 650,
        delay: 180,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handleDoubleTapFavourite = () => {
    if (!isReady) {
      return;
    }
    const wasLiked = isFavorite(wallpaper.id);
    toggleFavorite(wallpaper);
    triggerHeartBurst();
    // Same copy as the long-press action sheet.
    showStatus(
      wasLiked ? 'Removed from favourites.' : 'Added to favourites.',
      'success',
    );
  };

  // Per-wallpaper state reset on swipe swap: HD layers, edits,
  // preview mode and every sheet start clean for the new wallpaper.
  const resetForWallpaper = nextWallpaper => {
    setWallpaper(nextWallpaper);
    setFullLoaded(false);
    setFullFailed(false);
    setPreviewLoaded(false);
    setPreviewFailed(false);
    setEdits(DEFAULT_EDITS);
    setPreviewMode('off');
    setInfoVisible(false);
    setAttributionVisible(false);
    setApplySheetVisible(false);
    setStudioVisible(false);
    setPickerVisible(false);
    setHudVisible(true);
    hudOpacity.setValue(1);
    const g = gestureStateRef.current;
    g.scale = 1;
    g.baseScale = 1;
    g.offsetX = 0;
    g.offsetY = 0;
    g.lastTapTime = 0;
    setIsZoomed(false);
    scaleAnim.setValue(1);
    translateYAnim.setValue(0);
  };

  const bounceCanvas = direction => {
    Animated.sequence([
      Animated.timing(translateXAnim, {
        toValue: direction === 'next' ? -28 : 28,
        duration: 110,
        useNativeDriver: true,
      }),
      Animated.spring(translateXAnim, {
        toValue: 0,
        friction: 6,
        tension: 140,
        useNativeDriver: true,
      }),
    ]).start();
    translateYAnim.setValue(0);
  };

  const goToNeighbour = direction => {
    // Never swap mid-apply/download/share: the in-flight result
    // and its status belong to the wallpaper on screen.
    if (applying || downloading || sharing) {
      return;
    }
    if (!listContext || listContext.items.length < 2) {
      bounceCanvas(direction);
      showStatus('Open from a list to swipe between wallpapers.');
      return;
    }
    const result = resolveNeighbourIndex(
      listContext.index,
      direction,
      listContext.items.length,
    );
    if (!result.moved) {
      // Honest end of the loaded list; no wrap-around, and Details
      // does not paginate the source feed behind the user's back.
      bounceCanvas(direction);
      showStatus(
        direction === 'next'
          ? 'Last wallpaper in this list.'
          : 'First wallpaper in this list.',
      );
      return;
    }
    const nextWallpaper = listContext.items[result.index];
    setListContext({ ...listContext, index: result.index });
    resetForWallpaper(nextWallpaper);
    // Incoming slide/fade from the swipe direction.
    translateXAnim.setValue(direction === 'next' ? 56 : -56);
    contentFadeAnim.setValue(0.35);
    Animated.parallel([
      Animated.spring(translateXAnim, {
        toValue: 0,
        friction: 8,
        tension: 140,
        useNativeDriver: true,
      }),
      Animated.timing(contentFadeAnim, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handleSwipe = action => {
    if (action === 'close') {
      if (applying || downloading || sharing) {
        return;
      }
      navigation.goBack();
      return;
    }
    goToNeighbour(action);
  };

  const handleTap = () => {
    const now = Date.now();
    const g = gestureStateRef.current;
    const action = resolveTap({
      now,
      lastTapAt: g.lastTapTime,
      scale: g.scale,
    });

    if (action === 'single') {
      g.lastTapTime = now;
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
      }
      // Delay the HUD toggle by the double-tap window so a second
      // tap can cancel it instead of toggling then favouriting.
      tapTimerRef.current = setTimeout(() => {
        g.lastTapTime = 0;
        toggleHud();
      }, DOUBLE_TAP_WINDOW_MS);
      return;
    }

    if (tapTimerRef.current) {
      clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }
    g.lastTapTime = 0;
    dismissZoomHint();
    if (action === 'double-reset-zoom') {
      animateToTransform(1, 0, 0);
    } else {
      handleDoubleTapFavourite();
    }
  };

  // Refresh the ref after every render so the PanResponder always
  // acts on the current wallpaper/index/favourite state.
  useEffect(() => {
    gestureHandlersRef.current = { handleTap, handleSwipe };
  });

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
          dismissZoomHint();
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
        } else if (!g.isPinching && g.scale <= 1.02) {
          // Unzoomed drag-follow, damped: horizontal for
          // next/previous, downward for close. Touches starting on
          // the bottom sheet or similar rail never reach this
          // canvas responder, so their scrolling cannot trigger a
          // wallpaper swipe; dominance thresholds on release do
          // the rest.
          const horizontalDominant = Math.abs(gesture.dx) >= Math.abs(gesture.dy);
          translateXAnim.setValue(
            horizontalDominant ? clampOffset(gesture.dx * 0.35, 72) : 0,
          );
          translateYAnim.setValue(
            !horizontalDominant && gesture.dy > 0
              ? clampOffset(gesture.dy * 0.35, 72)
              : 0,
          );
        }
      },

      onPanResponderRelease: (_, gesture) => {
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
          gestureHandlersRef.current.handleTap?.();
          return;
        }

        if (!wasPinching && g.scale <= 1.02) {
          const action = resolveDetailsSwipe({
            dx: gesture.dx,
            dy: gesture.dy,
            vx: gesture.vx,
            vy: gesture.vy,
            scale: g.scale,
          });
          if (action !== 'none') {
            gestureHandlersRef.current.handleSwipe?.(action);
            return;
          }
          // Sub-threshold drag: spring the canvas back.
          Animated.parallel([
            Animated.spring(translateXAnim, {
              toValue: 0,
              friction: 7,
              tension: 140,
              useNativeDriver: true,
            }),
            Animated.spring(translateYAnim, {
              toValue: 0,
              friction: 7,
              tension: 140,
              useNativeDriver: true,
            }),
          ]).start();
        }
      },
    }),
  ).current;

  useEffect(() => {
    if (!infoVisible) {
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const [manifest, entries] = await Promise.all([
        loadVaultManifest().catch(() => ({})),
        (async () => {
          const status = await getAutomationStatus().catch(() => null);
          const synced = status
            ? await syncRotationHistory(status).catch(() => null)
            : null;
          return synced || loadHistory().catch(() => []);
        })(),
      ]);
      if (!cancelled) {
        setInfoVaultManifest(manifest);
        setInfoHistory(entries);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [infoVisible]);

  const liked = isFavorite(wallpaper.id);
  const { source, license, metadata } = wallpaper;
  const attribution = buildAttribution(wallpaper);
  const hdBadge = resolveHdBadge({
    source,
    metadata,
    fullLoaded,
    fullFailed,
  });
  const dimensions = knownDimensions(metadata);
  const wallpaperInfo = buildWallpaperInfo(wallpaper, {
    favoriteIds,
    collections,
    vaultManifest: infoVaultManifest,
    historyEntries: infoHistory,
  });
  const primaryIconColor = isDark ? '#090B10' : '#FFFFFF';
  // Null for legacy items without photographerInfo: name renders
  // plain, never as a fake link (see utils/photographer).
  const photographer = photographerFromWallpaper(wallpaper);
  const openPhotographer = target => {
    setInfoVisible(false);
    // push so Back from the profile returns to this Details, and a
    // wallpaper opened from the profile stacks a fresh Details.
    navigation.push('Photographer', { photographer: target });
  };

  const currentCrop = () => {
    const g = gestureStateRef.current;
    return {
      scale: g.scale,
      offsetX: screenWidth ? g.offsetX / screenWidth : 0,
      offsetY: screenHeight ? g.offsetY / screenHeight : 0,
    };
  };

  const handleApplyTarget = async (targetKey, targetLabel) => {
    setApplySheetVisible(false);
    setApplying(true);
    showStatus(`Applying to ${targetLabel}...`, 'primary', false);

    try {
      const targetUri = source.originalUrl || source.previewUrl;
      const crop = currentCrop();
      await applyWallpaperFromUri(targetUri, targetKey, crop, edits);
      // Phase A history: fire-and-forget, never block the apply result.
      recordApply({
        wallpaper,
        target: targetKey,
        crop,
        edits,
        origin: 'manual',
      }).catch(() => {});
      showStatus(`Applied to ${targetLabel}.`, 'success');
    } catch (error) {
      showStatus(error?.message || 'Failed to apply wallpaper.', 'danger');
    } finally {
      setApplying(false);
    }
  };

  // Phase 6: save to Pictures/WallSync. Unedited saves keep the original
  // bytes; with studio edits the framed, edited render is saved instead.
  const handleDownload = async () => {
    setDownloading(true);
    showStatus('Saving to gallery...', 'primary', false);
    try {
      const targetUri = source.originalUrl || source.previewUrl;
      await saveWallpaperToGallery(targetUri, {
        title: metadata.title,
        provider: source.provider,
        crop: currentCrop(),
        edits,
      });
      showStatus(
        hasEdits(edits)
          ? 'Edited copy saved to Pictures/WallSync.'
          : 'Saved to Pictures/WallSync.',
        'success',
      );
    } catch (error) {
      showStatus(error?.message || 'Failed to save wallpaper.', 'danger');
    } finally {
      setDownloading(false);
    }
  };

  // Phase C share-out: image + attribution text (native FileProvider
  // share, text+link fallback inside the service). Attribution is
  // always attached — a licence condition for CC BY items.
  const handleShare = async () => {
    setSharing(true);
    try {
      await shareWallpaper(wallpaper);
    } catch (error) {
      showStatus(error?.message || 'Could not share this wallpaper.', 'danger');
    } finally {
      setSharing(false);
    }
  };

  const updateEdit = (key, value) =>
    setEdits(prev => normalizeEdits({ ...prev, [key]: value }));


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
            opacity: contentFadeAnim,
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
            source={{ uri: source.previewUrl, headers: IMAGE_HEADERS }}
            resizeMode="cover"
            resizeMethod="resize"
            fadeDuration={0}
            blurRadius={edits.blur}
            onLoad={() => setPreviewLoaded(true)}
            onError={() => {
              // A failed preview is not user-facing on its own: the
              // original layer underneath still renders (some provider
              // preview URLs fail while the original loads). Only surface
              // a message when there is no other layer left to show.
              setPreviewFailed(true);
              const hasDistinctOriginal =
                Boolean(source.originalUrl) &&
                source.originalUrl !== source.previewUrl;
              if (!hasDistinctOriginal || fullFailed) {
                showStatus(
                  'Could not load this wallpaper preview.',
                  'danger',
                );
              }
            }}
            style={imageDimensions}
          />
        )}

        {Boolean(source.originalUrl) && source.originalUrl !== source.previewUrl && !fullFailed && (
          <Image
            source={{ uri: source.originalUrl, headers: IMAGE_HEADERS }}
            resizeMode="cover"
            resizeMethod="resize"
            fadeDuration={0}
            blurRadius={edits.blur}
            onLoad={() => setFullLoaded(true)}
            onError={() => {
              setFullFailed(true);
              // Mirror of the preview handler: only complain when the
              // preview layer is not already showing the wallpaper.
              if (!previewLoaded && (previewFailed || !source.previewUrl)) {
                showStatus(
                  'Could not load this wallpaper preview.',
                  'danger',
                );
              }
            }}
            style={[imageDimensions, { opacity: fullLoaded ? 1 : 0 }]}
          />
        )}
      </Animated.View>

      {/* Double-tap favourite burst. Always mounted, opacity-driven,
          never blocks touches. Filled when the toggle added the
          favourite, outline when it removed it. */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.heartBurst,
          {
            opacity: heartOpacityAnim,
            transform: [{ scale: heartScaleAnim }],
          },
        ]}
      >
        <Heart
          size={84}
          color={liked ? theme.colors.danger : '#F4F5F8'}
          fill={liked ? theme.colors.danger : 'transparent'}
        />
      </Animated.View>

      {/* Customization preview overlays (Phase 5). Dim and vignette match
          the native render closely; contrast is approximated with a wash
          overlay and blur via Image blurRadius — the applied/saved render
          is computed natively and is exact. */}
      {edits.dim > 0 && (
        <View
          pointerEvents="none"
          style={[imageDimensions, { backgroundColor: '#000', opacity: edits.dim }]}
        />
      )}
      {edits.contrast !== 1 && (
        <View
          pointerEvents="none"
          style={[
            imageDimensions,
            edits.contrast > 1
              ? { backgroundColor: '#000', opacity: (edits.contrast - 1) * 0.22 }
              : { backgroundColor: '#FFF', opacity: (1 - edits.contrast) * 0.3 },
          ]}
        />
      )}
      {edits.vignette > 0 && (
        <Svg
          pointerEvents="none"
          width={screenWidth}
          height={screenHeight}
          style={imageDimensions}
        >
          <Defs>
            <RadialGradient id="wallsyncVignette" cx="50%" cy="50%" rx="75%" ry="75%">
              <Stop offset="55%" stopColor="#000" stopOpacity="0" />
              <Stop offset="100%" stopColor="#000" stopOpacity={String(edits.vignette)} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width={screenWidth} height={screenHeight} fill="url(#wallsyncVignette)" />
        </Svg>
      )}

      {/* Phase D lock/home preview: above canvas + edits, below HUD,
          pointer-transparent so pinch/pan keeps working. */}
      <LockScreenPreview mode={previewMode} insets={insets} />

      {/* Top gradient scrim only. The old full-screen rgba(0,0,0,0.25)
          wash dulled the whole wallpaper whenever the HUD was up —
          the image itself was fine, it was being viewed through a
          permanent grey veil. Text legibility does not need it: the
          top-bar buttons/HD pill carry their own dark glass, the
          toast/zoom hint have solid backgrounds, and the bottom
          sheet is an opaque glass card. A short top gradient keeps
          the status-bar area readable over bright skies without
          touching the rest of the image. Fades with the HUD; off in
          preview so the mock lock screen is judged at real
          brightness. */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: screenWidth,
          height: insets.top + 120,
          opacity: previewMode === 'off' ? hudOpacity : 0,
        }}
      >
        <Svg width={screenWidth} height={insets.top + 120}>
          <Defs>
            <LinearGradient id="wallsyncTopScrim" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#000" stopOpacity="0.38" />
              <Stop offset="1" stopColor="#000" stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Rect
            x="0"
            y="0"
            width={screenWidth}
            height={insets.top + 120}
            fill="url(#wallsyncTopScrim)"
          />
        </Svg>
      </Animated.View>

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
        {/* Left column: back, persistent HD badge, zoom reset. The
            badge lives here (not in the right icon row) because its
            loaded state carries the resolution label — in the icon
            row it would overflow narrow screens alongside five
            action buttons. */}
        <View style={styles.topLeftActions}>
          <IconButton
            icon={<ArrowLeft size={20} color="#F4F5F8" />}
            accessibilityLabel="Go back"
            onPress={() => navigation.goBack()}
            style={styles.darkGlassBtn}
          />

          <View
            accessible
            accessibilityLabel={hdBadge.accessibilityLabel}
            style={[
              styles.hdPill,
              hdBadge.state === 'loaded' && styles.hdPillLoaded,
            ]}
          >
            {hdBadge.showSpinner && (
              <ActivityIndicator size="small" color="#F4F5F8" />
            )}
            {hdBadge.showCheck && (
              <Check size={13} color="#090B10" strokeWidth={3} />
            )}
            <AppText
              variant="label"
              color={hdBadge.state === 'loaded' ? '#090B10' : '#F4F5F8'}
              style={{
                marginLeft: hdBadge.showSpinner || hdBadge.showCheck ? 6 : 0,
                fontSize: 12,
              }}
            >
              {hdBadge.label}
            </AppText>
          </View>

          {listContext && listContext.items.length > 1 && (
            <View
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={`Wallpaper ${listContext.index + 1} of ${
                listContext.items.length
              }. Swipe left for next, right for previous, down to close.`}
              accessibilityValue={{
                min: 1,
                max: listContext.items.length,
                now: listContext.index + 1,
              }}
              accessibilityActions={[
                { name: 'increment', label: 'Next wallpaper' },
                { name: 'decrement', label: 'Previous wallpaper' },
              ]}
              onAccessibilityAction={event =>
                goToNeighbour(
                  event.nativeEvent.actionName === 'increment'
                    ? 'next'
                    : 'previous',
                )
              }
              style={styles.hdPill}
            >
              <AppText variant="label" color="#F4F5F8" style={styles.positionPillText}>
                {`${listContext.index + 1} / ${listContext.items.length}`}
              </AppText>
            </View>
          )}

          {isZoomed && (
            <IconButton
              icon={<RotateCcw size={18} color="#F4F5F8" />}
              accessibilityLabel="Reset zoom"
              onPress={resetZoom}
              style={styles.darkGlassBtn}
            />
          )}
        </View>

        <View style={styles.topRightActions}>
          <IconButton
            icon={
              previewMode === 'lock' ? (
                <Lock size={19} color="#F4F5F8" />
              ) : previewMode === 'home' ? (
                <Home size={19} color="#F4F5F8" />
              ) : (
                <Eye size={19} color="#F4F5F8" />
              )
            }
            accessibilityLabel={
              previewMode === 'off'
                ? 'Show lock screen preview'
                : previewMode === 'lock'
                  ? 'Show home screen preview'
                  : 'Hide screen preview'
            }
            accessibilityState={{ selected: previewMode !== 'off' }}
            onPress={() => setPreviewMode(nextPreviewMode)}
            style={styles.darkGlassBtn}
          />
          <IconButton
            icon={<Info size={19} color="#F4F5F8" />}
            accessibilityLabel="Wallpaper info and your history"
            onPress={() => setInfoVisible(true)}
            style={styles.darkGlassBtn}
          />
          <IconButton
            icon={<Share2 size={19} color="#F4F5F8" />}
            accessibilityLabel="Share wallpaper with attribution"
            onPress={handleShare}
            disabled={sharing}
            style={styles.darkGlassBtn}
          />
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
            onPress={() => isReady && toggleFavorite(wallpaper)}
            style={styles.darkGlassBtn}
          />
        </View>
      </Animated.View>

      {Boolean(statusMessage) && (
        <Animated.View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={[
            styles.toast,
            {
              top: insets.top + 132,
              opacity: toastOpacity,
              borderColor:
                statusTone === 'danger'
                  ? theme.colors.danger
                  : statusTone === 'success'
                  ? theme.colors.success
                  : theme.colors.glassBorder,
            },
          ]}
        >
          {statusTone === 'danger' ? (
            <AlertCircle size={17} color={theme.colors.danger} />
          ) : statusTone === 'success' ? (
            <Check size={17} color={theme.colors.success} />
          ) : (
            <ActivityIndicator size="small" color="#F4F5F8" />
          )}
          <AppText
            variant="caption"
            color="#F4F5F8"
            weight="semibold"
            style={{ marginLeft: 8, flex: 1 }}
          >
            {statusMessage}
          </AppText>
        </Animated.View>
      )}

      {showZoomHint && hudVisible && previewMode === 'off' && (
        <Animated.View
          style={[
            styles.zoomHint,
            // Above the compact sheet (sheet + similar rail).
            { bottom: insets.bottom + 372, opacity: hudOpacity },
          ]}
        >
          <ZoomIn size={16} color="#F4F5F8" />
          <AppText variant="caption" color="#F4F5F8" style={{ marginLeft: 8, flex: 1 }}>
            Pinch to zoom · Double-tap to favourite · Swipe for next
          </AppText>
          <Pressable
            onPress={resetZoom}
            accessibilityRole="button"
            accessibilityLabel="Reset zoom"
            style={styles.hintButton}
          >
            <RotateCcw size={14} color="#F4F5F8" />
            <AppText variant="label" color="#F4F5F8" style={{ marginLeft: 4 }}>
              Reset
            </AppText>
          </Pressable>
          <Pressable
            onPress={dismissZoomHint}
            accessibilityRole="button"
            accessibilityLabel="Dismiss zoom hint"
            style={styles.hintButton}
          >
            <AppText variant="label" color="#F4F5F8">
              Got it
            </AppText>
          </Pressable>
        </Animated.View>
      )}

      {/* Bottom Details Sheet (fades out on wallpaper tap) */}
      <Animated.View
        pointerEvents={hudVisible && previewMode === 'off' ? 'box-none' : 'none'}
        style={[
          styles.bottomSheetWrap,
          { opacity: previewMode === 'off' ? hudOpacity : 0 },
        ]}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          // Compact sheet: capped well under half the screen so the
          // wallpaper dominates; on short screens the sheet scrolls
          // within the cap instead of covering the image.
          style={{ maxHeight: screenHeight * 0.64 }}
          contentContainerStyle={[
            styles.sheetScroll,
            {
              paddingBottom: insets.bottom + theme.spacing.sm,
              paddingHorizontal: theme.spacing.sm,
            },
          ]}
        >
          <GlassCard
            variant="surface"
            padding={14}
            radius="xl"
            elevated
            testID="details-sheet"
          >
            <View style={styles.providerRow}>
              <AppText
                variant="label"
                color="primary"
                numberOfLines={1}
                style={{ letterSpacing: 1.1 }}
              >
                {source.provider.toUpperCase()}
              </AppText>
              {dimensions && (
                <AppText variant="label" color="textSecondary" numberOfLines={1}>
                  {dimensions.width} × {dimensions.height}
                </AppText>
              )}
            </View>

            <AppText
              variant="heading"
              numberOfLines={2}
              ellipsizeMode="tail"
              testID="details-title"
              style={{ marginTop: 2 }}
            >
              {metadata.title}
            </AppText>

            <PhotographerLink
              name={source.photographer}
              photographer={photographer}
              onPress={openPhotographer}
              style={{ marginTop: 2 }}
            />

            <View
              style={[
                styles.actionRow,
                { marginTop: theme.spacing.sm, gap: theme.spacing.xs },
              ]}
            >
              <AppButton
                title={applying ? 'Applying...' : 'Apply'}
                variant="primary"
                size="sm"
                loading={applying}
                leftIcon={<Wallpaper size={15} color={primaryIconColor} />}
                onPress={() => setApplySheetVisible(true)}
                style={[styles.primaryAction, styles.compactAction]}
              />
              <AppButton
                title={downloading ? 'Saving...' : 'Download'}
                variant="glass"
                size="sm"
                loading={downloading}
                leftIcon={<Download size={15} color={theme.colors.text} />}
                onPress={handleDownload}
                accessibilityLabel="Download to gallery"
                style={[styles.secondaryAction, styles.compactAction]}
              />
              <AppButton
                title="Customize"
                variant="glass"
                size="sm"
                leftIcon={
                  <SlidersHorizontal size={15} color={theme.colors.text} />
                }
                onPress={() => setStudioVisible(true)}
                accessibilityLabel="Open customization studio"
                style={[styles.customizeAction, styles.compactAction]}
              />
            </View>
            {hasEdits(edits) && (
              <AppText
                variant="caption"
                color="textSecondary"
                style={{ marginTop: theme.spacing.xs }}
              >
                Edits: {describeEdits(edits)} — applied and downloaded copies
                include them; the original is unchanged.
              </AppText>
            )}

            <Divider spacing="sm" />

            {/* Licence + orientation on one compact line; the licence
                half stays the attribution tap target. */}
            <View style={styles.infoGrid}>
              <Pressable
                onPress={() => setAttributionVisible(true)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Licence and attribution: ${license.type}`}
                style={({ pressed }) => [
                  styles.infoItem,
                  styles.licenceItem,
                  pressed && styles.pressedDim,
                ]}
              >
                <ShieldCheck size={15} color={theme.colors.success} />
                <AppText
                  variant="caption"
                  color="text"
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={styles.infoItemText}
                >
                  {`${license.type} · Attribution`}
                </AppText>
              </Pressable>

              <View style={styles.infoItem}>
                <Maximize2 size={15} color={theme.colors.accent} />
                <AppText
                  variant="caption"
                  color="text"
                  numberOfLines={1}
                  style={styles.infoItemText}
                >
                  Portrait • High-Res
                </AppText>
              </View>
            </View>

            {/* Similar rail integrated into the sheet card as a
                compact section: never overlaps the image pinch/pan
                canvas. push (not navigate) so each similar
                wallpaper stacks a fresh Details and Back returns
                here. */}
            <SimilarWallpapersRail
              wallpaper={wallpaper}
              onPress={(item, items) =>
                navigation.push('WallpaperDetails', {
                  wallpaper: item,
                  listContext: buildDetailsListContext(items, item, 'similar'),
                })
              }
              isFavorite={isFavorite}
              onToggleFavorite={item => isReady && toggleFavorite(item)}
            />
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

      <Modal
        visible={attributionVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAttributionVisible(false)}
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
                  LICENCE & ATTRIBUTION
                </AppText>
                <AppText variant="heading" style={styles.sheetTitle}>
                  Credit
                </AppText>
              </View>
              <IconButton
                icon={<X size={18} color={theme.colors.text} />}
                size="sm"
                accessibilityLabel="Close attribution"
                onPress={() => setAttributionVisible(false)}
              />
            </View>

            {attribution.rows.map(row => (
              <View
                key={row.label}
                style={{ marginTop: theme.spacing.sm }}
              >
                <AppText variant="label">{row.label.toUpperCase()}</AppText>
                <AppText variant="caption" color="text" style={styles.sheetTitle}>
                  {row.value}
                </AppText>
              </View>
            ))}

            {attribution.attributionRequired && (
              <AppText
                variant="caption"
                color="textSecondary"
                style={{ marginTop: theme.spacing.md }}
              >
                This licence requires crediting the creator when the
                wallpaper is shared or redistributed.
              </AppText>
            )}

            <View style={{ marginTop: theme.spacing.lg, gap: theme.spacing.xs }}>
              {attribution.licenceUrl && (
                <AppButton
                  title="View licence"
                  variant="glass"
                  leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                  onPress={() =>
                    Linking.openURL(attribution.licenceUrl).catch(
                      () => {},
                    )
                  }
                />
              )}
              {attribution.attributionUrl && (
                <AppButton
                  title="View source"
                  variant="glass"
                  leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                  onPress={() =>
                    Linking.openURL(
                      attribution.attributionUrl,
                    ).catch(() => {})
                  }
                />
              )}
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* Info sheet: everything known about this wallpaper plus your
          history with it. Licence/attribution data comes from the
          same buildAttribution the Credit sheet uses — the button
          below cross-links there instead of duplicating it. */}
      <Modal
        visible={infoVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setInfoVisible(false)}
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
                  WALLPAPER INFO
                </AppText>
                <AppText variant="heading" style={styles.sheetTitle}>
                  About this wallpaper
                </AppText>
              </View>
              <IconButton
                icon={<X size={18} color={theme.colors.text} />}
                size="sm"
                accessibilityLabel="Close wallpaper info"
                onPress={() => setInfoVisible(false)}
              />
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={[styles.infoScroll, { maxHeight: screenHeight * 0.48 }]}
            >
              {wallpaperInfo.rows.map(row => (
                <View key={row.label} style={{ marginTop: theme.spacing.sm }}>
                  <AppText variant="label">{row.label.toUpperCase()}</AppText>
                  <View style={[styles.infoRow, styles.sheetTitle]}>
                    {row.label === 'Dominant colour' &&
                      wallpaperInfo.dominantColor && (
                        <View
                          style={[
                            styles.colorSwatch,
                            {
                              backgroundColor: wallpaperInfo.dominantColor,
                              borderColor: theme.colors.glassBorder,
                            },
                          ]}
                        />
                      )}
                    {row.label === 'Creator' && photographer ? (
                      <PhotographerLink
                        name={row.value}
                        photographer={photographer}
                        onPress={openPhotographer}
                        showIcon={false}
                      />
                    ) : (
                      <AppText variant="caption" color="text" style={{ flex: 1 }}>
                        {row.value}
                      </AppText>
                    )}
                  </View>
                </View>
              ))}

              <Divider spacing="lg" />
              <AppText variant="label" color="primary">
                YOUR HISTORY
              </AppText>

              {wallpaperInfo.history.importedNote && (
                <AppText
                  variant="caption"
                  color="text"
                  style={{ marginTop: theme.spacing.sm }}
                >
                  {wallpaperInfo.history.importedNote}
                </AppText>
              )}

              <AppText
                variant="caption"
                color="text"
                style={{ marginTop: theme.spacing.sm }}
              >
                {wallpaperInfo.history.isFavorite
                  ? 'In your favourites'
                  : 'Not in your favourites'}
              </AppText>

              {wallpaperInfo.history.collectionNames.length > 0 && (
                <AppText
                  variant="caption"
                  color="text"
                  style={{ marginTop: theme.spacing.xs }}
                >
                  {`In collections: ${wallpaperInfo.history.collectionNames.join(', ')}`}
                </AppText>
              )}

              {wallpaperInfo.history.vault && (
                <AppText
                  variant="caption"
                  color="text"
                  style={{ marginTop: theme.spacing.xs }}
                >
                  {wallpaperInfo.history.vault.bytes
                    ? `In your offline vault (${formatBytes(wallpaperInfo.history.vault.bytes)})`
                    : 'In your offline vault'}
                </AppText>
              )}

              {wallpaperInfo.history.applies.length > 0 ? (
                wallpaperInfo.history.applies.map((apply, index) => (
                  <AppText
                    key={`${apply.appliedAt || 'unknown'}-${index}`}
                    variant="caption"
                    color="text"
                    style={{ marginTop: theme.spacing.xs }}
                  >
                    {`Applied${apply.when ? ` ${apply.when}` : ''} · ${apply.targetLabel}${
                      apply.origin === 'rotation' ? ' · Auto-rotation' : ''
                    }`}
                  </AppText>
                ))
              ) : (
                <AppText
                  variant="caption"
                  color="textSecondary"
                  style={{ marginTop: theme.spacing.xs }}
                >
                  {wallpaperInfo.history.emptyMessage}
                </AppText>
              )}
            </ScrollView>

            <View style={{ marginTop: theme.spacing.lg, gap: theme.spacing.xs }}>
              {wallpaperInfo.attribution.attributionUrl && (
                <AppButton
                  title="View source"
                  variant="glass"
                  leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                  onPress={() =>
                    Linking.openURL(
                      wallpaperInfo.attribution.attributionUrl,
                    ).catch(() => {})
                  }
                />
              )}
              {wallpaperInfo.attribution.licenceUrl && (
                <AppButton
                  title="View licence"
                  variant="glass"
                  leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                  onPress={() =>
                    Linking.openURL(wallpaperInfo.attribution.licenceUrl).catch(
                      () => {},
                    )
                  }
                />
              )}
              <AppButton
                title="Licence & attribution"
                variant="glass"
                leftIcon={<ShieldCheck size={16} color={theme.colors.text} />}
                onPress={() => {
                  setInfoVisible(false);
                  setAttributionVisible(true);
                }}
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      <Modal
        visible={studioVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setStudioVisible(false)}
      >
        <View
          style={[
            styles.modalBackdrop,
            styles.studioBackdrop,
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
                  CUSTOMIZATION STUDIO
                </AppText>
                <AppText variant="heading" style={{ marginTop: 2 }}>
                  {describeEdits(edits)}
                </AppText>
              </View>
              <IconButton
                icon={<X size={18} color={theme.colors.text} />}
                size="sm"
                accessibilityLabel="Close customization studio"
                onPress={() => setStudioVisible(false)}
              />
            </View>

            <SliderControl
              label="Dim"
              value={edits.dim}
              min={0}
              max={0.85}
              step={0.01}
              formatValue={v => `${Math.round(v * 100)}%`}
              onChange={v => updateEdit('dim', v)}
            />
            <SliderControl
              label="Vignette"
              value={edits.vignette}
              min={0}
              max={0.85}
              step={0.01}
              formatValue={v => `${Math.round(v * 100)}%`}
              onChange={v => updateEdit('vignette', v)}
            />
            <SliderControl
              label="Contrast"
              value={edits.contrast}
              min={0.5}
              max={1.5}
              step={0.01}
              formatValue={v => `${Math.round(v * 100)}%`}
              onChange={v => updateEdit('contrast', v)}
            />
            <SliderControl
              label="Blur"
              value={edits.blur}
              min={0}
              max={25}
              step={0.5}
              formatValue={v => `${Math.round(v)}`}
              onChange={v => updateEdit('blur', v)}
            />

            <AppText
              variant="caption"
              color="textSecondary"
              style={{ marginTop: theme.spacing.md }}
            >
              Framing: close the studio and pinch / pan the wallpaper, then
              Apply or Download. Preview is approximate; the saved render is
              exact and non-destructive.
            </AppText>

            <View
              style={[
                styles.actionRow,
                { marginTop: theme.spacing.md, gap: theme.spacing.sm },
              ]}
            >
              <AppButton
                title="Reset"
                variant="glass"
                leftIcon={<RotateCcw size={16} color={theme.colors.text} />}
                onPress={() => setEdits(DEFAULT_EDITS)}
                style={styles.secondaryAction}
              />
              <AppButton
                title="Done"
                variant="primary"
                onPress={() => setStudioVisible(false)}
                style={styles.primaryAction}
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      <CollectionPickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        wallpaper={wallpaper}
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
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  topLeftActions: {
    alignItems: 'flex-start',
    gap: 10,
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
  // Filled = the distinct full-resolution original is on screen.
  hdPillLoaded: {
    backgroundColor: '#F4F5F8',
    borderColor: '#F4F5F8',
  },
  infoScroll: {
    maxHeight: 520,
  },
  positionPillText: {
    fontSize: 12,
  },
  heartBurst: {
    position: 'absolute',
    top: '38%',
    alignSelf: 'center',
    zIndex: 20,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  colorSwatch: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1,
    marginRight: 8,
  },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: 'rgba(9, 11, 16, 0.88)',
  },
  zoomHint: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 25,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    backgroundColor: 'rgba(9, 11, 16, 0.72)',
  },
  hintButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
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
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  primaryAction: {
    flex: 1,
  },
  secondaryAction: {
    flex: 1.1,
  },
  customizeAction: {
    flex: 1.25,
  },
  // size="sm" buttons with tighter horizontal padding so all three
  // labels fit one compact row on narrow phones.
  compactAction: {
    paddingHorizontal: 6,
  },
  studioBackdrop: {
    justifyContent: 'flex-end',
    paddingBottom: 16,
  },
  infoGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  infoItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  licenceItem: {
    flex: 1.4,
  },
  infoItemText: {
    flex: 1,
    marginLeft: 6,
  },
  pressedDim: { opacity: 0.7 },
  sheetTitle: { marginTop: 2 },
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
