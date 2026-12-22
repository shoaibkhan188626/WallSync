import React, { memo, useState } from 'react';
import { View, Image, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Heart } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { IMAGE_HEADERS } from '../../utils/constants';
import { AppText } from './AppText';

function WallpaperCardComponent({
  wallpaper,
  onPress,
  onLongPress,
  isFavorite = false,
  onToggleFavorite,
  aspectRatio = 0.62,
  style,
}) {
  const { theme } = useTheme();
  const { source, metadata } = wallpaper;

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
      onLongPress={
        onLongPress ? () => onLongPress(wallpaper) : undefined
      }
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${metadata.title || 'Wallpaper'}${source.photographer ? ` by ${source.photographer}` : ''}${source.provider ? `, ${source.provider}` : ''}`}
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
      <Image
        source={{ uri: imageUri, headers: IMAGE_HEADERS }}
        resizeMode="cover"
        resizeMethod="resize"
        fadeDuration={0}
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
          <ActivityIndicator size="small" color="rgba(244, 245, 248, 0.7)" />
        </View>
      )}

      <View style={styles.topRow}>
        <View
          style={[
            styles.providerBadge,
            {
              backgroundColor: 'rgba(9, 11, 16, 0.58)',
              borderColor: 'rgba(255, 255, 255, 0.14)',
              borderRadius: theme.radius.full,
            },
          ]}
        >
          <AppText
            variant="label"
            color="#F4F5F8"
            style={styles.providerText}
            numberOfLines={1}
          >
            {(source.provider || 'Wallpaper').toUpperCase()}
          </AppText>
        </View>

        {onToggleFavorite && (
          <Pressable
            onPress={() => onToggleFavorite(wallpaper.id)}
            hitSlop={8}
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
              size={14}
              color={isFavorite ? theme.colors.danger : '#F4F5F8'}
              fill={isFavorite ? theme.colors.danger : 'transparent'}
              strokeWidth={2.1}
            />
          </Pressable>
        )}
      </View>

      <View
        style={[
          styles.footer,
          {
            backgroundColor: 'rgba(9, 11, 16, 0.64)',
            borderTopColor: 'rgba(255, 255, 255, 0.10)',
          },
        ]}
      >
        <AppText
          variant="caption"
          weight="semibold"
          color="#F4F5F8"
          numberOfLines={1}
        >
          {metadata.title}
        </AppText>
        <AppText
          variant="label"
          color="rgba(244, 245, 248, 0.72)"
          numberOfLines={1}
          style={styles.photographer}
        >
          {source.photographer}
        </AppText>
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
    justifyContent: 'space-between',
    padding: 10,
  },
  providerBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
  },
  providerText: {
    fontSize: 12,
    letterSpacing: 0.8,
  },
  favoriteBtn: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  footer: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  photographer: {
    fontSize: 12,
    marginTop: 2,
    fontWeight: '400',
  },
});
