import React, { useEffect, useState } from 'react';
import { View, Modal, ScrollView, Linking } from 'react-native';
import { X, ExternalLink, ShieldCheck } from 'lucide-react-native';
import {
  GlassCard,
  IconButton,
  AppButton,
  AppText,
  Divider,
} from '../../../components';
import { PhotographerLink } from '../../photographer/components/PhotographerLink';
import { buildWallpaperInfo } from '../../../utils/wallpaperInfo';
import { formatBytes } from '../../../utils/vault';
import {
  loadHistory,
  syncRotationHistory,
} from '../../../services/historyService';
import { getAutomationStatus } from '../../../services/automationService';
import { loadVaultManifest } from '../../../services/vaultService';
import { detailsStyles as styles } from './detailsStyles';
import { useReducedMotion } from '../../../hooks/useReducedMotion';

/**
 * Info sheet: everything known about this wallpaper plus your
 * history with it. Loads vault manifest + apply history when
 * opened (same behaviour as the pre-split screen effect).
 * Licence/attribution data comes from the same buildAttribution
 * the Credit sheet uses — the button below cross-links there
 * instead of duplicating it.
 */
export function InfoSheet({
  infoVisible,
  setInfoVisible,
  setAttributionVisible,
  theme,
  screenHeight,
  wallpaper,
  favoriteIds,
  collections,
  photographer,
  openPhotographer,
}) {
  const reducedMotion = useReducedMotion();
  const [infoHistory, setInfoHistory] = useState([]);
  const [infoVaultManifest, setInfoVaultManifest] = useState({});

  useEffect(() => {
    if (!infoVisible) {
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const [manifest, entries] = await Promise.all([
        loadVaultManifest().catch(() => ({})),
        (async () => {
          const status = await getAutomationStatus().catch(() => null);
          const synced = status
            ? await syncRotationHistory(status).catch(() => null)
            : null;
          return synced || loadHistory().catch(() => []);
        })(),
      ]);
      if (!cancelled) {
        setInfoVaultManifest(manifest);
        setInfoHistory(entries);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [infoVisible]);

  const wallpaperInfo = buildWallpaperInfo(wallpaper, {
    favoriteIds,
    collections,
    vaultManifest: infoVaultManifest,
    historyEntries: infoHistory,
  });

  return (
    <Modal
      visible={infoVisible}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={() => setInfoVisible(false)}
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
                WALLPAPER INFO
              </AppText>
              <AppText variant="heading" style={styles.sheetTitle}>
                About this wallpaper
              </AppText>
            </View>
            <IconButton
              icon={<X size={18} color={theme.colors.text} />}
              size="sm"
              accessibilityLabel="Close wallpaper info"
              onPress={() => setInfoVisible(false)}
            />
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            style={[styles.infoScroll, { maxHeight: screenHeight * 0.48 }]}
          >
            {wallpaperInfo.rows.map(row => (
              <View key={row.label} style={{ marginTop: theme.spacing.sm }}>
                <AppText variant="label">{row.label.toUpperCase()}</AppText>
                <View style={[styles.infoRow, styles.sheetTitle]}>
                  {row.label === 'Dominant colour' &&
                    wallpaperInfo.dominantColor && (
                      <View
                        style={[
                          styles.colorSwatch,
                          {
                            backgroundColor: wallpaperInfo.dominantColor,
                            borderColor: theme.colors.glassBorder,
                          },
                        ]}
                      />
                    )}
                  {row.label === 'Creator' && photographer ? (
                    <PhotographerLink
                      name={row.value}
                      photographer={photographer}
                      onPress={openPhotographer}
                      showIcon={false}
                    />
                  ) : (
                    <AppText variant="caption" color="text" style={{ flex: 1 }}>
                      {row.value}
                    </AppText>
                  )}
                </View>
              </View>
            ))}

            <Divider spacing="lg" />
            <AppText variant="label" color="primary">
              YOUR HISTORY
            </AppText>

            {wallpaperInfo.history.importedNote && (
              <AppText
                variant="caption"
                color="text"
                style={{ marginTop: theme.spacing.sm }}
              >
                {wallpaperInfo.history.importedNote}
              </AppText>
            )}

            <AppText
              variant="caption"
              color="text"
              style={{ marginTop: theme.spacing.sm }}
            >
              {wallpaperInfo.history.isFavorite
                ? 'In your favourites'
                : 'Not in your favourites'}
            </AppText>

            {wallpaperInfo.history.collectionNames.length > 0 && (
              <AppText
                variant="caption"
                color="text"
                style={{ marginTop: theme.spacing.xs }}
              >
                {`In collections: ${wallpaperInfo.history.collectionNames.join(', ')}`}
              </AppText>
            )}

            {wallpaperInfo.history.vault && (
              <AppText
                variant="caption"
                color="text"
                style={{ marginTop: theme.spacing.xs }}
              >
                {wallpaperInfo.history.vault.bytes
                  ? `In your offline vault (${formatBytes(wallpaperInfo.history.vault.bytes)})`
                  : 'In your offline vault'}
              </AppText>
            )}

            {wallpaperInfo.history.applies.length > 0 ? (
              wallpaperInfo.history.applies.map((apply, index) => (
                <AppText
                  key={`${apply.appliedAt || 'unknown'}-${index}`}
                  variant="caption"
                  color="text"
                  style={{ marginTop: theme.spacing.xs }}
                >
                  {`Applied${apply.when ? ` ${apply.when}` : ''} · ${apply.targetLabel}${
                    apply.origin === 'rotation' ? ' · Auto-rotation' : ''
                  }`}
                </AppText>
              ))
            ) : (
              <AppText
                variant="caption"
                color="textSecondary"
                style={{ marginTop: theme.spacing.xs }}
              >
                {wallpaperInfo.history.emptyMessage}
              </AppText>
            )}
          </ScrollView>

          <View style={{ marginTop: theme.spacing.lg, gap: theme.spacing.xs }}>
            {wallpaperInfo.attribution.attributionUrl && (
              <AppButton
                title="View source"
                variant="glass"
                leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                onPress={() =>
                  Linking.openURL(
                    wallpaperInfo.attribution.attributionUrl,
                  ).catch(() => {})
                }
              />
            )}
            {wallpaperInfo.attribution.licenceUrl && (
              <AppButton
                title="View licence"
                variant="glass"
                leftIcon={<ExternalLink size={16} color={theme.colors.text} />}
                onPress={() =>
                  Linking.openURL(wallpaperInfo.attribution.licenceUrl).catch(
                    () => {},
                  )
                }
              />
            )}
            <AppButton
              title="Licence & attribution"
              variant="glass"
              leftIcon={<ShieldCheck size={16} color={theme.colors.text} />}
              onPress={() => {
                setInfoVisible(false);
                setAttributionVisible(true);
              }}
            />
          </View>
        </GlassCard>
      </View>
    </Modal>
  );
}
