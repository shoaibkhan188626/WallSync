import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  FlatList,
  Image,
  Linking,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  ExternalLink,
  SearchX,
  UserX,
  WifiOff,
} from 'lucide-react-native';
import { useTheme } from '../../../hooks/useTheme';
import { useFavorites } from '../../../hooks/useFavorites';
import { fetchPhotographerWallpapers } from '../../../services/wallpaperApi';
import { providerLabel } from '../../../utils/attribution';
import { buildDetailsListContext } from '../../../utils/detailsSwipe';
import { IMAGE_HEADERS } from '../../../utils/constants';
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
  WallpaperCard,
  WallpaperGridSkeleton,
} from '../../../components';
import { shouldShowScrollTop } from '../../../components/ui/ScrollTopFab';
import { useWallpaperActions } from '../../wallpaper-actions/useWallpaperActions';
import { WallpaperActionSheet } from '../../wallpaper-actions/components/WallpaperActionSheet';

const PAGE_SIZE = 20;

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
  const { isFavorite, toggleFavorite, isReady } = useFavorites();
  const insets = useSafeAreaInsets();

  const seed = normalizePhotographerInfo(route?.params?.photographer);
  const [photographer, setPhotographer] = useState(seed);
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [partial, setPartial] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [loadMoreError, setLoadMoreError] = useState(null);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const requestSeqRef = useRef(0);
  const listRef = useRef(null);
  const provider = seed?.provider;
  const photographerId = seed?.id;
  const seedSupport = seed?.support;
  const support = photographer?.support ?? seedSupport;
  const isUnsupported = support === PHOTOGRAPHER_SUPPORT.UNSUPPORTED;
  const providerName = providerLabel(provider) || provider || 'Provider';

  const loadPage = useCallback(
    async (targetPage, replace) => {
      if (!provider || !photographerId) {
        setLoading(false);
        setError('This creator profile is unavailable.');
        return;
      }
      // Known-unsupported: the endpoint would only confirm empty
      // items, so show the state (and external link) immediately.
      if (replace && seedSupport === PHOTOGRAPHER_SUPPORT.UNSUPPORTED) {
        setItems([]);
        setHasMore(false);
        setLoading(false);
        return;
      }
      const seq = ++requestSeqRef.current;
      if (replace) {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
        setLoadMoreError(null);
      }
      const response = await fetchPhotographerWallpapers({
        provider,
        id: photographerId,
        page: targetPage,
        pageSize: PAGE_SIZE,
        photographer: seed,
      });
      if (seq !== requestSeqRef.current) {
        return;
      }
      if (response.photographer) {
        setPhotographer(response.photographer);
      }
      if (response.fetchFailed) {
        if (replace) {
          setItems([]);
          setHasMore(false);
          setError(response.warning || 'Could not load this creator.');
        } else {
          // Keep the loaded grid; the footer offers the retry.
          setLoadMoreError(
            response.warning || 'Could not load more wallpapers.',
          );
        }
      } else {
        setItems(prev => {
          if (replace) {
            return response.items;
          }
          const existingIds = new Set(prev.map(item => item.id));
          return [
            ...prev,
            ...response.items.filter(item => !existingIds.has(item.id)),
          ];
        });
        setPage(response.page || targetPage);
        setHasMore(Boolean(response.hasMore));
        setPartial(Boolean(response.partial));
      }
      setLoading(false);
      setLoadingMore(false);
    },
    // seed is route-param identity for this screen instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provider, photographerId, seedSupport],
  );

  useEffect(() => {
    loadPage(1, true);
  }, [loadPage]);

  const handleEndReached = () => {
    if (loading || loadingMore || loadMoreError || !hasMore || page >= 100) {
      return;
    }
    loadPage(page + 1, false);
  };

  const handleScroll = event => {
    setShowScrollTop(shouldShowScrollTop(event.nativeEvent.contentOffset.y));
  };

  const scrollToTop = () => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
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

  const renderStateCard = ({ icon, title, body, actionTitle, onAction }) => (
    <GlassCard variant="glass" padding="xl" style={{ marginTop: theme.spacing.sm }}>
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
      </View>
    </GlassCard>
  );

  const renderHeader = () => (
    <View>
      <View style={styles.profileHeader}>
        {photographer?.avatarUrl ? (
          <Image
            source={{ uri: photographer.avatarUrl, headers: IMAGE_HEADERS }}
            resizeMode="cover"
            resizeMethod="resize"
            fadeDuration={0}
            accessibilityLabel={`Avatar of ${photographer.name}`}
            style={[
              styles.avatar,
              { borderColor: theme.colors.glassBorder },
            ]}
          />
        ) : (
          <View
            accessible
            accessibilityLabel={`No avatar provided for ${photographer?.name || 'this creator'}`}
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
          style={{ marginTop: theme.spacing.lg, marginBottom: theme.spacing.sm }}
        >
          {photographerSupportLabel(support, photographer?.name)}
        </AppText>
      )}
      {partial && !loading && items.length > 0 && (
        <AppText
          variant="caption"
          color="warning"
          style={{ marginBottom: theme.spacing.sm }}
        >
          Some results may be missing right now.
        </AppText>
      )}
      {loading && (
        <View
          style={{ marginTop: theme.spacing.lg }}
          accessibilityLabel={`Loading wallpapers by ${photographer?.name || 'creator'}`}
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
        onAction: () => loadPage(1, true),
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
      onAction: () => loadPage(1, true),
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
    if (loadMoreError) {
      return (
        <View style={styles.footerLoader}>
          <AppText variant="caption" color="warning" align="center">
            {loadMoreError}
          </AppText>
          <AppButton
            title="Retry loading more"
            variant="glass"
            size="sm"
            onPress={() => loadPage(page + 1, false)}
            style={{ marginTop: theme.spacing.sm }}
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

      <FlatList
        ref={listRef}
        data={loading || error ? [] : items}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        keyExtractor={item => item.id}
        numColumns={2}
        showsVerticalScrollIndicator={false}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.45}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={renderFooter()}
        columnWrapperStyle={styles.columnWrapper}
        contentContainerStyle={{
          paddingTop: theme.spacing.md,
          paddingBottom: insets.bottom + theme.spacing.xl,
        }}
        renderItem={({ item }) => (
          <WallpaperCard
            wallpaper={item}
            isFavorite={isFavorite(item.id)}
            onToggleFavorite={() => isReady && toggleFavorite(item)}
            onPress={openDetails}
            onLongPress={openWallpaperActions}
            style={styles.gridItem}
          />
        )}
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
  columnWrapper: {
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  gridItem: {
    width: '48.2%',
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
