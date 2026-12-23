import React from 'react';
import { View, Animated } from 'react-native';
import { ArrowLeft, Heart } from 'lucide-react-native';
import { IconButton, AppText } from '../../../components';
import { detailsStyles as styles } from './detailsStyles';

/** Details HUD top bar: back, list position and favourite only.
 * HD state, preview, info, share, collection and reset-zoom live
 * in DetailsBottomSheet so the wallpaper stays uncluttered. */
export function DetailsTopBar({
  hudVisible,
  hudOpacity,
  insets,
  theme,
  navigation,
  listContext,
  goToNeighbour,
  liked,
  isReady,
  toggleFavorite,
  wallpaper,
}) {
  const overlayText = theme.colors.overlayText;
  const hasPosition = listContext && listContext.items.length > 1;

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
      <IconButton
        icon={<ArrowLeft size={20} color={overlayText} />}
        accessibilityLabel="Go back"
        onPress={() => navigation.goBack()}
        style={styles.darkGlassBtn}
      />

      {hasPosition ? (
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
          style={[styles.hdPill, styles.positionPill]}
        >
          <AppText
            variant="label"
            color={overlayText}
            style={styles.positionPillText}
          >
            {`${listContext.index + 1} / ${listContext.items.length}`}
          </AppText>
        </View>
      ) : (
        <View />
      )}

      <IconButton
        icon={
          <Heart
            size={20}
            color={liked ? theme.colors.danger : overlayText}
            fill={liked ? theme.colors.danger : 'transparent'}
          />
        }
        accessibilityLabel={
          liked ? 'Remove from favourites' : 'Add to favourites'
        }
        accessibilityState={{ selected: liked }}
        onPress={() => isReady && toggleFavorite(wallpaper)}
        style={styles.darkGlassBtn}
      />
    </Animated.View>
  );
}
