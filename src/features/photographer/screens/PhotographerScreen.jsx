import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Linking, ActivityIndicator, StyleSheet } from 'react-native';
import { CachedImage } from '../../../components/ui/CachedImage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  ExternalLink,
  SearchX,
  UserX,
  WifiOff,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import { useFavorites } from '../../../hooks/useFavorites';
import { fetchPhotographerWallpapers } from '../../../services/wallpaperApi';
import {
  FEED_MAX_PAGE,
  FEED_PAGE_SIZE,
  usePaginatedFeed,
} from '../../../hooks/usePaginatedFeed';
import { providerLabel } from '../../../utils/attribution';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import {
  PHOTOGRAPHER_SUPPORT,
  normalizePhotographerInfo,
  photographerInitials,
  photographerSupportLabel,
} from '../../../utils/photographer';
import {
  AppButton,
  AppText,
  GlassCard,
  IconButton,
  ScreenContainer,
  ScrollTopFab,
  MasonryWallpaperGrid,
  WallpaperGridSkeleton,
} from '../../../components';
import { shouldShowScrollTop } from '../../../components/ui/ScrollTopFab';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';

/**
 * Photographer profile: one creator on ONE provider (the same name
 * elsewhere is a different profile, so the provider is labelled in
 * the top bar, the header and the external-link copy). Support is
 * labelled honestly — 'search' results are "matching this creator",
 * never "all work by". Unsupported creators get the external
 * profile link instead of a fake grid.
 */
export function PhotographerScreen({ route, navigation }) {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const insets = useSafeAreaInsets();

  const seed = normalizePhotographerInfo(route?.params?.photographer);
  const [photographer, setPhotographer] = useState(seed);
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState(null);
  const [loadMoreError, setLoadMoreError] = useState(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const listRef = useRef(null);
  const provider = seed?.provider;
  const photographerId = seed?.id;
  const seedSupport = seed?.support;
  const support = photographer?.support ?? seedSupport;
  const isUnsupported = support === PHOTOGRAPHER_SUPPORT.UNSUPPORTED;
  const providerName = providerLabel(provider) || provider || 'Provider';

  // Creator feed on the shared state machine; photographer/partial/
  // error surface stays local via onStart/onResult. Fetch-failed
  // results skip the default update so a failed load-more keeps
  // the loaded grid (footer retry) exactly as before.
  const feed = usePaginatedFeed({
    initialLoading: true,
    pageFor: (result, targetPage) => result.page || targetPage,
    // No resolveHasMoreFor override: the hook's cursor continuation
    // decides hasMore exactly like Discover, so a short/empty
    // budget page with a cursor (hasMore left false) continues.
    onStart: ({ replace }) => {
      if (replace) {
        setError(null);
      } else {
        setLoadMoreError(null);
      }
    },
    onResult: (
      result,
      { replace, continuableEmptyAppend, completeFailure },
    ) => {
      if (result.photographer) {
        setPhotographer(result.photographer);
      }
      if (continuableEmptyAppend) {
        // Empty budget/deadline append with a cursor: hook advances
        // page+cursor; not an error, grid stays. Partial is sticky
        // across appends, exactly like the hook's flags.
        setPartial(prev => prev || Boolean(result.partial));
        setError(null);
        setLoadMoreError(null);
        return true;
      }
      if (result.fetchFailed) {
        if (replace) {
          feed.clear();
          // Preserve backend hasMore/page through the clear so a
          // partial-empty creator page can offer Load More
          // alongside Retry instead of stranding at page 1. A live
          // cursor counts even when hasMore was left false.
          feed.setPage(result.page || 1);
          // Complete failure is not progress: no Load More past a
          // page nobody answered, Retry only. Partial-empty (some
          // providers answered) keeps its continuation.
          feed.setHasMore(
            !result.cursorError?.restartRequired &&
              !completeFailure &&
              Boolean(result.hasMore || result.cursor),
          );
          feed.setCached(Boolean(result.cached || result.cachePartial));
          feed.setCachePartial(Boolean(result.cachePartial));
          feed.setServiceUnavailable(Boolean(result.serviceUnavailable));
          feed.setAllProvidersFailed(Boolean(result.allProvidersFailed));
          setPartial(Boolean(result.partial || result.cachePartial));
          setError(result.warning || 'Could not load this creator.');
        } else {
          // Failed append: loaded grid and its partial flag stay
          // exactly as they were. The hook clears a dead
          // (expired/invalid) cursor so the footer offers
          // refresh/restart, and preserves cursor + hasMore on
          // store-unavailable so the footer retries the same
          // continuation.
          setLoadMoreError(result.warning || 'Could not load more wallpapers.');
        }
        return false;
      }
      setPartial(prev =>
        replace
          ? Boolean(result.partial || result.cachePartial)
          : prev || Boolean(result.partial || result.cachePartial),
      );
      // A successful Load More after a partial-empty first page
      // clears the stale error card.
      setError(null);
      setLoadMoreError(null);
      return true;
    },
  });
  const {
    items,
    page,
    hasMore,
    loading,
    loadingMore,
    cursor,
    stopReason,
    cursorError,
    cachePartial,
    serviceUnavailable,
    allProvidersFailed,
  } = feed;
  const footerError = loadMoreError || feed.loadMoreError;
  const canLoadMore =
    !cursorError?.restartRequired &&
    !(items.length === 0 && (serviceUnavailable || allProvidersFailed)) &&
    stopReason !== 'exhausted' &&
    stopReason !== 'cursor-too-large' &&
    stopReason !== 'cursor-expired' &&
    (hasMore || Boolean(cursor)) &&
    page < FEED_MAX_PAGE;

  const loadPage = useCallback(
    async (targetPage, replace, refresh = false) => {
      if (!provider || !photographerId) {
        feed.setLoading(false);
        setError('This creator profile is unavailable.');
        return;
      }
      // Known-unsupported: the endpoint would only confirm empty
      // items, so show the state (and external link) immediately.
      if (replace && seedSupport === PHOTOGRAPHER_SUPPORT.UNSUPPORTED) {
        feed.clear();
        feed.setLoading(false);
        return;
      }
      await feed.loadPage({
        targetPage,
        replace,
        fetchPage: (_page, { cursor: requestCursor } = {}) =>
          fetchPhotographerWallpapers({
            provider,
            id: photographerId,
            page: targetPage,
            pageSize: FEED_PAGE_SIZE,
            photographer: seed,
            cursor: requestCursor,
            refresh: refresh && replace,
          }),
      });
    },
    // seed is route-param identity for this screen instance;
    // feed.loadPage/clear/setLoading are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provider, photographerId, seedSupport, feed.loadPage],
  );

  useEffect(() => {
    loadPage(1, true);
  }, [loadPage]);

  const handleEndReached = () => {
    if (loading || loadingMore || footerError || !canLoadMore) {
      return;
    }
    loadPage(page + 1, false);
  };

  const handleScroll = event => {
    setShowScrollTop(shouldShowScrollTop(event.nativeEvent.contentOffset.y));
  };

  const scrollToTop = () => {
    listRef.current?.scrollToOffset({
      offset: 0,
      animated: !reducedMotion,
    });
  };

  const { openWallpaperActions, actionSheetProps } =
    useWallpaperActions(navigation);

  const openDetails = wallpaper => {
    // push (not navigate): Details stacks over the profile and Back
    // returns here, including Details -> creator -> Details chains.
    navigation.push('WallpaperDetails', {
      wallpaper,
      listContext: buildDetailsListContext(items, wallpaper, 'photographer'),
    });
  };

  const renderStateCard = ({
    icon,
    title,
    body,
    actionTitle,
    onAction,
    secondaryActionTitle,
    onSecondaryAction,
  }) => (
    <GlassCard
      variant="glass"
      padding="xl"
      style={{ marginTop: theme.spacing.sm }}
    >
      <View style={styles.emptyContent}>
        <View
          style={[
            styles.iconCircle,
            {
              backgroundColor: theme.colors.surfaceElevated,
              borderRadius: theme.radius.full,
              marginBottom: theme.spacing.md,
            },
          ]}
        >
          {icon}
        </View>
        <AppText variant="subheading" align="center">
          {title}
        </AppText>
        <AppText
          variant="caption"
          align="center"
          style={{ marginTop: theme.spacing.xs }}
        >
          {body}
        </AppText>
        {actionTitle && (
          <AppButton
            title={actionTitle}
            variant="glass"
            size="sm"
            onPress={onAction}
            style={{ marginTop: theme.spacing.md }}
          />
        )}
        {secondaryActionTitle && (
          <AppButton
            title={secondaryActionTitle}
            variant="glass"
            size="sm"
            onPress={onSecondaryAction}
            style={{ marginTop: theme.spacing.sm }}
          />
        )}
      </View>
    </GlassCard>
  );

  const renderHeader = () => (
    <View>
      <View style={styles.profileHeader}>
        {photographer?.avatarUrl ? (
          <CachedImage
            source={{ uri: photographer.avatarUrl }}
            resizeMode="cover"
            accessibilityLabel={`Avatar of ${photographer.name}`}
            style={[styles.avatar, { borderColor: theme.colors.glassBorder }]}
          />
        ) : (
          <View
            accessible
            accessibilityLabel={`No avatar provided for ${
              photographer?.name || 'this creator'
            }`}
            style={[
              styles.avatar,
              styles.avatarPlaceholder,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.glassBorder,
              },
            ]}
          >
            <AppText variant="subheading" color="primary">
              {photographerInitials(photographer?.name)}
            </AppText>
          </View>
        )}
        <View style={styles.profileText}>
          <AppText variant="heading" numberOfLines={2}>
            {photographer?.name || 'Unknown creator'}
          </AppText>
          <AppText
            variant="caption"
            color="primary"
            weight="semibold"
            style={{ marginTop: 2 }}
          >
            {`${providerName} creator`}
          </AppText>
          {support === PHOTOGRAPHER_SUPPORT.SEARCH && (
            <AppText variant="caption" style={{ marginTop: 2 }}>
              {`${providerName} has no creator listing, so these are search results for this name.`}
            </AppText>
          )}
        </View>
      </View>

      {photographer?.profileUrl && (
        <AppButton
          title={`View profile on ${providerName}`}
          variant="glass"
          size="sm"
          leftIcon={<ExternalLink size={15} color={theme.colors.text} />}
          onPress={() =>
            Linking.openURL(photographer.profileUrl).catch(() => {})
          }
          accessibilityLabel={`View ${photographer.name} on ${providerName} (opens browser)`}
          style={{ marginTop: theme.spacing.md, alignSelf: 'flex-start' }}
        />
      )}

      {!loading && !error && !isUnsupported && (
        <AppText
          variant="subheading"
          style={{
            marginTop: theme.spacing.lg,
            marginBottom: theme.spacing.sm,
          }}
        >
          {photographerSupportLabel(support, photographer?.name)}
        </AppText>
      )}
      {partial && !loading && items.length > 0 && (
        <View style={{ marginBottom: theme.spacing.sm }}>
          <AppText variant="caption" color="warning">
            {cachePartial
              ? 'You are seeing saved results from earlier, so some may be missing right now.'
              : 'Some results may be missing right now.'}
          </AppText>
          <AppButton
            title="Try again to load everything"
            variant="glass"
            size="sm"
            onPress={() => loadPage(1, true, true)}
            style={{ marginTop: theme.spacing.xs, alignSelf: 'flex-start' }}
          />
        </View>
      )}
      {cursorError && !loading && items.length > 0 && (
        <View style={{ marginBottom: theme.spacing.sm }}>
          <AppText variant="caption" color="warning">
            {cursorError.message}
          </AppText>
          <AppButton
            title={
              cursorError.restartRequired
                ? 'Refresh creator feed'
                : 'Retry loading more'
            }
            variant="glass"
            size="sm"
            onPress={() =>
              cursorError.restartRequired
                ? loadPage(1, true, true)
                : loadPage(page + 1, false)
            }
            style={{ marginTop: theme.spacing.xs, alignSelf: 'flex-start' }}
          />
        </View>
      )}
      {loading && (
        <View
          style={{ marginTop: theme.spacing.lg }}
          accessibilityLabel={`Loading wallpapers by ${
            photographer?.name || 'creator'
          }`}
        >
          <WallpaperGridSkeleton count={6} />
        </View>
      )}
    </View>
  );

  const renderEmpty = () => {
    if (loading) {
      return null;
    }
    if (error) {
      return renderStateCard({
        icon: <WifiOff size={22} color={theme.colors.warning} />,
        title: 'Could not load this creator',
        body: error,
        actionTitle: 'Retry',
        onAction: () => loadPage(1, true, true),
        secondaryActionTitle:
          canLoadMore && !footerError ? 'Load more results' : undefined,
        onSecondaryAction: () => loadPage(page + 1, false),
      });
    }
    if (isUnsupported) {
      return renderStateCard({
        icon: <UserX size={22} color={theme.colors.primary} />,
        title: `No in-app listing on ${providerName}`,
        body: photographer?.profileUrl
          ? `${providerName} does not offer a creator listing WallSync can show. Use the profile link above to see their work.`
          : `${providerName} does not offer a creator listing WallSync can show for this creator.`,
      });
    }
    return renderStateCard({
      icon: <SearchX size={22} color={theme.colors.primary} />,
      title: 'No wallpapers found',
      body:
        support === PHOTOGRAPHER_SUPPORT.SEARCH
          ? `No ${providerName} results match this creator right now.`
          : `This creator has no wallpapers WallSync can show on ${providerName} right now.`,
      actionTitle: 'Retry',
      onAction: () => loadPage(1, true, true),
      secondaryActionTitle:
        canLoadMore && !footerError ? 'Load more results' : undefined,
      onSecondaryAction: () => loadPage(page + 1, false),
    });
  };

  const renderFooter = () => {
    if (loadingMore) {
      return (
        <View style={styles.footerLoader}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
        </View>
      );
    }
    if (footerError) {
      return (
        <View style={styles.footerLoader}>
          <AppText variant="caption" color="warning" align="center">
            {footerError}
          </AppText>
          <AppButton
            title={
              cursorError?.restartRequired
                ? 'Refresh creator feed'
                : 'Retry loading more'
            }
            variant="glass"
            size="sm"
            onPress={() =>
              cursorError?.restartRequired
                ? loadPage(1, true, true)
                : loadPage(page + 1, false)
            }
            style={{ marginTop: theme.spacing.sm }}
          />
        </View>
      );
    }
    if (canLoadMore && items.length > 0) {
      return (
        <View style={styles.footerLoader}>
          <AppButton
            title="Load more results"
            variant="glass"
            size="sm"
            onPress={() => loadPage(page + 1, false)}
          />
        </View>
      );
    }
    return null;
  };

  return (
    <ScreenContainer>
      <View style={styles.topBar}>
        <IconButton
          icon={<ArrowLeft size={20} color={theme.colors.text} />}
          accessibilityLabel="Go back"
          onPress={() => navigation.goBack()}
        />
        <AppText
          variant="label"
          color="primary"
          style={{ marginLeft: theme.spacing.sm, letterSpacing: 1.1 }}
        >
          {providerName.toUpperCase()} CREATOR
        </AppText>
      </View>

      <MasonryWallpaperGrid
        ref={listRef}
        items={loading || error ? [] : items}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.45}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={renderFooter()}
        contentContainerStyle={{
          paddingTop: theme.spacing.md,
          paddingBottom: insets.bottom + theme.spacing.xl,
        }}
        isFavorite={isFavorite}
        onToggleFavorite={item => isReady && toggleFavorite(item)}
        onPress={openDetails}
        onLongPress={openWallpaperActions}
      />

      <ScrollTopFab
        visible={showScrollTop}
        onPress={scrollToTop}
        bottomOffset={Math.max(insets.bottom, theme.spacing.sm) + 16}
      />
      <WallpaperActionSheet {...actionSheetProps} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 8,
  },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileText: {
    flex: 1,
    marginLeft: 14,
  },
  emptyContent: {
    alignItems: 'center',
  },
  iconCircle: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: 'center',
  },
});
