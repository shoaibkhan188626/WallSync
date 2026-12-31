import React from 'react';
import {
  View,
  ScrollView,
  Pressable,
  Animated,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import {
  Heart,
  Download,
  Share2,
  Pencil,
  Eye,
  Info,
  FolderPlus,
  RotateCcw,
  ShieldCheck,
  Home,
  Lock,
  Check,
} from 'lucide-react-native';
import { AppText, Divider } from '../../../components';
import { PhotographerLink } from '../../photographer/components/PhotographerLink';
import { SimilarWallpapersRail } from './SimilarWallpapersRail';
import { describeEdits, hasEdits } from '../../../utils/customization';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { nextPreviewMode } from '../../../utils/lockPreview';
import { detailsStyles as styles } from './detailsStyles';

// Adaptive tint: wallpaper dominant colour, darkened, translucent so
// the wallpaper glows through the sheet like the concept.
function tint(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return `rgba(18, 18, 22, ${alpha})`;
  const n = parseInt(m[1], 16);
  const r = Math.round(((n >> 16) & 255) * 0.55);
  const g = Math.round(((n >> 8) & 255) * 0.55);
  const b = Math.round((n & 255) * 0.6);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function RoundAction({ icon, label, onPress, disabled, accessibilityLabel, accessibilityState }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={accessibilityState}
      style={({ pressed }) => [local.roundWrap, pressed && styles.pressedDim, disabled && styles.pressedDim]}
    >
      <View style={local.roundCircle}>{icon}</View>
      <AppText variant="label" color="#FFFFFF" style={local.roundLabel} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

function SmallChip({ icon, label, onPress, disabled, accessibilityLabel, accessibilityState }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={accessibilityState}
      style={({ pressed }) => [local.smallChip, pressed && styles.pressedDim, disabled && styles.pressedDim]}
    >
      {icon}
      <AppText variant="label" color="#FFFFFF" style={{ marginLeft: 6 }} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Ditto of the concept: full wallpaper, minimal adaptive-tint sheet
 * attached to the bottom, drag handle, title + HD, subtitle,
 * dimensions, four round actions (Favourite/Download/Share/Edit),
 * big emerald Apply. Remaining functionality (preview/info/
 * collection/reset/licence/similar) lives below in the same sheet
 * scroll, so nothing is lost. Swipe hides, tap shows (HUD logic in
 * the screen); preview mode keeps its floating chips.
 */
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
  setApplySheetVisible,
  handleDownload,
  onEditInSystem,
  editing,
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
  const overlayText = theme.colors.overlayText || '#FFFFFF';
  const hdLoaded = hdBadge.state === 'loaded';
  const liked = isFavorite(wallpaper.id);
  const previewLabel =
    previewMode === 'off'
      ? 'Show lock screen preview'
      : previewMode === 'lock'
        ? 'Show home screen preview'
        : 'Hide screen preview';
  const subtitle = [metadata.category, source.provider]
    .filter(Boolean)
    .join(' \u2022 ');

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
            <AppText variant="label" color={overlayText} style={styles.sheetActionChipText}>
              {previewMode === 'lock' ? 'Show home preview' : 'Exit preview'}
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
            <AppText variant="label" color={overlayText} style={styles.sheetActionChipText}>
              Preview in system
            </AppText>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          style={{ maxHeight: screenHeight * 0.72 }}
          contentContainerStyle={{ paddingBottom: 0 }}
        >
          <View
            testID="details-sheet"
            style={[
              local.sheet,
              {
                backgroundColor: tint(metadata.dominantColor, 0.82),
                paddingBottom: insets.bottom + 18,
              },
            ]}
          >
            <View style={local.handle} />

            <View style={local.titleRow}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <AppText
                  variant="heading"
                  color="#FFFFFF"
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  testID="details-title"
                  style={local.title}
                >
                  {metadata.title}
                </AppText>
                {!!subtitle && (
                  <AppText variant="label" color="rgba(255,255,255,0.85)" numberOfLines={1} style={local.sub}>
                    {subtitle}
                  </AppText>
                )}
                {!!dimensions && (
                  <AppText variant="label" color="rgba(255,255,255,0.75)" numberOfLines={1} style={local.sub}>
                    {dimensions.width >= 3840 ? '4K \u2022 ' : ''}
                    {dimensions.width} \u00d7 {dimensions.height}
                  </AppText>
                )}
                <PhotographerLink
                  name={source.photographer}
                  photographer={photographer}
                  onPress={openPhotographer}
                  style={{ marginTop: 2 }}
                />
              </View>
              <View
                accessible
                accessibilityLabel={hdBadge.accessibilityLabel}
                style={[local.hdPill, hdLoaded && { borderColor: 'rgba(255,255,255,0.9)' }]}
              >
                {hdBadge.showSpinner && (
                  <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 6 }} />
                )}
                {hdBadge.showCheck && (
                  <Check size={13} color="#FFFFFF" strokeWidth={3} style={{ marginRight: 4 }} />
                )}
                <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={local.hdText}>
                  {hdBadge.label}
                </AppText>
              </View>
            </View>

            <View style={local.roundRow}>
              <RoundAction
                label="Favourite"
                accessibilityLabel={liked ? 'Remove from favourites' : 'Add to favourites'}
                accessibilityState={{ selected: liked }}
                disabled={!isReady}
                onPress={() => toggleFavorite(wallpaper)}
                icon={
                  <Heart
                    size={24}
                    color={liked ? '#FF5A76' : '#FFFFFF'}
                    fill={liked ? '#FF5A76' : 'transparent'}
                    strokeWidth={1.8}
                  />
                }
              />
              <RoundAction
                label={downloading ? 'Saving' : 'Download'}
                accessibilityLabel="Download to gallery"
                disabled={downloading}
                onPress={handleDownload}
                icon={
                  downloading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Download size={24} color="#FFFFFF" strokeWidth={1.8} />
                  )
                }
              />
              <RoundAction
                label={sharing ? 'Sharing' : 'Share'}
                accessibilityLabel="Share wallpaper with attribution"
                disabled={sharing}
                onPress={handleShare}
                icon={<Share2 size={23} color="#FFFFFF" strokeWidth={1.8} />}
              />
              <RoundAction
                label={editing ? 'Editing' : 'Edit'}
                accessibilityLabel="Edit in another app"
                disabled={editing}
                onPress={onEditInSystem}
                icon={
                  editing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Pencil size={23} color="#FFFFFF" strokeWidth={1.8} />
                  )
                }
              />
            </View>

            <Pressable
              onPress={() => setApplySheetVisible(true)}
              disabled={applying}
              accessibilityRole="button"
              accessibilityLabel="Apply wallpaper"
              style={({ pressed }) => [
                local.applyBtn,
                { backgroundColor: theme.colors.primary || '#10B981' },
                pressed && styles.pressedDim,
              ]}
            >
              {applying ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <AppText variant="label" color="#FFFFFF" style={local.applyText}>
                  Apply
                </AppText>
              )}
            </Pressable>

            {hasEdits(edits) && (
              <AppText variant="caption" color="rgba(255,255,255,0.8)" style={{ marginTop: 10 }}>
                Edits: {describeEdits(edits)}
              </AppText>
            )}

            <View style={local.smallRow}>
              <SmallChip
                label="Preview"
                accessibilityLabel={previewLabel}
                accessibilityState={{ selected: previewMode !== 'off' }}
                onPress={() => setPreviewMode(nextPreviewMode)}
                icon={<Eye size={15} color="#FFFFFF" />}
              />
              <SmallChip
                label="System"
                accessibilityLabel="Preview in system wallpaper picker"
                onPress={onPreviewInSystem}
                icon={<Home size={15} color="#FFFFFF" />}
              />
              <SmallChip
                label="Info"
                accessibilityLabel="Wallpaper info and your history"
                onPress={() => setInfoVisible(true)}
                icon={<Info size={15} color="#FFFFFF" />}
              />
              <SmallChip
                label="Collection"
                accessibilityLabel="Add to collection"
                onPress={() => setPickerVisible(true)}
                icon={<FolderPlus size={15} color="#FFFFFF" />}
              />
              {isZoomed && (
                <SmallChip
                  label="Reset zoom"
                  onPress={resetZoom}
                  icon={<RotateCcw size={15} color="#FFFFFF" />}
                />
              )}
            </View>

            <Divider spacing="sm" />

            <Pressable
              onPress={() => setAttributionVisible(true)}
              accessibilityRole="button"
              accessibilityLabel={`Licence and attribution: ${license.type}`}
              style={({ pressed }) => [local.licenceRow, pressed && styles.pressedDim]}
            >
              <ShieldCheck size={15} color={theme.colors.success} />
              <AppText
                variant="caption"
                color="rgba(255,255,255,0.9)"
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{ marginLeft: 8 }}
              >
                {`${license.type} \u00b7 Attribution \u00b7 Portrait \u00b7 High-Res`}
              </AppText>
            </Pressable>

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
          </View>
        </ScrollView>
      )}
    </Animated.View>
  );
}

const local = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 22,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.75)',
    marginBottom: 16,
  },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start' },
  title: { fontSize: 26, lineHeight: 32, fontWeight: '700' },
  sub: { fontSize: 14, marginTop: 3 },
  hdPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.55)',
    backgroundColor: 'rgba(255,255,255,0.10)',
    marginTop: 4,
  },
  hdText: { fontSize: 15, fontWeight: '600' },
  roundRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 22,
    paddingHorizontal: 2,
  },
  roundWrap: { alignItems: 'center', width: 72 },
  roundCircle: {
    width: 58,
    height: 58,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  roundLabel: { marginTop: 8, fontSize: 13 },
  applyBtn: {
    height: 58,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  applyText: { fontSize: 18, fontWeight: '700' },
  smallRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 16,
  },
  smallChip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.30)',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  licenceRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
});
