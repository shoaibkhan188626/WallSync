import React from 'react';
import { View, ActivityIndicator, Animated } from 'react-native';
import {
  ArrowLeft,
  Heart,
  FolderPlus,
  RotateCcw,
  Check,
  Share2,
  Eye,
  Home,
  Lock,
  Info,
} from 'lucide-react-native';
import { IconButton, AppText } from '../../../components';
import { nextPreviewMode } from '../../../utils/lockPreview';
import { detailsStyles as styles } from './detailsStyles';

/** Details HUD top bar: back, HD pill, position pill, zoom reset
 * and the preview/info/share/collection/favourite actions. */
export function DetailsTopBar({
  hudVisible,
  hudOpacity,
  insets,
  theme,
  navigation,
  hdBadge,
  listContext,
  goToNeighbour,
  isZoomed,
  resetZoom,
  previewMode,
  setPreviewMode,
  setInfoVisible,
  handleShare,
  sharing,
  setPickerVisible,
  liked,
  isReady,
  toggleFavorite,
  wallpaper,
}) {
  return (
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
  );
}
