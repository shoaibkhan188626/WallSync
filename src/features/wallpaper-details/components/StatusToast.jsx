import React from 'react';
import { Animated, ActivityIndicator, Pressable } from 'react-native';
import { Check, AlertCircle, ZoomIn, RotateCcw } from 'lucide-react-native';
import { AppText } from '../../../components';
import { detailsStyles as styles } from './detailsStyles';

/** Status toast (useToast state) + first-run zoom hint. */
export function StatusToast({
  statusMessage,
  statusTone,
  toastOpacity,
  insets,
  theme,
  showZoomHint,
  hudVisible,
  previewMode,
  hudOpacity,
  resetZoom,
  dismissZoomHint,
}) {
  return (
    <>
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
            <ActivityIndicator size="small" color={theme.colors.overlayText} />
          )}
          <AppText
            variant="caption"
            color={theme.colors.overlayText}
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
          <ZoomIn size={16} color={theme.colors.overlayText} />
          <AppText variant="caption" color={theme.colors.overlayText} style={{ marginLeft: 8, flex: 1 }}>
            Pinch to zoom · Double-tap to favourite · Swipe for next
          </AppText>
          <Pressable
            onPress={resetZoom}
            accessibilityRole="button"
            accessibilityLabel="Reset zoom"
            style={styles.hintButton}
          >
            <RotateCcw size={14} color={theme.colors.overlayText} />
            <AppText variant="label" color={theme.colors.overlayText} style={{ marginLeft: 4 }}>
              Reset
            </AppText>
          </Pressable>
          <Pressable
            onPress={dismissZoomHint}
            accessibilityRole="button"
            accessibilityLabel="Dismiss zoom hint"
            style={styles.hintButton}
          >
            <AppText variant="label" color={theme.colors.overlayText}>
              Got it
            </AppText>
          </Pressable>
        </Animated.View>
      )}
    </>
  );
}
