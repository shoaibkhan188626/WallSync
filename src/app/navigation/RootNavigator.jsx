import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import {
  NavigationContainer,
  useNavigationContainerRef,
  DarkTheme,
  DefaultTheme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '../../hooks/useTheme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { MainTabNavigator } from './MainTabNavigator';
import { WallpaperDetailsScreen } from '../../features/wallpaper-details/screens/WallpaperDetailsScreen';
import { PhotographerScreen } from '../../features/photographer/screens/PhotographerScreen';
import { LicencesScreen } from '../../features/settings/screens/LicencesScreen';
import { ImportScreen } from '../../features/import/screens/ImportScreen';
import {
  getPendingImport,
  getPendingOpenTarget,
} from '../../services/shareService';

const Stack = createNativeStackNavigator();

export function RootNavigator() {
  const { theme, isDark } = useTheme();
  const reducedMotion = useReducedMotion();
  const navigationRef = useNavigationContainerRef();
  const lastImportPathRef = useRef(null);

  // Phase C share-in + QS tile: check for a pending shared image or an
  // "open Settings" request on cold start and every app activation
  // (warm-start SEND intents land while the app is backgrounded).
  const checkPendingIntents = useCallback(async () => {
    if (!navigationRef.isReady()) return;
    const openTarget = await getPendingOpenTarget();
    if (openTarget === 'settings') {
      navigationRef.navigate('MainTabs', { screen: 'Settings' });
    }
    const pending = await getPendingImport();
    if (!pending) return;
    if (pending.error) {
      Alert.alert('Could not import image', pending.error);
      return;
    }
    if (pending.path && pending.path !== lastImportPathRef.current) {
      lastImportPathRef.current = pending.path;
      navigationRef.navigate('ImportWallpaper', {
        imported: { ...pending, importedAt: Date.now() },
      });
    }
  }, [navigationRef]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') checkPendingIntents();
    });
    return () => subscription.remove();
  }, [checkPendingIntents]);

  const navigationTheme = useMemo(() => {
    const baseTheme = isDark ? DarkTheme : DefaultTheme;
    return {
      ...baseTheme,
      dark: isDark,
      colors: {
        ...baseTheme.colors,
        primary: theme.colors.primary,
        background: theme.colors.background,
        card: theme.colors.surface,
        text: theme.colors.text,
        border: theme.colors.glassBorder,
        notification: theme.colors.accent,
      },
    };
  }, [theme, isDark]);

  return (
    <NavigationContainer ref={navigationRef} theme={navigationTheme} onReady={checkPendingIntents}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          animation: reducedMotion ? 'none' : 'fade',
        }}
      >
        <Stack.Screen name="MainTabs" component={MainTabNavigator} />
        <Stack.Screen
          name="Licences"
          component={LicencesScreen}
          options={{
            animation: reducedMotion ? 'none' : 'slide_from_right',
          }}
        />
        <Stack.Screen
          name="ImportWallpaper"
          component={ImportScreen}
          options={{
            animation: reducedMotion ? 'none' : 'slide_from_bottom',
          }}
        />
        <Stack.Screen
          name="WallpaperDetails"
          component={WallpaperDetailsScreen}
          options={{
            animation: reducedMotion ? 'none' : 'slide_from_bottom',
          }}
        />
        {/* Stacked like Details so Details -> creator -> Details
            chains push/pop naturally and Back returns to the
            profile. */}
        <Stack.Screen
          name="Photographer"
          component={PhotographerScreen}
          options={{
            animation: reducedMotion ? 'none' : 'slide_from_right',
          }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
