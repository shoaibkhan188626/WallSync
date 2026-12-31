import React, { memo, useState } from 'react';
import { View, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Heart } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { CachedImage } from './CachedImage';
import {
  WALLPAPER_CATEGORIES,
  WALLPAPER_PROVIDERS,
} from '../../utils/constants';
import { AppText } from './AppText';

function WallpaperCardComponent({
  wallpaper,
  onPress,
  onLongPress,
  isFavorite = false,
  onToggleFavorite,
  showCategoryBadge = true,
  aspectRatio = 0.62,
  style,
}) {
  const { theme } = useTheme();
  const { source, metadata } = wallpaper;
  // Text/icons sit on the photo, so they use the overlay token
  // (light in both themes), never the surface text colour.
  const overlayText = theme.colors.overlayText;
  const categoryId = metadata.categories?.[0] || metadata.category;
  const categoryLabel = categoryId
    ? WALLPAPER_CATEGORIES.find(c => c.id === categoryId)?.label ||
      String(categoryId)
    : null;
  const providerLabel = source.provider
    ? WALLPAPER_PROVIDERS.find(p => p.id === source.provider)?.label ||
      String(source.provider)
    : null;

  // Some provider preview URLs fail even though the original loads (e.g.
  // Openverse's thumbnail proxy returning HTTP 424 for Wikimedia items).
  // Fall back to the original once on preview error. The fallback is keyed
  // by wallpaper id + preview URL so a recycled card showing a different
  // wallpaper starts from its preview again instead of a stale URI.
  const previewKey = `${wallpaper.id}|${source.previewUrl}`;
  const [fallbackKey, setFallbackKey] = useState(null);
  // Loading placeholder keyed like the fallback: slow provider
  // previews (ARTIC IIIF on-device) rendered as blank cards.
  const [loadedKey, setLoadedKey] = useState(null);
  const imageLoaded = loadedKey === previewKey;
  const imageUri =
    fallbackKey === previewKey && source.originalUrl
      ? source.originalUrl
      : source.previewUrl;

  return (
    <Pressable
      onPress={() => onPress?.(wallpaper)}
      // Long-press opens the wallpaper action sheet (grid screens
      // pass onLongPress; the Details similar rail does not). Tap
      // behaviour is unchanged. No haptic: the codebase has no
      // Vibration precedent and the manifest declares no VIBRATE
      // permission.
      onLongPress={onLongPress ? () => onLongPress(wallpaper) : undefined}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${metadata.title || 'Wallpaper'}${
        source.photographer ? ` by ${source.photographer}` : ''
      }${source.provider ? `, ${source.provider}` : ''}`}
      accessibilityHint={
        onLongPress ? 'Long press for wallpaper options' : undefined
      }
      accessibilityActions={
        onLongPress
          ? [{ name: 'longpress', label: 'Wallpaper options' }]
          : undefined
      }
      onAccessibilityAction={
        onLongPress
          ? event => {
              if (event.nativeEvent.actionName === 'longpress') {
                onLongPress(wallpaper);
              }
            }
          : undefined
      }
      style={({ pressed }) => [
        styles.container,
        {
          aspectRatio,
          backgroundColor:
            metadata.dominantColor || theme.colors.surfaceElevated,
          borderColor: theme.colors.glassBorder,
          borderRadius: theme.radius.lg,
        },
        pressed && styles.pressed,
        style,
      ]}
    >
      {/* resizeMethod="resize" decodes at the card's real pixel size
          (~520x840 on a 1080-wide phone) instead of Fresco's default
          scale path, and fadeDuration 0 drops the default 300ms
          fade that left recycled cards looking soft/washed while
          scrolling. Headers match Details (see IMAGE_HEADERS). */}
      <CachedImage
        source={{ uri: imageUri }}
        priority="high"
        resizeMode="cover"
        onLoad={() => setLoadedKey(previewKey)}
        onError={() => {
          if (
            imageUri !== source.originalUrl &&
            source.originalUrl &&
            source.originalUrl !== source.previewUrl
          ) {
            setFallbackKey(previewKey);
          } else {
            // No fallback left: stop the placeholder spinning.
            setLoadedKey(previewKey);
          }
        }}
        style={StyleSheet.absoluteFill}
      />
      {!imageLoaded && (
        <View
          style={[StyleSheet.absoluteFill, styles.loadingPlaceholder]}
          accessibilityLabel="Loading wallpaper preview"
        >
          <ActivityIndicator
            size="small"
            color={theme.colors.overlayTextMuted ?? 'rgba(244, 245, 248, 0.72)'}
          />
        </View>
      )}

      {/* Category/provider badges live in the footer below. */}
      <View style={styles.topRow}>
        {onToggleFavorite && (
          <Pressable
            onPress={() => onToggleFavorite(wallpaper.id)}
            // 36dp visual + 6dp hitSlop each side = 48dp target.
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={
              isFavorite ? 'Remove from favourites' : 'Add to favourites'
            }
            style={[
              styles.favoriteBtn,
              {
                backgroundColor: 'rgba(9, 11, 16, 0.58)',
                borderColor: 'rgba(255, 255, 255, 0.14)',
                borderRadius: theme.radius.full,
              },
            ]}
          >
            <Heart
              size={16}
              color={isFavorite ? theme.colors.danger : overlayText}
              fill={isFavorite ? theme.colors.danger : 'transparent'}
              strokeWidth={2.1}
            />
          </Pressable>
        )}
      </View>

      {/* Title over a soft scrim, no footer bar and no
          photographer line (photographer/provider remain in the
          accessibility label and on Details). No linear-gradient
          library is available, so the scrim is three stacked
          translucent bands that darken towards the bottom.
          Cumulative alpha is ~72% (1-(1-.28)(1-.32)(1-.42))
          across the WHOLE title bounding box: the darkest band
          starts at 35% of the footer, above the title top at
          both 1x font (title top = 50% of footer) and 2x font
          scaling (title top = 37.5%), so even the weakest point
          (top of the text) keeps the overlayText token above
          4.5:1 over a pure-white wallpaper. */}
      <View pointerEvents="none" style={styles.footer}>
        <View style={[styles.scrimBand, styles.scrimTop]} />
        <View style={[styles.scrimBand, styles.scrimMiddle]} />
        <View style={[styles.scrimBand, styles.scrimBottom]} />
        <AppText
          variant="caption"
          weight="semibold"
          color={overlayText}
          numberOfLines={1}
        >
          {metadata.title || 'Wallpaper'}
        </AppText>
        {(showCategoryBadge && categoryLabel) || providerLabel ? (
          <View style={styles.badgeRow}>
            {showCategoryBadge && categoryLabel ? (
              <View style={styles.badge}>
                <AppText variant="label" color={overlayText}>
                  {categoryLabel}
                </AppText>
              </View>
            ) : null}
            {providerLabel ? (
              <View style={styles.badge}>
                <AppText variant="label" color={overlayText}>
                  {providerLabel}
                </AppText>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export const WallpaperCard = memo(WallpaperCardComponent);

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'space-between',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
  loadingPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    padding: 10,
    // Keeps the title scrim at the bottom even when the card has
    // no favourite button.
    minHeight: 56,
  },
  favoriteBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  footer: {
    paddingHorizontal: 10,
    paddingTop: 30,
    paddingBottom: 10,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  badge: {
    backgroundColor: 'rgba(9, 11, 16, 0.58)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scrimBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  scrimTop: {
    top: 0,
    backgroundColor: 'rgba(9, 11, 16, 0.28)',
  },
  scrimMiddle: {
    top: '18%',
    backgroundColor: 'rgba(9, 11, 16, 0.32)',
  },
  scrimBottom: {
    top: '35%',
    backgroundColor: 'rgba(9, 11, 16, 0.42)',
  },
});
