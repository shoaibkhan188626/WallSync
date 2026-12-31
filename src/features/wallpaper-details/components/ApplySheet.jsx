import React from 'react';
import { View, Modal, Pressable, Linking } from 'react-native';
import {
  Smartphone,
  Lock,
  Layers,
  X,
  ExternalLink,
  MoveHorizontal,
  Pin,
} from 'lucide-react-native';
import { GlassCard, IconButton, AppButton, AppText } from '../../../components';
import { WALLPAPER_TARGETS } from '../../../services/wallpaperService';
import { detailsStyles as styles } from './detailsStyles';
import { useReducedMotion } from '../../../hooks/useReducedMotion';

const TARGET_OPTIONS = [
  {
    key: WALLPAPER_TARGETS.HOME,
    label: 'Home Screen',
    description: 'Set wallpaper on your launcher home screen only',
    icon: Smartphone,
  },
  {
    key: WALLPAPER_TARGETS.LOCK,
    label: 'Lock Screen',
    description: 'Set wallpaper on your device lock screen only',
    icon: Lock,
  },
  {
    key: WALLPAPER_TARGETS.BOTH,
    label: 'Home & Lock Screens',
    description: 'Apply across both home and lock screens together',
    icon: Layers,
  },
];

/** Apply-target selector sheet (home / lock / both). */
export function ApplySheet({
  applySheetVisible,
  setApplySheetVisible,
  theme,
  handleApplyTarget,
  scrollMode = 'scroll',
  onToggleScrollMode,
}) {
  const reducedMotion = useReducedMotion();
  return (
    <Modal
      visible={applySheetVisible}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={() => setApplySheetVisible(false)}
    >
      <View
        style={[
          styles.modalBackdrop,
          { backgroundColor: theme.colors.overlay },
        ]}
      >
        <GlassCard
          variant="surface"
          padding="lg"
          radius="xl"
          elevated
          style={styles.applySheet}
        >
          <View style={styles.sheetHeader}>
            <View>
              <AppText variant="label" color="primary">
                WALLPAPER MANAGER
              </AppText>
              <AppText variant="heading" style={{ marginTop: 2 }}>
                Set Wallpaper As
              </AppText>
            </View>
            <IconButton
              icon={<X size={18} color={theme.colors.text} />}
              size="sm"
              accessibilityLabel="Close target selector"
              onPress={() => setApplySheetVisible(false)}
            />
          </View>

          {onToggleScrollMode ? (
            <Pressable
              onPress={onToggleScrollMode}
              accessibilityRole="button"
              accessibilityLabel={
                scrollMode === 'scroll'
                  ? 'Homescreen scrolling on. Tap to fix wallpaper in place'
                  : 'Homescreen scrolling off, wallpaper fixed. Tap to enable scrolling'
              }
              style={[
                styles.targetOption,
                {
                  backgroundColor: theme.colors.glass,
                  borderColor: theme.colors.glassBorder,
                  borderRadius: theme.radius.lg,
                  padding: theme.spacing.md,
                  marginTop: theme.spacing.md,
                },
              ]}
            >
              <View
                style={[
                  styles.targetIconWrap,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderRadius: theme.radius.full,
                  },
                ]}
              >
                {scrollMode === 'scroll' ? (
                  <MoveHorizontal size={18} color={theme.colors.primary} />
                ) : (
                  <Pin size={18} color={theme.colors.primary} />
                )}
              </View>
              <View style={{ flex: 1, marginLeft: theme.spacing.sm }}>
                <AppText variant="bodyMedium" weight="semibold">
                  {scrollMode === 'scroll'
                    ? 'Scrolls with homescreen'
                    : 'Fixed in place'}
                </AppText>
                <AppText variant="caption" style={{ marginTop: 2 }}>
                  {scrollMode === 'scroll'
                    ? 'Wallpaper pans across homescreen pages. Tap to fix.'
                    : 'Wallpaper stays still. Tap to scroll across pages.'}
                </AppText>
              </View>
            </Pressable>
          ) : null}

          <View style={{ marginTop: theme.spacing.md, gap: theme.spacing.xs }}>
            {TARGET_OPTIONS.map(({ key, label, description, icon: Icon }) => (
              <Pressable
                key={key}
                onPress={() => handleApplyTarget(key, label)}
                style={({ pressed }) => [
                  styles.targetOption,
                  {
                    backgroundColor: theme.colors.glass,
                    borderColor: theme.colors.glassBorder,
                    borderRadius: theme.radius.lg,
                    padding: theme.spacing.md,
                  },
                  pressed && styles.targetPressed,
                ]}
              >
                <View
                  style={[
                    styles.targetIconWrap,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderRadius: theme.radius.full,
                    },
                  ]}
                >
                  <Icon size={18} color={theme.colors.primary} />
                </View>
                <View style={{ flex: 1, marginLeft: theme.spacing.sm }}>
                  <AppText variant="bodyMedium" weight="semibold">
                    {label}
                  </AppText>
                  <AppText variant="caption" style={{ marginTop: 2 }}>
                    {description}
                  </AppText>
                </View>
              </Pressable>
            ))}
          </View>
        </GlassCard>
      </View>
    </Modal>
  );
}

/** Licence & attribution (Credit) sheet. */
export function AttributionSheet({
  attributionVisible,
  setAttributionVisible,
  theme,
  attribution,
}) {
  const reducedMotion = useReducedMotion();
  return (
    <Modal
      visible={attributionVisible}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={() => setAttributionVisible(false)}
    >
      <View
        style={[
          styles.modalBackdrop,
          { backgroundColor: theme.colors.overlay },
        ]}
      >
        <GlassCard
          variant="surface"
          padding="lg"
          radius="xl"
          elevated
          style={styles.applySheet}
        >
          <View style={styles.sheetHeader}>
            <View>
              <AppText variant="label" color="primary">
                LICENCE & ATTRIBUTION
              </AppText>
              <AppText variant="heading" style={styles.sheetTitle}>
                Credit
              </AppText>
            </View>
            <IconButton
              icon={<X size={18} color={theme.colors.text} />}
              size="sm"
              accessibilityLabel="Close attribution"
              onPress={() => setAttributionVisible(false)}
            />
          </View>

          {attribution.rows.map(row => (
            <View key={row.label} style={{ marginTop: theme.spacing.sm }}>
              <AppText variant="label">{row.label.toUpperCase()}</AppText>
              <AppText variant="caption" color="text" style={styles.sheetTitle}>
                {row.value}
              </AppText>
            </View>
          ))}

          {attribution.attributionRequired && (
            <AppText
              variant="caption"
              color="textSecondary"
              style={{ marginTop: theme.spacing.md }}
            >
              This licence requires crediting the creator when the wallpaper is
              shared or redistributed.
            </AppText>
          )}

          <View style={{ marginTop: theme.spacing.lg, gap: theme.spacing.xs }}>
            {attribution.licenceUrl && (
              <AppButton
                title="View licence"
                variant="glass"
                leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                onPress={() =>
                  Linking.openURL(attribution.licenceUrl).catch(() => {})
                }
              />
            )}
            {attribution.attributionUrl && (
              <AppButton
                title="View source"
                variant="glass"
                leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                onPress={() =>
                  Linking.openURL(attribution.attributionUrl).catch(() => {})
                }
              />
            )}
          </View>
        </GlassCard>
      </View>
    </Modal>
  );
}
