import React from 'react';
import { View, Image, Animated } from 'react-native';
import { Heart } from 'lucide-react-native';
import Svg, {
  Defs,
  RadialGradient,
  LinearGradient,
  Stop,
  Rect,
} from 'react-native-svg';
import { LockScreenPreview } from './LockScreenPreview';
import { IMAGE_HEADERS } from '../../../utils/constants';
import { detailsStyles as styles } from './detailsStyles';

/**
 * Full-screen wallpaper canvas: pinch/pan surface (panHandlers from
 * useZoomPan), preview + full-resolution image layers, double-tap
 * heart burst, customization overlays, lock/home preview and the
 * top scrim. Purely presentational — all state lives in the screen
 * and its hooks.
 */
export function WallpaperViewer({
  panResponder,
  imageDimensions,
  contentFadeAnim,
  translateXAnim,
  translateYAnim,
  scaleAnim,
  source,
  edits,
  fullLoaded,
  fullFailed,
  previewLoaded,
  previewFailed,
  setFullLoaded,
  setFullFailed,
  setPreviewLoaded,
  setPreviewFailed,
  showStatus,
  heartOpacityAnim,
  heartScaleAnim,
  liked,
  theme,
  previewMode,
  insets,
  hudOpacity,
  screenWidth,
  screenHeight,
}) {
  return (
    <>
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
          color={
            liked
              ? theme.colors.danger
              : theme.colors.overlayText
          }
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
    </>
  );
}
