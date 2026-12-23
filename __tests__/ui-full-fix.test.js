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

test('WS74/75/77: reduced-motion nav, provider config, 48dp licence, dismiss margins', () => {
  const nav = read('src/app/navigation/RootNavigator.jsx');
  expect(nav).toContain('useReducedMotion');
  expect(nav).toContain("reducedMotion ? 'none' : 'fade'");
  expect(nav).toContain("reducedMotion ? 'none' : 'slide_from_right'");
  expect(nav).toContain("reducedMotion ? 'none' : 'slide_from_bottom'");
  for (const screen of [
    'src/features/settings/screens/SettingsScreen.jsx',
    'src/features/discover/screens/DiscoverScreen.jsx',
  ]) {
    const src = read(screen);
    expect(src).toContain('AutomationSyncContext');
    expect(src).not.toContain('loadAutomation');
  }
  expect(read('src/features/vault/components/VaultPanel.jsx')).not.toContain(
    'syncAutomation',
  );
  const detailsStyles = read(
    'src/features/wallpaper-details/components/detailsStyles.js',
  );
  expect(detailsStyles).toMatch(/licenceItem:\s*\{[^}]*minHeight: 48/);
  const discover = read('src/features/discover/screens/DiscoverScreen.jsx');
  expect(discover).not.toContain('marginRight: -');
  expect(discover).not.toContain('marginLeft: -');
  expect(discover).not.toContain('marginTop: -');
  expect(discover).not.toContain('marginBottom: -');
});

// --- Behavioural tests (WS67): render real components and drive
// interactions instead of only asserting source text. ---
import React from 'react';
import { AccessibilityInfo, Modal, ScrollView, StyleSheet } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { createTheme } from '../src/theme';
import { AppButton } from '../src/components/ui/AppButton';
import { AppText } from '../src/components/ui/AppText';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import { ApplySheet } from '../src/features/wallpaper-details/components/ApplySheet';
import { SettingsScreen } from '../src/features/settings/screens/SettingsScreen';
import { AutomationSyncContext } from '../src/features/automation/AutomationSyncContext';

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

const renderWithTheme = async element => {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>{element}</ThemeProvider>,
    );
  });
  return renderer;
};

// StyleSheet.flatten resolves registered style IDs (scrim bands)
// as well as inline objects; without it only inline styles (the
// favourite button) were visible to assertions.
const flattenStyle = style => {
  const flat = StyleSheet.flatten(style);
  return flat ? [flat] : [];
};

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

  test('WS73 card scrim backs whole title >=4.5:1 at 1x and 2x font', async () => {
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
    // Scrim elements ONLY: absolutely-positioned bands. The
    // favourite button (same rgba, not absolute) must not inflate
    // the backing calculation (previous false positive).
    const bands = renderer.root
      .findAll(node => node.props?.style)
      .flatMap(node => flattenStyle(node.props.style))
      .filter(
        style =>
          style.position === 'absolute' &&
          typeof style.backgroundColor === 'string' &&
          style.backgroundColor.startsWith('rgba(9, 11, 16,'),
      )
      .map(style => ({
        top:
          typeof style.top === 'string'
            ? parseFloat(style.top) / 100
            : style.top || 0,
        alpha: parseFloat(style.backgroundColor.split(',')[3]),
      }))
      // Composite + host nodes duplicate each band; dedupe.
      .filter(
        (band, index, all) =>
          all.findIndex(b => b.top === band.top && b.alpha === band.alpha) ===
          index,
      );
    expect(bands).toHaveLength(3);

    // Actual overlayText token, not assumed pure white.
    const token = colors.dark.overlayText;
    expect(token).toBe('#F4F5F8');
    const titleNode = renderer.root
      .findAll(node => node.props?.children === 'Bright')
      .find(node => flattenStyle(node.props.style).some(st => st.color));
    expect(
      flattenStyle(titleNode.props.style).some(st => st.color === token),
    ).toBe(true);

    const rgbLuminance = rgb => {
      const lin = rgb.map(v => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    };
    // Footer geometry (WallpaperCard styles): paddingTop 30,
    // paddingBottom 10, caption lineHeight 20 at 1x. The weakest
    // point of the title is its top edge (bands darken downward),
    // at 50% of the footer at 1x and 37.5% at 2x font scaling.
    for (const scale of [1, 2]) {
      const footerHeight = 30 + 10 + 20 * scale;
      const titleTop = 30 / footerHeight;
      const titleBottom = (30 + 20 * scale) / footerHeight;
      for (const y of [titleTop, titleBottom]) {
        const cumulative =
          1 -
          bands
            .filter(band => band.top <= y)
            .reduce((acc, band) => acc * (1 - band.alpha), 1);
        expect(cumulative).toBeGreaterThanOrEqual(0.65);
        const bg = [9, 11, 16].map(
          c => 255 * (1 - cumulative) + c * cumulative,
        );
        const ratio =
          (luminance(token) + 0.05) / (rgbLuminance(bg) + 0.05);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      }
    }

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

  test('settings: live provider summary, vault TalkBack progress, deterministic re-tap', async () => {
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
    const syncValue = intervalHours => ({
      loaded: true,
      loadError: '',
      config: {
        enabled: true,
        intervalHours,
        sourceType: 'favourites',
        target: 'both',
      },
    });
    const tree = intervalHours => (
      <ThemeProvider>
        <AutomationSyncContext.Provider value={syncValue(intervalHours)}>
          <SettingsScreen navigation={navigation} />
        </AutomationSyncContext.Provider>
      </ThemeProvider>
    );
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(tree(6));
    });
    const texts = () =>
      renderer.root
        .findAll(node => typeof node.props?.children === 'string')
        .map(node => node.props.children);
    // Summary from provider config (WS75), no storage read.
    expect(texts().some(t => t.startsWith('On — every 6h'))).toBe(true);
    // Live update while editing: config change re-renders summary
    // without any expand/collapse reload.
    await ReactTestRenderer.act(async () => {
      renderer.update(tree(12));
    });
    expect(texts().some(t => t.startsWith('On — every 12h'))).toBe(true);

    const pressSection = async label => {
      const node = renderer.root
        .findAllByProps({ accessibilityLabel: label })
        .find(n => n.props.onPress);
      await ReactTestRenderer.act(async () => node.props.onPress());
    };
    await pressSection('Offline Vault');
    expect(mockVaultMounts.mounts).toBe(1);
    await pressSection('Offline Vault');
    // Collapsed: still mounted, progress in summary (WS68) and in
    // the TalkBack accessibility value (WS79).
    expect(mockVaultMounts.unmounts).toBe(0);
    expect(texts()).toContain('Downloading 1/3…');
    const vaultHeader = renderer.root
      .findAllByProps({ accessibilityLabel: 'Offline Vault' })
      .find(n => n.props.onPress);
    expect(vaultHeader.props.accessibilityValue).toEqual({
      text: 'Downloading 1/3…',
    });
    expect(vaultHeader.props.accessibilityState).toEqual({
      expanded: false,
    });

    // Deterministic re-tap (WS78): unconditional assertion via
    // ScrollView prototype, flushed past the deferred dispatch.
    expect(typeof ScrollView.prototype.scrollTo).toBe('function');
    const scrollTo = jest
      .spyOn(ScrollView.prototype, 'scrollTo')
      .mockImplementation(() => {});
    const flushDispatch = async () => {
      await ReactTestRenderer.act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    tabPressHandler({ defaultPrevented: false });
    await flushDispatch();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });

    // Cancellation by a LATER listener during dispatch must win:
    // defaultPrevented is set after our handler returns.
    scrollTo.mockClear();
    const lateCancelled = { defaultPrevented: false };
    tabPressHandler(lateCancelled);
    lateCancelled.defaultPrevented = true;
    await flushDispatch();
    expect(scrollTo).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
