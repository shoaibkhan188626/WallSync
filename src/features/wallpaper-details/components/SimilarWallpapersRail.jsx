import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useTheme } from '../../../hooks/useTheme';
import { searchRemoteWallpapers } from '../../../services/wallpaperApi';
import { buildSimilarQuery, filterSimilarItems } from '../../../utils/similar';
import { AppText, GlassCard, WallpaperCard } from '../../../components';

/**
 * "Similar wallpapers" rail, built app-side on the existing search
 * API (no backend endpoint). Best-effort only: it fetches once per
 * wallpaper, shows a small loading row, and disappears silently on
 * empty results, offline fallback or failure (including the shared
 * 429 cooldown inside wallpaperApi) — it never blocks Details.
 * Rendered inside the details sheet, below the actions/metadata
 * card, so it never intercepts the image pinch/pan gestures.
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
    const request = buildSimilarQuery(wallpaper);
    if (!request) {
      setItems([]);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    searchRemoteWallpapers({
      query: request.query,
      category: request.category,
      page: 1,
      pageSize: 20,
    })
      .then(result => {
        if (cancelled) return;
        // Offline samples / warnings are not real similar results.
        if (result.isOfflineFallback || result.warning) {
          setItems([]);
        } else {
          setItems(filterSimilarItems(result.items, wallpaper));
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setItems([]);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // One fetch per wallpaper identity; route params are stable for
    // the lifetime of a Details screen instance.
  }, [wallpaper]);

  if (!loading && items.length === 0) {
    return null;
  }

  return (
    <GlassCard
      variant="surface"
      padding="lg"
      radius="xl"
      elevated
      style={style}
    >
      <AppText variant="subheading">Similar wallpapers</AppText>
      {loading ? (
        <View
          style={[styles.loadingRow, { marginTop: theme.spacing.md }]}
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
          contentContainerStyle={[
            styles.rail,
            { marginTop: theme.spacing.md },
          ]}
        >
          {items.map(item => (
            <WallpaperCard
              key={item.id}
              wallpaper={item}
              isFavorite={isFavorite ? isFavorite(item.id) : false}
              onToggleFavorite={
                onToggleFavorite ? () => onToggleFavorite(item) : undefined
              }
              onPress={onPress}
              style={styles.card}
            />
          ))}
        </ScrollView>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  },
  rail: {
    gap: 12,
    paddingRight: 4,
  },
  card: {
    width: 128,
  },
});
