import React, { useCallback, useState } from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { CachedImage } from '../../../components/ui/CachedImage';
import { useFocusEffect } from '@react-navigation/native';
import { History, Undo2 } from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { getAutomationStatus } from '../../../services/automationService';
import {
  loadHistory,
  recordApply,
  syncRotationHistory,
} from '../../../services/historyService';
import { applyWallpaperFromUri } from '../../../services/wallpaperService';
import { undoHistoryTarget } from '../../../utils/history';
import { providerLabel } from '../../../utils/attribution';
import { GlassCard, AppText, AppButton, Divider } from '../../../components';

const TARGET_LABELS = { home: 'Home', lock: 'Lock', both: 'Home & Lock' };

// Phase A history + undo. Lives in Settings under Auto-Rotation: it is
// mostly about recovering from rotation/manual applies, and Settings is
// where rotation is configured — no new tab needed.
export function HistoryPanel() {
  const { theme } = useTheme();
  const [entries, setEntries] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    // Fold the latest native rotation apply into history first.
    const status = await getAutomationStatus().catch(() => null);
    const synced = status
      ? await syncRotationHistory(status).catch(() => null)
      : null;
    setEntries(synced || (await loadHistory()));
  }, []);

  useFocusEffect(
    useCallback(() => {
      refresh().catch(() => {});
    }, [refresh]),
  );

  const reapply = useCallback(async (entry, { isUndo = false } = {}) => {
    setBusyId(entry.id || entry.url);
    setMessage('');
    try {
      await applyWallpaperFromUri(
        entry.url,
        entry.target,
        entry.crop,
        entry.edits,
      );
      // Recorded as a fresh head, so undo-of-undo returns here.
      const next = await recordApply({
        wallpaper: entry.wallpaper,
        wallpaperId: entry.wallpaperId,
        url: entry.url,
        previewUrl: entry.previewUrl,
        title: entry.title,
        provider: entry.provider,
        target: entry.target,
        crop: entry.crop,
        edits: entry.edits,
        // Undo restores the previous entry as-is: keep its
        // origin so a title-less rotation entry still reads
        // "Auto-rotation wallpaper", not generic "Wallpaper".
        origin: isUndo ? entry.origin : 'manual',
      });
      setEntries(next);
      setMessage(
        isUndo
          ? 'Previous wallpaper restored.'
          : `Reapplied to ${TARGET_LABELS[entry.target] || 'Home & Lock'}.`,
      );
    } catch (error) {
      setMessage(error?.message || 'Failed to apply wallpaper.');
    } finally {
      setBusyId(null);
    }
  }, []);

  const undoTarget = undoHistoryTarget(entries);

  return (
    <GlassCard variant="surface" padding="lg" radius="xl">
      <View style={styles.row}>
        <History size={18} color={theme.colors.primary} />
        <AppText
          variant="bodyMedium"
          weight="semibold"
          style={[styles.flex, { marginLeft: theme.spacing.sm }]}
        >
          Recently applied
        </AppText>
      </View>

      {entries.length === 0 ? (
        <AppText
          variant="caption"
          color="textSecondary"
          style={{ marginTop: theme.spacing.sm }}
        >
          Nothing here yet. Wallpapers you apply — manually or by auto-rotation
          — will show up here so you can go back to them.
        </AppText>
      ) : (
        <>
          <AppButton
            title="Undo last change"
            variant="glass"
            disabled={!undoTarget || Boolean(busyId)}
            loading={
              Boolean(busyId) && busyId === (undoTarget?.id || undoTarget?.url)
            }
            leftIcon={<Undo2 size={16} color={theme.colors.text} />}
            onPress={() => undoTarget && reapply(undoTarget, { isUndo: true })}
            style={{ marginTop: theme.spacing.md }}
          />
          {!undoTarget && (
            <AppText
              variant="caption"
              color="textSecondary"
              style={{ marginTop: theme.spacing.xs }}
            >
              Only one wallpaper in history — nothing to undo to yet.
            </AppText>
          )}
          <Divider spacing="md" />
          {entries.map((entry, index) => {
            const title =
              entry.title ||
              (entry.origin === 'rotation'
                ? 'Auto-rotation wallpaper'
                : 'Wallpaper');
            const provider = providerLabel(entry.provider);
            const when = entry.appliedAt
              ? new Date(entry.appliedAt).toLocaleString()
              : '';
            return (
              <Pressable
                key={entry.id || `${entry.url}-${entry.appliedAt}-${index}`}
                onPress={() => reapply(entry)}
                disabled={Boolean(busyId)}
                accessibilityRole="button"
                accessibilityLabel={`Reapply ${title}`}
                style={({ pressed }) => [
                  styles.entryRow,
                  pressed && styles.entryPressed,
                  index > 0 && { marginTop: theme.spacing.sm },
                ]}
              >
                <CachedImage
                  source={{ uri: entry.previewUrl }}
                  resizeMode="cover"
                  style={[
                    styles.thumb,
                    {
                      borderRadius: theme.radius.md,
                      backgroundColor: theme.colors.surfaceElevated,
                    },
                  ]}
                />
                <View style={[styles.flex, { marginLeft: theme.spacing.sm }]}>
                  <AppText
                    variant="caption"
                    weight="semibold"
                    numberOfLines={1}
                  >
                    {title}
                    {index === 0 ? '  ·  current' : ''}
                  </AppText>
                  <AppText
                    variant="caption"
                    color="textSecondary"
                    numberOfLines={1}
                    style={styles.metaText}
                  >
                    {[
                      TARGET_LABELS[entry.target] || 'Home & Lock',
                      entry.origin === 'rotation' ? 'Auto-rotation' : 'Manual',
                      provider,
                      when,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </AppText>
                </View>
              </Pressable>
            );
          })}
        </>
      )}

      {Boolean(message) && (
        <AppText
          variant="caption"
          color="textSecondary"
          style={{ marginTop: theme.spacing.sm }}
        >
          {message}
        </AppText>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  entryRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52 },
  entryPressed: { opacity: 0.7 },
  thumb: { width: 40, height: 52 },
  flex: { flex: 1 },
  metaText: { marginTop: 2 },
});
