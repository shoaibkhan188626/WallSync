import React from 'react';
import { View, ScrollView, Pressable, Animated } from 'react-native';
import {
  Wallpaper,
  ShieldCheck,
  Maximize2,
  Download,
  SlidersHorizontal,
} from 'lucide-react-native';
import {
  GlassCard,
  AppButton,
  AppText,
  Divider,
} from '../../../components';
import { PhotographerLink } from '../../photographer/components/PhotographerLink';
import { SimilarWallpapersRail } from './SimilarWallpapersRail';
import { describeEdits, hasEdits } from '../../../utils/customization';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { detailsStyles as styles } from './detailsStyles';

/** Compact bottom sheet: provider/dimensions, title, photographer,
 * Apply/Download/Customize, licence line and the similar rail. */
export function DetailsBottomSheet({
  hudVisible,
  previewMode,
  hudOpacity,
  screenHeight,
  insets,
  theme,
  source,
  dimensions,
  metadata,
  photographer,
  openPhotographer,
  applying,
  downloading,
  primaryIconColor,
  setApplySheetVisible,
  handleDownload,
  setStudioVisible,
  edits,
  license,
  setAttributionVisible,
  wallpaper,
  navigation,
  isFavorite,
  isReady,
  toggleFavorite,
}) {
  return (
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
  );
}
