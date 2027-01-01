import React, { useEffect, useState } from 'react';
import { View, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { useTheme } from '../../../hooks/useTheme';
import { searchRemoteWallpapers } from '../../../services/wallpaperApi';
import {
  buildSimilarQuery,
  buildSimilarQueries,
  filterSimilarItems,
} from '../../../utils/similar';
import { AppText, Divider, WallpaperCard } from '../../../components';

/**
 * "Similar wallpapers" rail, built app-side on the existing search
 * API (no backend endpoint). Best-effort only: it fetches once per
 * wallpaper, shows a small loading row, and disappears silently on
 * empty results, offline fallback or failure (including the shared
 * 429 cooldown inside wallpaperApi) — it never blocks Details.
 *
 * Compact by design: embedded as a section of the Details sheet
 * card (no second card, no extra padding) with small rail cards,
 * so sheet + rail together stay well under half the screen and the
 * wallpaper dominates again. Favourite buttons, provider labels
 * and tap-to-open are the shared WallpaperCard's, unchanged.
 */
export function SimilarWallpapersRail({
  wallpaper,
  onPress,
  isFavorite,
  onToggleFavorite,
  style,
}) {
  const { theme } = useTheme();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const requests = buildSimilarQueries(wallpaper);
    if (requests.length === 0) {
      setItems([]);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    (async () => {
      for (const request of requests) {
        try {
          const result = await searchRemoteWallpapers({
            query: request.query,
            category: request.category,
            page: 1,
            pageSize: 20,
          });
          if (cancelled) return;
          if (result.isOfflineFallback || result.warning) continue;
          const found = filterSimilarItems(result.items, wallpaper);
          if (found.length > 0) {
            setItems(found);
            setLoading(false);
            return;
          }
        } catch {
          if (cancelled) return;
        }
      }
      if (!cancelled) {
        setItems([]);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wallpaper]);

  if (!loading && items.length === 0) {
    return null;
  }

  return (
    <View style={style} testID="similar-wallpapers-rail">
      <Divider spacing="sm" />
      <AppText variant="label" style={{ letterSpacing: 1.1 }}>
        SIMILAR WALLPAPERS
      </AppText>
      {loading ? (
        <View
          style={[styles.loadingRow, { marginTop: theme.spacing.xs }]}
          accessibilityLabel="Loading similar wallpapers"
        >
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <AppText
            variant="caption"
            color="textSecondary"
            style={{ marginLeft: theme.spacing.xs }}
          >
            Finding similar wallpapers…
          </AppText>
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.rail, { marginTop: theme.spacing.xs }]}
        >
          {items.map(item => (
            <WallpaperCard
              key={item.id}
              wallpaper={item}
              isFavorite={isFavorite ? isFavorite(item.id) : false}
              onToggleFavorite={
                onToggleFavorite ? () => onToggleFavorite(item) : undefined
              }
              onPress={similarItem => onPress(similarItem, items)}
              aspectRatio={0.66}
              style={styles.card}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
  },
  rail: {
    gap: 8,
    paddingRight: 4,
  },
  // 80 wide at 0.66 aspect ≈ 121 tall (was 128 wide ≈ 206 tall in
  // its own padded card below the sheet).
  card: {
    width: 80,
  },
});
