import React, { useEffect, useRef, useState } from 'react';
import { View, StatusBar, Animated, AppState, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../../hooks/useTheme';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { useFavorites } from '../../../hooks/useFavorites';
import { DEFAULT_EDITS, normalizeEdits } from '../../../utils/customization';
import { CollectionPickerModal } from '../../collections/components/CollectionPickerModal';
import { knownDimensions, resolveHdBadge } from '../../../utils/hdBadge';
import { buildAttribution } from '../../../utils/attribution';
import { photographerFromWallpaper } from '../../../utils/photographer';
import {
  normalizeDetailsListContext,
  resolveNeighbourIndex,
} from '../../../utils/detailsSwipe';
import { WallpaperViewer } from '../components/WallpaperViewer';
import { DetailsTopBar } from '../components/DetailsTopBar';
import { StatusToast } from '../components/StatusToast';
import { DetailsBottomSheet } from '../components/DetailsBottomSheet';
import { ApplySheet, AttributionSheet } from '../components/ApplySheet';
import { InfoSheet } from '../components/InfoSheet';
import { detailsStyles as styles } from '../components/detailsStyles';
import { useToast } from '../hooks/useToast';
import { useWallpaperScrollMode } from '../../../hooks/useWallpaperScrollMode';
import { useZoomPan } from '../hooks/useZoomPan';
import { useWallpaperApply } from '../hooks/useWallpaperApply';
import { previewInSystem, editInSystem, getEditedResult } from '../../../services/wallpaperService';
import { useDetailsSheets } from '../hooks/useDetailsSheets';

/**
 * Wallpaper Details composition layer. Gesture engine, toast,
 * apply/download/share and sheet visibility live in hooks/
 * (useZoomPan, useToast, useWallpaperApply, useDetailsSheets);
 * canvas/HUD/sheets live in components/. This screen owns the
 * current wallpaper + list context (swipe next/previous swaps in
 * place), edits, image-layer load state, HUD/preview mode and
 * the neighbour-navigation rules.
 */
export function WallpaperDetailsScreen({ route, navigation }) {
  // Swipe next/previous swaps the wallpaper in place; route params
  // only seed the first one (plus the loaded-list context the user
  // came from, when the entry point supplied it).
  const [wallpaper, setWallpaper] = useState(route.params.wallpaper);
  const [listContext, setListContext] = useState(() =>
    normalizeDetailsListContext(
      route.params?.listContext,
      route.params.wallpaper,
    ),
  );
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const { isFavorite, toggleFavorite, isReady, favoriteIds, collections } =
    useFavorites();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // openInfo: long-press action sheet's Info action lands here with
  // the info sheet already open.
  const { sheets, setSheet, resetSheets, openAttributionFromInfo } =
    useDetailsSheets({ initialInfoVisible: route.params?.openInfo === true });
  const [edits, setEdits] = useState(DEFAULT_EDITS);
  const [editedUri, setEditedUri] = useState(null);
  const [editing, setEditing] = useState(false);
  const editPendingRef = useRef(false);
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  // Phase D: 'off' | 'lock' | 'home' preview overlay. Purely visual;
  // never feeds apply/download/crop state.
  const [previewMode, setPreviewMode] = useState('off');
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [cropZoom, setCropZoom] = useState(1);
  const { scrollMode, toggleScrollMode } = useWallpaperScrollMode();

  const { statusMessage, statusTone, toastOpacity, showStatus } = useToast();
  const contentFadeAnim = useRef(new Animated.Value(1)).current;
  const heartScaleAnim = useRef(new Animated.Value(0.6)).current;
  const heartOpacityAnim = useRef(new Animated.Value(0)).current;
  const hudOpacity = useRef(new Animated.Value(1)).current;

  const toggleHud = () => {
    setHudVisible(prev => {
      const next = !prev;
      if (reducedMotion) {
        hudOpacity.setValue(next ? 1 : 0);
      } else {
        Animated.timing(hudOpacity, {
          toValue: next ? 1 : 0,
          duration: 210,
          useNativeDriver: true,
        }).start();
      }
      return next;
    });
  };

  const hideHud = () => {
    setHudVisible(false);
    if (reducedMotion) {
      hudOpacity.setValue(0);
    } else {
      Animated.timing(hudOpacity, {
        toValue: 0,
        duration: 210,
        useNativeDriver: true,
      }).start();
    }
  };

  const triggerHeartBurst = () => {
    if (reducedMotion) {
      // No burst animation; the status toast confirms instead.
      heartOpacityAnim.setValue(0);
      return;
    }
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

  // Swipe handling needs apply/download/share state defined below;
  // route it through a ref refreshed every render (same pattern
  // the PanResponder itself uses inside useZoomPan).
  const swipeHandlerRef = useRef(null);
  const zoom = useZoomPan({
    screenWidth,
    screenHeight,
    onToggleHud: toggleHud,
    onDoubleTapFavourite: handleDoubleTapFavourite,
    onSwipe: action => swipeHandlerRef.current?.(action),
  });

  const {
    applying,
    downloading,
    sharing,
    handleApplyTarget,
    handleDownload,
    handleShare,
  } = useWallpaperApply({
    wallpaper,
    edits,
    currentCrop: zoom.currentCrop,
    showStatus,
    onApplyStart: () => setSheet('apply', false),
    scrollMode,
    editedUri,
  });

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
  const primaryIconColor = theme.colors.onPrimary;
  // Null for legacy items without photographerInfo: name renders
  // plain, never as a fake link (see utils/photographer).
  const photographer = photographerFromWallpaper(wallpaper);
  const openPhotographer = target => {
    setSheet('info', false);
    // push so Back from the profile returns to this Details, and a
    // wallpaper opened from the profile stacks a fresh Details.
    navigation.push('Photographer', { photographer: target });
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
    setEditedUri(null);
    setCompareOriginal(false);
    setCropZoom(1);
    setPreviewMode('off');
    resetSheets();
    hideHud();
    // Swipe hides the HUD; tap toggles it back on.
    zoom.resetGesture();
  };

  const goToNeighbour = direction => {
    // Never swap mid-apply/download/share: the in-flight result
    // and its status belong to the wallpaper on screen.
    if (applying || downloading || sharing) {
      return;
    }
    if (!listContext || listContext.items.length < 2) {
      zoom.bounceCanvas(direction);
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
      zoom.bounceCanvas(direction);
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
    if (reducedMotion) {
      zoom.translateXAnim.setValue(0);
      contentFadeAnim.setValue(1);
      return;
    }
    // Incoming slide/fade from the swipe direction.
    zoom.translateXAnim.setValue(direction === 'next' ? 56 : -56);
    contentFadeAnim.setValue(0.35);
    Animated.parallel([
      Animated.spring(zoom.translateXAnim, {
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

  swipeHandlerRef.current = action => {
    if (action === 'close') {
      if (applying || downloading || sharing) {
        return;
      }
      navigation.goBack();
      return;
    }
    goToNeighbour(action);
  };

  const handleEditInSystem = async () => {
    if (editing) return;
    setEditing(true);
    try {
      const ok = await editInSystem(
        editedUri || source.originalUrl || source.previewUrl,
        metadata.title,
        source.provider,
      );
      if (!ok) {
        setEditing(false);
        showStatus('No editor app found on this phone.', 'danger');
        return;
      }
      editPendingRef.current = true;
      showStatus('Edit, save, then come back. I will pick it up.', 'primary');
    } catch (error) {
      setEditing(false);
      showStatus(error?.message || 'Could not open an editor.', 'danger');
    }
  };

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active' || !editPendingRef.current) return;
      editPendingRef.current = false;
      setTimeout(async () => {
        try {
          const uri = await getEditedResult();
          if (uri) {
            setEditedUri(uri);
            setFullLoaded(false);
            setFullFailed(false);
            showStatus('Edited image ready. Apply it?', 'success');
            setSheet('apply', true);
          } else {
            showStatus('No edited image found. Original kept.', 'primary');
          }
        } catch (error) {
          showStatus('Could not load the edited image.', 'danger');
        } finally {
          setEditing(false);
        }
      }, 700);
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      <StatusBar hidden translucent backgroundColor="transparent" />

      <WallpaperViewer
        panResponder={zoom.panResponder}
        imageDimensions={imageDimensions}
        contentFadeAnim={contentFadeAnim}
        translateXAnim={zoom.translateXAnim}
        translateYAnim={zoom.translateYAnim}
        scaleAnim={zoom.scaleAnim}
        source={editedUri ? { ...source, originalUrl: editedUri, previewUrl: editedUri } : source}
        edits={compareOriginal ? DEFAULT_EDITS : edits}
        fullLoaded={fullLoaded}
        fullFailed={fullFailed}
        previewLoaded={previewLoaded}
        previewFailed={previewFailed}
        setFullLoaded={setFullLoaded}
        setFullFailed={setFullFailed}
        setPreviewLoaded={setPreviewLoaded}
        setPreviewFailed={setPreviewFailed}
        showStatus={showStatus}
        heartOpacityAnim={heartOpacityAnim}
        heartScaleAnim={heartScaleAnim}
        liked={liked}
        theme={theme}
        previewMode={previewMode}
        insets={insets}
        hudOpacity={hudOpacity}
        screenWidth={screenWidth}
        screenHeight={screenHeight}
      />

      {!sheets.studio && (
        <DetailsTopBar
          hudVisible={hudVisible}
          hudOpacity={hudOpacity}
          insets={insets}
          theme={theme}
          navigation={navigation}
          listContext={listContext}
          goToNeighbour={goToNeighbour}
          liked={liked}
          isReady={isReady}
          toggleFavorite={toggleFavorite}
          wallpaper={wallpaper}
          scrollMode={scrollMode}
          onToggleScrollMode={toggleScrollMode}
        />
      )}

      {!sheets.studio && (
        <StatusToast
          statusMessage={statusMessage}
          statusTone={statusTone}
          toastOpacity={toastOpacity}
          insets={insets}
          theme={theme}
          showZoomHint={zoom.showZoomHint}
          hudVisible={hudVisible}
          previewMode={previewMode}
          hudOpacity={hudOpacity}
          resetZoom={zoom.resetZoom}
          dismissZoomHint={zoom.dismissZoomHint}
        />
      )}

      {!sheets.studio && (
        <DetailsBottomSheet
          hudVisible={hudVisible}
          previewMode={previewMode}
          hudOpacity={hudOpacity}
          screenHeight={screenHeight}
          insets={insets}
          theme={theme}
          source={source}
          dimensions={dimensions}
          metadata={metadata}
          photographer={photographer}
          openPhotographer={openPhotographer}
          applying={applying}
          downloading={downloading}
          primaryIconColor={primaryIconColor}
          setApplySheetVisible={visible => setSheet('apply', visible)}
          handleDownload={handleDownload}
          onEditInSystem={handleEditInSystem}
          editing={editing}
          edits={edits}
          license={license}
          setAttributionVisible={visible => setSheet('attribution', visible)}
          wallpaper={wallpaper}
          navigation={navigation}
          isFavorite={isFavorite}
          isReady={isReady}
          toggleFavorite={toggleFavorite}
          hdBadge={hdBadge}
          isZoomed={zoom.isZoomed}
          resetZoom={zoom.resetZoom}
          setPreviewMode={setPreviewMode}
          onPreviewInSystem={async () => {
            const ok = await previewInSystem(
              source.originalUrl || source.previewUrl,
            ).catch(() => false);
            if (!ok) {
              setPreviewMode('lock');
              showStatus(
                'System preview unavailable, showing lock preview.',
                'primary',
              );
            }
          }}
          setInfoVisible={visible => setSheet('info', visible)}
          handleShare={handleShare}
          sharing={sharing}
          setPickerVisible={visible => setSheet('picker', visible)}
        />
      )}

      <ApplySheet
        applySheetVisible={sheets.apply}
        setApplySheetVisible={visible => setSheet('apply', visible)}
        theme={theme}
        handleApplyTarget={handleApplyTarget}
        scrollMode={scrollMode}
        onToggleScrollMode={toggleScrollMode}
      />

      <AttributionSheet
        attributionVisible={sheets.attribution}
        setAttributionVisible={visible => setSheet('attribution', visible)}
        theme={theme}
        attribution={attribution}
      />

      <InfoSheet
        infoVisible={sheets.info}
        setInfoVisible={visible => setSheet('info', visible)}
        setAttributionVisible={openAttributionFromInfo}
        theme={theme}
        screenHeight={screenHeight}
        wallpaper={wallpaper}
        favoriteIds={favoriteIds}
        collections={collections}
        photographer={photographer}
        openPhotographer={openPhotographer}
      />


      <CollectionPickerModal
        visible={sheets.picker}
        onClose={() => setSheet('picker', false)}
        wallpaper={wallpaper}
      />
    </View>
  );
}
