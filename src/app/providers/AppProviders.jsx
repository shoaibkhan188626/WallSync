import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from './ThemeProvider';
import { FavoritesProvider } from './FavoritesProvider';

export function AppProviders({ children }) {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <FavoritesProvider>{children}</FavoritesProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
