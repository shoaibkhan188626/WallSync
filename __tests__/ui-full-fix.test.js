import fs from 'fs';
import { colors } from '../src/theme/color';

const read = p => fs.readFileSync(p, 'utf8');

function luminance(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
  const lin = rgb.map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('light primaryMuted contrast at least 4.5:1 on white', () => {
  expect(contrast(colors.light.primaryMuted, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  expect(colors.dark.overlayText).toBeTruthy();
  expect(colors.light.onPrimary).toBeTruthy();
});

test('touch targets: button/icon/search/card heart reach 48dp', () => {
  expect(read('src/components/ui/AppButton.jsx')).toContain('minHeight: 48');
  const icon = read('src/components/ui/IconButton.jsx');
  expect(icon).toContain('sm: 44');
  expect(icon).toContain('48 - dimension');
  expect(read('src/components/ui/SearchInput.jsx')).toContain('hitSlop={11}');
  const card = read('src/components/ui/WallpaperCard.jsx');
  expect(card).toContain('hitSlop={6}');
  expect(card).not.toContain('providerBadge');
});

test('copy is user language and favourite spelling in details', () => {
  const all = [
    'src/features/search/screens/SearchScreen.jsx',
    'src/features/discover/screens/DiscoverScreen.jsx',
    'src/features/settings/screens/SettingsScreen.jsx',
    'src/features/wallpaper-details/components/DetailsTopBar.jsx',
  ].map(read).join('\n');
  expect(all).not.toContain('Multi-Source Index');
  expect(all).not.toContain('Wallpaper Engine Ready');
  expect(all).not.toContain('Save favorite');
  expect(all).toContain('favourites');
});

test('discover dismissal, coachmark, settings collapsible, reduced motion', () => {
  const discover = read('src/features/discover/screens/DiscoverScreen.jsx');
  expect(discover).toContain('discover_auto_rotation_card_dismissed_v1');
  expect(discover).toContain('discover_long_press_hint_seen_v1');
  expect(discover).toContain('tabPress');
  const settings = read('src/features/settings/screens/SettingsScreen.jsx');
  expect(settings).toContain('CollapsibleSection');
  expect(settings).toContain('accessibilityState={{ expanded }}');
  expect(read('src/hooks/useReducedMotion.js')).toContain('isReduceMotionEnabled');
  expect(read('src/components/ui/AppText.jsx')).toContain('maxFontSizeMultiplier');
});

test('details top bar slim, actions in bottom sheet', () => {
  const top = read('src/features/wallpaper-details/components/DetailsTopBar.jsx');
  expect(top).not.toContain('Share2');
  expect(top).not.toContain('FolderPlus');
  const sheet = read('src/features/wallpaper-details/components/DetailsBottomSheet.jsx');
  for (const label of ['Share', 'Collection', 'Info', 'Preview', 'Reset zoom']) {
    expect(sheet).toContain(label);
  }
});

// --- Behavioural tests (WS67): render real components and drive
// interactions instead of only asserting source text. ---
import React from 'react';
import { AccessibilityInfo, Modal, ScrollView } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { createTheme } from '../src/theme';
import { AppButton } from '../src/components/ui/AppButton';
import { AppText } from '../src/components/ui/AppText';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import { ApplySheet } from '../src/features/wallpaper-details/components/ApplySheet';
import { SettingsScreen } from '../src/features/settings/screens/SettingsScreen';

const mockVaultMounts = { mounts: 0, unmounts: 0 };
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: ({ children }) => children,
}));
jest.mock('../src/features/automation/components/AutomationPanel', () => ({
  AutomationPanel: () => null,
}));
jest.mock('../src/features/history/components/HistoryPanel', () => ({
  HistoryPanel: () => null,
}));
jest.mock('../src/features/vault/components/VaultPanel', () => {
  const ReactMock = require('react');
  return {
    VaultPanel: ({ onStatusChange }) => {
      ReactMock.useEffect(() => {
        mockVaultMounts.mounts += 1;
        onStatusChange?.({
          busy: true,
          progress: { done: 1, total: 3 },
          message: '',
        });
        return () => {
          mockVaultMounts.unmounts += 1;
        };
      }, [onStatusChange]);
      return null;
    },
  };
});
jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => ({
    enabled: true,
    intervalHours: 6,
    sourceType: 'favourites',
    target: 'both',
  })),
}));

const renderWithTheme = async element => {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>{element}</ThemeProvider>,
    );
  });
  return renderer;
};

const flattenStyle = style =>
  (Array.isArray(style) ? style.flat(Infinity) : [style]).filter(Boolean);

describe('behaviour: targets, scrim, font cap', () => {
  test('medium AppButton is a 48dp target and presses', async () => {
    const onPress = jest.fn();
    const renderer = await renderWithTheme(
      <AppButton title="Rotate Now" size="md" onPress={onPress} />,
    );
    const button = renderer.root
      .findAllByProps({ accessibilityRole: 'button' })
      .find(node => node.props.onPress);
    const styles = flattenStyle(button.props.style({ pressed: false }));
    expect(Math.max(...styles.map(s => s.minHeight || 0))).toBeGreaterThanOrEqual(48);
    await ReactTestRenderer.act(async () => button.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('card title scrim keeps white text >=4.5:1 over a white wallpaper', async () => {
    const onToggleFavorite = jest.fn();
    const renderer = await renderWithTheme(
      <WallpaperCard
        wallpaper={{
          id: 'w1',
          source: {
            provider: 'nasa',
            previewUrl: 'https://example.org/p.jpg',
            originalUrl: 'https://example.org/o.jpg',
            photographer: 'Jane',
          },
          metadata: { title: 'Bright', dominantColor: '#FFFFFF' },
        }}
        onPress={() => {}}
        onToggleFavorite={onToggleFavorite}
      />,
    );
    const alphas = renderer.root
      .findAll(node => node.props?.style)
      .flatMap(node => flattenStyle(node.props.style))
      .map(style => style.backgroundColor)
      .filter(c => typeof c === 'string')
      .filter(c => c.startsWith('rgba(9, 11, 16,'))
      .map(c => parseFloat(c.split(',')[3]));
    expect(alphas.length).toBeGreaterThanOrEqual(3);
    const cumulative = 1 - alphas.reduce((acc, a) => acc * (1 - a), 1);
    // 65-70%+ backing at the title (WS63).
    expect(cumulative).toBeGreaterThanOrEqual(0.65);
    const bg = [9, 11, 16].map(c => 255 * (1 - cumulative) + c * cumulative);
    const lin = bg.map(v => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    const bgLum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    expect(1.05 / (bgLum + 0.05)).toBeGreaterThanOrEqual(4.5);

    const heart = renderer.root.findByProps({
      accessibilityLabel: 'Add to favourites',
    });
    await ReactTestRenderer.act(async () => heart.props.onPress());
    expect(onToggleFavorite).toHaveBeenCalledWith('w1');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('AppText allows 2.0 font scaling by default', async () => {
    const renderer = await renderWithTheme(<AppText>Hello</AppText>);
    const multipliers = renderer.root
      .findAll(node => node.props?.children === 'Hello')
      .map(node => node.props.maxFontSizeMultiplier)
      .filter(v => typeof v === 'number');
    expect(Math.max(...multipliers)).toBeGreaterThanOrEqual(2);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('behaviour: reduced motion + settings', () => {
  const setReducedMotion = value => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(value);
    jest
      .spyOn(AccessibilityInfo, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() });
  };
  afterEach(() => jest.restoreAllMocks());

  test('modal animation is none under reduced motion', async () => {
    setReducedMotion(true);
    const renderer = await renderWithTheme(
      <ApplySheet
        applySheetVisible
        setApplySheetVisible={() => {}}
        theme={createTheme('dark')}
        handleApplyTarget={() => {}}
      />,
    );
    // Flush the async reduced-motion read.
    await ReactTestRenderer.act(async () => {});
    expect(renderer.root.findByType(Modal).props.animationType).toBe('none');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });

  test('settings: vault stays mounted collapsed, summary shows progress, tab re-tap scrolls', async () => {
    setReducedMotion(true);
    mockVaultMounts.mounts = 0;
    mockVaultMounts.unmounts = 0;
    let tabPressHandler;
    const navigation = {
      navigate: jest.fn(),
      isFocused: () => true,
      addListener: (event, handler) => {
        if (event === 'tabPress') tabPressHandler = handler;
        return () => {};
      },
    };
    const renderer = await renderWithTheme(
      <SettingsScreen navigation={navigation} />,
    );
    await ReactTestRenderer.act(async () => {});

    // Auto-rotation status visible in summary (dismissed-card case).
    const texts = renderer.root
      .findAll(node => typeof node.props?.children === 'string')
      .map(node => node.props.children);
    expect(texts.some(t => t.startsWith('On — every 6h'))).toBe(true);

    const pressSection = async label => {
      const node = renderer.root
        .findAllByProps({ accessibilityLabel: label })
        .find(n => n.props.onPress);
      await ReactTestRenderer.act(async () => node.props.onPress());
    };
    await pressSection('Offline Vault');
    expect(mockVaultMounts.mounts).toBe(1);
    await pressSection('Offline Vault');
    // Collapsed: still mounted, progress in the summary (WS68).
    expect(mockVaultMounts.unmounts).toBe(0);
    const textsAfter = renderer.root
      .findAll(node => typeof node.props?.children === 'string')
      .map(node => node.props.children);
    expect(textsAfter).toContain('Downloading 1/3…');

    const scrollView = renderer.root.findByType(ScrollView);
    const scrollTo = jest.fn();
    if (scrollView.instance) {
      scrollView.instance.scrollTo = scrollTo;
    }
    await ReactTestRenderer.act(async () => {
      tabPressHandler({ defaultPrevented: false });
    });
    if (scrollView.instance) {
      expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    }
    // Cancelled tabPress must not scroll (WS70).
    scrollTo.mockClear();
    await ReactTestRenderer.act(async () => {
      tabPressHandler({ defaultPrevented: true });
    });
    expect(scrollTo).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
