import React, { forwardRef, useCallback, useMemo } from 'react';
import { View, FlatList, StyleSheet } from 'react-native';
import { WallpaperCard } from './WallpaperCard';
import { buildMasonrySegments } from '../../utils/masonry';

/**
 * Masonry staggered wallpaper grid (2 columns, varied card
 * heights) shared by Discover, Search, Favourites/collections
 * and the photographer profile.
 *
 * Virtualization: the FlatList renders fixed-size segments
 * (see utils/masonry), each segment a row of two balanced
 * columns. That keeps FlatList windowing, pull-to-refresh,
 * onEndReached, header/footer/empty components and scroll
 * handling exactly as the old uniform grid had them, without a
 * new dependency. Trade-off vs a true masonry list: recycling
 * granularity is a 12-card segment instead of a single card.
 *
 * Card heights come from masonryAspectRatio (metadata ratio or
 * deterministic id hash), decided before images load, so the
 * layout never jumps. Tap/long-press/favourite behaviour is the
 * shared WallpaperCard's, unchanged; entries carry the original
 * list index so Details swipe neighbours stay correct.
 */
export const MasonryWallpaperGrid = forwardRef(
  function MasonryWallpaperGrid(
    {
      items,
      isFavorite,
      onToggleFavorite,
      onPress,
      onLongPress,
      extraData,
      ...listProps
    },
    ref,
  ) {
    const segments = useMemo(() => buildMasonrySegments(items), [items]);

    const renderSegment = useCallback(
      ({ item: segment }) => (
        <View style={styles.segment}>
          {segment.columns.map((column, columnIndex) => (
            <View
              key={`column-${columnIndex}`}
              style={[
                styles.column,
                columnIndex > 0 && styles.columnGap,
              ]}
            >
              {column.map(entry => (
                <WallpaperCard
                  key={entry.item.id}
                  wallpaper={entry.item}
                  aspectRatio={entry.aspectRatio}
                  isFavorite={isFavorite ? isFavorite(entry.item.id) : false}
                  onToggleFavorite={
                    onToggleFavorite
                      ? () => onToggleFavorite(entry.item)
                      : undefined
                  }
                  onPress={onPress}
                  onLongPress={onLongPress}
                  style={styles.card}
                />
              ))}
            </View>
          ))}
        </View>
      ),
      [isFavorite, onToggleFavorite, onPress, onLongPress],
    );

    return (
      <FlatList
        ref={ref}
        data={segments}
        keyExtractor={segment => segment.key}
        renderItem={renderSegment}
        extraData={extraData}
        showsVerticalScrollIndicator={false}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={7}
        {...listProps}
      />
    );
  },
);

const styles = StyleSheet.create({
  segment: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  column: {
    flex: 1,
  },
  columnGap: {
    marginLeft: 12,
  },
  card: {
    width: '100%',
    marginBottom: 12,
  },
});
