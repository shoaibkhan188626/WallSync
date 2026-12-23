/**
 * Discover header (live testing, 2026-12-15): no search field on
 * Discover — the dedicated Search tab owns search. The title and
 * the sliders shortcut into Search stay, and the provider chip row
 * from PR #17 still renders below the header.
 */
import React from 'react';
import { TextInput } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { DiscoverScreen } from '../src/features/discover/screens/DiscoverScreen';
import { AutomationSyncContext } from '../src/features/automation/AutomationSyncContext';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: callback => {
    require('react').useEffect(callback, [callback]);
  },
}));

jest.mock('../src/services/wallpaperApi', () => ({
  fetchDiscoverWallpapers: jest.fn(async () => ({
    items: [],
    meta: { hasMore: false },
    isOfflineFallback: false,
    fetchFailed: false,
    warning: null,
  })),
}));

jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => null),
}));

async function renderDiscover() {
  const navigation = { navigate: jest.fn() };
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <DiscoverScreen navigation={navigation} />
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  return { root: renderer.root, renderer, navigation };
}

test('Discover header has no search field', async () => {
  const { root, renderer } = await renderDiscover();
  const searchFields = root
    .findAllByType(TextInput)
    .filter(node => node.props.placeholder === 'Search');
  expect(searchFields).toHaveLength(0);
  await ReactTestRenderer.act(async () => {
    renderer.unmount();
  });
});

test('Discover header keeps title, sliders shortcut and provider row', async () => {
  const { root, renderer, navigation } = await renderDiscover();

  const titles = root.findAll(
    node => node.props && node.props.children === 'Discover',
  );
  expect(titles.length).toBeGreaterThan(0);

  const sliders = root.findAllByProps({
    accessibilityLabel: 'Show filters',
  });
  expect(sliders.length).toBeGreaterThan(0);
  const pressable = sliders.find(node => node.props.onPress);
  await ReactTestRenderer.act(async () => {
    pressable.props.onPress();
  });
  expect(navigation.navigate).not.toHaveBeenCalled();

  const providerChips = root.findAll(
    node =>
      node.props &&
      typeof node.props.accessibilityLabel === 'string' &&
      node.props.accessibilityLabel.startsWith('Provider'),
  );
  expect(providerChips.length).toBeGreaterThan(0);

  await ReactTestRenderer.act(async () => {
    renderer.unmount();
  });
});


test('WS83 Discover shows neutral loading, not false off, during hydration', async () => {
  const navigation = { navigate: jest.fn() };
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <AutomationSyncContext.Provider
            value={{ loaded: false, loadError: '', config: { enabled: true } }}>
            <DiscoverScreen navigation={navigation} />
          </AutomationSyncContext.Provider>
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  const texts = renderer.root
    .findAll(node => typeof node.props?.children === 'string')
    .map(node => node.props.children);
  expect(texts).toContain('Loading auto-rotation settings…');
  expect(texts.some(text => text.startsWith('Auto-rotation off'))).toBe(false);
  await ReactTestRenderer.act(async () => {
    renderer.unmount();
  });
});
