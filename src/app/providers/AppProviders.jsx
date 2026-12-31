import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import {
  markQueryRestoreComplete,
  QUERY_CACHE_MAX_AGE_MS,
  queryClient,
  queryPersister,
  shouldPersistQuery,
} from '../../services/queryClient';
import { ThemeProvider } from './ThemeProvider';
import { FavoritesProvider } from './FavoritesProvider';
import { AutomationSyncProvider } from '../../features/automation/AutomationSyncProvider';

export function AppProviders({ children }) {
  return (
    <SafeAreaProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          maxAge: QUERY_CACHE_MAX_AGE_MS,
          buster: 'wallsync-query-cache-v1',
          dehydrateOptions: {
            shouldDehydrateQuery: shouldPersistQuery,
          },
        }}
        onSuccess={markQueryRestoreComplete}
        onError={markQueryRestoreComplete}
      >
        <ThemeProvider>
          <FavoritesProvider>
            <AutomationSyncProvider>{children}</AutomationSyncProvider>
          </FavoritesProvider>
        </ThemeProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}
