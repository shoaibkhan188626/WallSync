import React from 'react';
import FastImage from 'react-native-fast-image';
import { cachedImageSource } from '../../services/imageCache';

/**
 * Drop-in replacement for RN <Image> for remote wallpaper
 * imagery: same source/resizeMode/onLoad/onError/style surface
 * the screens already use, backed by FastImage's disk cache
 * with the shared IMAGE_HEADERS applied.
 */
export function CachedImage({
  source,
  resizeMode = 'cover',
  priority = 'normal',
  style,
  onLoad,
  onError,
  blurRadius,
  accessibilityLabel,
  testID,
}) {
  const uri = typeof source === 'string' ? source : source?.uri;
  if (!uri) {
    return null;
  }
  return (
    <FastImage
      source={cachedImageSource(uri, priority)}
      resizeMode={resizeMode}
      style={style}
      onLoad={onLoad}
      onError={onError}
      blurRadius={blurRadius}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    />
  );
}
