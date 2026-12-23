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
