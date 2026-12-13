import { apiRequest } from './apiClient';
import { MOCK_WALLPAPERS } from './mockWallpapers';

function filterMockCatalog({ category = 'all', provider = 'all', query = '' }) {
  const normalizedQuery = query.trim().toLowerCase();

  return MOCK_WALLPAPERS.filter(item => {
    if (provider !== 'all' && item.source.provider !== provider) {
      return false;
    }
    if (category !== 'all' && !item.metadata.categories.includes(category)) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    const haystack = [
      item.metadata.title,
      item.source.photographer,
      item.source.provider,
      ...(item.metadata.tags || []),
      ...(item.metadata.categories || []),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

export async function fetchDiscoverWallpapers({
  category = 'all',
  provider = 'all',
  page = 1,
  pageSize = 20,
} = {}) {
  try {
    const params = new URLSearchParams({
      category,
      provider,
      page: String(page),
      pageSize: String(pageSize),
    });

    const response = await apiRequest(`/v1/discover?${params.toString()}`);
    const liveItems = response.data || [];

    if (liveItems.length === 0 && page === 1) {
      const fallbackItems = filterMockCatalog({ category, provider });
      return {
        items: fallbackItems,
        meta: { count: fallbackItems.length, page },
        isOfflineFallback: true,
        warning: 'Upstream providers returned empty — showing curated catalog.',
      };
    }

    return {
      items: liveItems,
      meta: response.meta || {},
      isOfflineFallback: false,
    };
  } catch (error) {
    const fallbackItems =
      page === 1 ? filterMockCatalog({ category, provider }) : [];
    return {
      items: fallbackItems,
      meta: { count: fallbackItems.length, page },
      isOfflineFallback: true,
      warning: error?.message || 'Using offline catalog',
    };
  }
}

export async function searchRemoteWallpapers({
  query = '',
  category = 'all',
  provider = 'all',
  page = 1,
  pageSize = 20,
} = {}) {
  try {
    const params = new URLSearchParams({
      q: query.trim(),
      category,
      provider,
      page: String(page),
      pageSize: String(pageSize),
    });

    const response = await apiRequest(`/v1/search?${params.toString()}`);
    const liveItems = response.data || [];

    if (liveItems.length === 0 && page === 1) {
      const fallbackItems = filterMockCatalog({ category, provider, query });
      return {
        items: fallbackItems,
        meta: { count: fallbackItems.length, page },
        isOfflineFallback: true,
      };
    }

    return {
      items: liveItems,
      meta: response.meta || {},
      isOfflineFallback: false,
    };
  } catch (error) {
    const fallbackItems =
      page === 1 ? filterMockCatalog({ category, provider, query }) : [];
    return {
      items: fallbackItems,
      meta: { count: fallbackItems.length, page },
      isOfflineFallback: true,
      warning: error?.message || 'Using offline catalog',
    };
  }
}

export async function trackProviderDownload(wallpaper) {
  if (!wallpaper?.source?.provider) {
    return null;
  }

  try {
    const response = await apiRequest(
      `/v1/wallpapers/${encodeURIComponent(
        wallpaper.source.provider,
      )}/download`,
      {
        method: 'POST',
        body: JSON.stringify({
          wallpaperId: wallpaper.id,
          downloadUrl: wallpaper.source.downloadUrl,
        }),
      },
    );
    return response.data;
  } catch {
    return null;
  }
}
