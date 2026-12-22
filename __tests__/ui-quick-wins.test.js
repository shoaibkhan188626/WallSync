import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { CategoryPillList } from '../src/components/ui/CategoryPillList';
import { SearchInput } from '../src/components/ui/SearchInput';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import fs from 'fs';
import { colors } from '../src/theme/color';

test('dark background is #121212 with hairline border token', () => {
  expect(colors.dark.background).toBe('#121212');
  expect(colors.dark.surface).toBe('#1E1E1E');
  expect(colors.dark.glassBorder).toBe('rgba(255,255,255,0.08)');
});

test('chips are 48dp with selected state; search input labelled', async () => {
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <CategoryPillList categories={[{id:'all',label:'All'}]} selectedId="all" onSelect={() => {}} />
        <SearchInput value="" onChangeText={() => {}} placeholder="Search wallpapers..." />
      </ThemeProvider>,
    );
  });
  const chip = renderer.root.findByProps({ accessibilityLabel: 'Category All' });
  const flat = Object.assign({}, ...[].concat(chip.props.style));
  expect(flat.minHeight).toBe(48);
  expect(chip.props.accessibilityState).toEqual({ selected: true });
  const input = renderer.root.findByProps({ accessibilityRole: 'search' });
  expect(input.props.accessibilityLabel).toBe('Search wallpapers...');
  await ReactTestRenderer.act(async () => renderer.unmount());
});

test('WS59-61 regressions', async () => {
  const discover = fs.readFileSync('src/features/discover/screens/DiscoverScreen.jsx','utf8');
  expect(discover).toContain('showFilters ?? hasFilter');
  expect(discover).not.toContain('showFilters || hasFilter');
  const fav = fs.readFileSync('src/features/favorites/screens/FavoritesScreen.jsx','utf8');
  expect(fav).toContain('All Favourites (');
  expect(fav).not.toContain('All Favorites (');
  let r;
  await ReactTestRenderer.act(async()=>{r=ReactTestRenderer.create(<ThemeProvider><WallpaperCard wallpaper={{id:'1',source:{previewUrl:'x'},metadata:{}}} onPress={()=>{}} /></ThemeProvider>);});
  expect(r.root.findByProps({accessibilityLabel:'Wallpaper'})).toBeTruthy();
  await ReactTestRenderer.act(async()=>r.unmount());
});
