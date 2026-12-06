import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createTheme } from '../../theme';

const THEME_STORAGE_KEY = '@wallsync/theme_mode';
const VALID_PREFERENCES = ['dark', 'light', 'system'];

export const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const systemColorScheme = useColorScheme();
  const [themePreference, setThemePreference] = useState('system');
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const loadSavedTheme = async () => {
      try {
        const saved = await AsyncStorage.getItem(THEME_STORAGE_KEY);
        if (isMounted && saved && VALID_PREFERENCES.includes(saved)) {
          setThemePreference(saved);
        }
      } catch (error) {
        console.warn('[ThemeProvider] Failed to load saved theme:', error);
      } finally {
        if (isMounted) {
          setIsReady(true);
        }
      }
    };

    loadSavedTheme();

    return () => {
      isMounted = false;
    };
  }, []);

  const setThemeMode = useCallback(async nextPreference => {
    if (!VALID_PREFERENCES.includes(nextPreference)) {
      return;
    }

    setThemePreference(nextPreference);
    try {
      await AsyncStorage.setItem(THEME_STORAGE_KEY, nextPreference);
    } catch (error) {
      console.warn('[ThemeProvider] Failed to persist theme:', error);
    }
  }, []);

  const resolvedMode = useMemo(() => {
    if (themePreference === 'system') {
      return systemColorScheme === 'light' ? 'light' : 'dark';
    }
    return themePreference;
  }, [themePreference, systemColorScheme]);

  const toggleTheme = useCallback(() => {
    const nextMode = resolvedMode === 'dark' ? 'light' : 'dark';
    setThemeMode(nextMode);
  }, [resolvedMode, setThemeMode]);

  const theme = useMemo(() => createTheme(resolvedMode), [resolvedMode]);

  const value = useMemo(
    () => ({
      theme,
      mode: resolvedMode,
      themePreference,
      isDark: resolvedMode === 'dark',
      setThemeMode,
      toggleTheme,
      isReady,
    }),
    [theme, resolvedMode, themePreference, setThemeMode, toggleTheme, isReady],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
