import React, { useMemo } from 'react';
import {
  NavigationContainer,
  DarkTheme,
  DefaultTheme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '../../hooks/useTheme';
import { MainTabNavigator } from './MainTabNavigator';
import { WallpaperDetailsScreen } from '../../features/wallpaper-details/screens/WallpaperDetailsScreen';
import { LicencesScreen } from '../../features/settings/screens/LicencesScreen';

const Stack = createNativeStackNavigator();

export function RootNavigator() {
  const { theme, isDark } = useTheme();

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
    <NavigationContainer theme={navigationTheme}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          animation: 'fade',
        }}
      >
        <Stack.Screen name="MainTabs" component={MainTabNavigator} />
        <Stack.Screen
          name="Licences"
          component={LicencesScreen}
          options={{ animation: 'slide_from_right' }}
        />
        <Stack.Screen
          name="WallpaperDetails"
          component={WallpaperDetailsScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
