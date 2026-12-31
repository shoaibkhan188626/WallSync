import React from 'react';
import {
  View,
  ScrollView,
  Pressable,
  Animated,
  ActivityIndicator,
} from 'react-native';
import {
  Wallpaper,
  ShieldCheck,
  Maximize2,
  Download,
  SlidersHorizontal,
  Info,
  Share2,
  FolderPlus,
  RotateCcw,
  Eye,
  Home,
  Lock,
  Check,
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
import { nextPreviewMode } from '../../../utils/lockPreview';
import { detailsStyles as styles } from './detailsStyles';

// Labelled secondary action chip (>=48dp target). These actions
// used to be icon-only buttons in the top bar.
function SheetActionChip({
  icon,
  label,
  accessibilityLabel,
  accessibilityState,
  onPress,
  disabled = false,
  theme,
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={accessibilityState}
      style={({ pressed }) => [
        styles.sheetActionChip,
        {
          backgroundColor: theme.colors.glass,
          borderColor: theme.colors.glassBorder,
        },
        pressed && styles.pressedDim,
        disabled && styles.pressedDim,
      ]}
    >
      {icon}
      <AppText variant="label" style={styles.sheetActionChipText}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Compact bottom sheet: provider/dimensions/HD state, title,
 * photographer, Apply/Download/Customize, the secondary actions
 * moved from the top bar (preview/info/share/collection/reset
 * zoom), licence line and the similar rail. While a lock/home
 * preview is showing the sheet hides and only the floating
 * preview chip remains, so preview can always be cycled/exited. */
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
  hdBadge,
  isZoomed,
  resetZoom,
  setPreviewMode,
  onPreviewInSystem,
  setInfoVisible,
  handleShare,
  sharing,
  setPickerVisible,
}) {
  const overlayText = theme.colors.overlayText;
  const hdLoaded = hdBadge.state === 'loaded';
  const hdPillTextColor = hdLoaded
    ? theme.colors.onPrimary ?? '#090B10'
    : theme.colors.textSecondary;
  const previewLabel =
    previewMode === 'off'
      ? 'Show lock screen preview'
      : previewMode === 'lock'
        ? 'Show home screen preview'
        : 'Hide screen preview';

  return (
    <Animated.View
      pointerEvents={hudVisible ? 'box-none' : 'none'}
      style={[styles.bottomSheetWrap, { opacity: hudOpacity }]}
    >
      {previewMode !== 'off' ? (
        <View
          style={{
            paddingBottom: insets.bottom + theme.spacing.md,
            paddingHorizontal: theme.spacing.md,
          }}
        >
          <Pressable
            onPress={() => setPreviewMode(nextPreviewMode)}
            accessibilityRole="button"
            accessibilityLabel={previewLabel}
            accessibilityState={{ selected: true }}
            style={({ pressed }) => [
              styles.previewModeChip,
              styles.darkGlassBtn,
              pressed && styles.pressedDim,
            ]}
          >
            {previewMode === 'lock' ? (
              <Lock size={16} color={overlayText} />
            ) : (
              <Home size={16} color={overlayText} />
            )}
            <AppText
              variant="label"
              color={overlayText}
              style={styles.sheetActionChipText}
            >
              {previewMode === 'lock'
                ? 'Show home preview'
                : 'Exit preview'}
            </AppText>
          </Pressable>
          <Pressable
            onPress={onPreviewInSystem}
            accessibilityRole="button"
            accessibilityLabel="Preview in system wallpaper picker"
            style={({ pressed }) => [
              styles.previewModeChip,
              styles.darkGlassBtn,
              { marginTop: 8 },
              pressed && styles.pressedDim,
            ]}
          >
            <Home size={16} color={overlayText} />
            <AppText
              variant="label"
              color={overlayText}
              style={styles.sheetActionChipText}
            >
              Preview in system
            </AppText>
          </Pressable>
        </View>
      ) : (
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
              style={{ letterSpacing: 1.1, flexShrink: 1 }}
            >
              {source.provider.toUpperCase()}
            </AppText>
            <View style={styles.badgeRowEnd}>
              {dimensions && (
                <AppText
                  variant="label"
                  color="textSecondary"
                  numberOfLines={1}
                >
                  {dimensions.width} × {dimensions.height}
                </AppText>
              )}
              {/* HD state, moved from the top bar. Filled = the
                  distinct full-resolution original is on screen. */}
              <View
                accessible
                accessibilityLabel={hdBadge.accessibilityLabel}
                style={[
                  styles.sheetHdPill,
                  {
                    backgroundColor: hdLoaded
                      ? theme.colors.primary
                      : theme.colors.surfaceElevated,
                    borderColor: hdLoaded
                      ? theme.colors.primary
                      : theme.colors.glassBorder,
                  },
                ]}
              >
                {hdBadge.showSpinner && (
                  <ActivityIndicator
                    size="small"
                    color={theme.colors.primary}
                  />
                )}
                {hdBadge.showCheck && (
                  <Check size={13} color={hdPillTextColor} strokeWidth={3} />
                )}
                <AppText
                  variant="label"
                  color={hdPillTextColor}
                  numberOfLines={1}
                  style={{
                    marginLeft:
                      hdBadge.showSpinner || hdBadge.showCheck ? 6 : 0,
                    fontSize: 12,
                  }}
                >
                  {hdBadge.label}
                </AppText>
              </View>
            </View>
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
          {/* Secondary actions moved from the top bar, labelled
              so nothing is icon-only. */}
          <View
            style={[
              styles.sheetActionRow,
              { marginTop: theme.spacing.xs, gap: theme.spacing.xs },
            ]}
          >
            <SheetActionChip
              theme={theme}
              icon={<Eye size={16} color={theme.colors.text} />}
              label="Preview"
              accessibilityLabel={previewLabel}
              accessibilityState={{ selected: previewMode !== 'off' }}
              onPress={() => setPreviewMode(nextPreviewMode)}
            />
            <SheetActionChip
              theme={theme}
              icon={<Info size={16} color={theme.colors.text} />}
              label="Info"
              accessibilityLabel="Wallpaper info and your history"
              onPress={() => setInfoVisible(true)}
            />
            <SheetActionChip
              theme={theme}
              icon={<Share2 size={16} color={theme.colors.text} />}
              label={sharing ? 'Sharing…' : 'Share'}
              accessibilityLabel="Share wallpaper with attribution"
              onPress={handleShare}
              disabled={sharing}
            />
            <SheetActionChip
              theme={theme}
              icon={<FolderPlus size={16} color={theme.colors.text} />}
              label="Collection"
              accessibilityLabel="Add to collection"
              onPress={() => setPickerVisible(true)}
            />
            {isZoomed && (
              <SheetActionChip
                theme={theme}
                icon={<RotateCcw size={16} color={theme.colors.text} />}
                label="Reset zoom"
                onPress={resetZoom}
              />
            )}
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
      )}
    </Animated.View>
  );
}
