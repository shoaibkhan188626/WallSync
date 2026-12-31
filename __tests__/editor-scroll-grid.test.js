import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { WallpaperCard } from '../src/components/ui/WallpaperCard';
import { CustomizeStudio } from '../src/features/wallpaper-details/components/CustomizeStudio';
import { SearchInput } from '../src/components/ui/SearchInput';
import { ScrollView, TextInput } from 'react-native';
import {
  applyFilterPreset,
  DEFAULT_EDITS,
  describeEdits,
  editsToNativeJson,
  hasEdits,
  normalizeEdits,
  previewOverlays,
} from '../src/utils/customization';
import { normalizeScrollMode } from '../src/services/scrollMode';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const wallpaper = {
  id: 'w1',
  source: {
    provider: 'nasa',
    previewUrl: 'https://example.org/preview.jpg',
    originalUrl: 'https://example.org/original.jpg',
    photographer: 'NASA',
  },
  metadata: {
    title: 'Nebula',
    categories: ['space'],
    width: 2160,
    height: 3840,
  },
};

const textValues = root =>
  root
    .findAll(node => typeof node.props?.children === 'string')
    .map(node => node.props.children);

describe('full editor edit set', () => {
  test('all sliders normalize/clamp and serialize to native JSON', () => {
    const edits = normalizeEdits({
      exposure: 5,
      saturation: -1,
      hue: 999,
      sharpness: 2,
      filter: 'bogus',
    });
    expect(edits.exposure).toBe(1);
    expect(edits.saturation).toBe(0);
    expect(edits.hue).toBe(180);
    expect(edits.sharpness).toBe(1);
    expect(edits.filter).toBe('none');
    const parsed = JSON.parse(
      editsToNativeJson({ exposure: 0.5, temperature: -0.3, fade: 0.2 }),
    );
    expect(parsed.exposure).toBe(0.5);
    expect(parsed.temperature).toBe(-0.3);
    expect(parsed.fade).toBe(0.2);
    expect(parsed.contrast).toBe(1);
  });

  test('filter presets set adjustments and preserve dim/blur/crop', () => {
    const vivid = applyFilterPreset(
      { dim: 0.3, blur: 4, cropZoom: 1.5, exposure: 0.9 },
      'vivid',
    );
    expect(vivid.filter).toBe('vivid');
    expect(vivid.saturation).toBeGreaterThan(1);
    expect(vivid.dim).toBe(0.3);
    expect(vivid.blur).toBe(4);
    expect(vivid.cropZoom).toBe(1.5);
    expect(vivid.exposure).toBe(0);
    expect(hasEdits(vivid)).toBe(true);
    expect(describeEdits(vivid)).toMatch(/Vivid/);
    expect(hasEdits(DEFAULT_EDITS)).toBe(false);
  });

  test('preview overlays hint light and colour direction', () => {
    expect(previewOverlays(DEFAULT_EDITS)).toEqual([]);
    const warm = previewOverlays({ temperature: 1, exposure: 0.5 });
    expect(warm.some(o => o.color === '#FF8C42')).toBe(true);
    expect(warm.some(o => o.color === '#FFFFFF')).toBe(true);
    const mono = previewOverlays({ saturation: 0 });
    expect(mono.some(o => o.color === '#808080')).toBe(true);
  });
});

describe('homescreen scroll mode', () => {
  test('normalizes to scroll unless fixed', () => {
    expect(normalizeScrollMode('fixed')).toBe('fixed');
    expect(normalizeScrollMode('scroll')).toBe('scroll');
    expect(normalizeScrollMode('bogus')).toBe('scroll');
    expect(normalizeScrollMode(undefined)).toBe('scroll');
  });
});

describe('grid badges', () => {
  test('card shows name, category and provider; category hides on request', async () => {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <WallpaperCard wallpaper={wallpaper} onPress={() => {}} />
        </ThemeProvider>,
      );
    });
    expect(textValues(renderer.root)).toContain('Nebula');
    expect(textValues(renderer.root)).toContain('Space');
    expect(textValues(renderer.root)).toContain('NASA');
    await ReactTestRenderer.act(async () => renderer.unmount());

    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <WallpaperCard
            wallpaper={wallpaper}
            onPress={() => {}}
            showCategoryBadge={false}
          />
        </ThemeProvider>,
      );
    });
    expect(textValues(renderer.root)).not.toContain('Space');
    expect(textValues(renderer.root)).toContain('NASA');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

describe('compact editor studio', () => {
  test('tabs, sliders and press-and-hold compare', async () => {
    const onCompareChange = jest.fn();
    const updateEdit = jest.fn();
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <CustomizeStudio
            studioVisible
            setStudioVisible={() => {}}
            theme={{
              colors: {
                primary: '#0f0',
                glass: '#111',
                glassBorder: '#333',
                text: '#fff',
              },
            }}
            edits={normalizeEdits({ exposure: 0.2 })}
            updateEdit={updateEdit}
            setEdits={() => {}}
            compareOriginal={false}
            onCompareChange={onCompareChange}
            cropZoom={1}
            onCropZoom={() => {}}
          />
        </ThemeProvider>,
      );
    });
    const root = renderer.root;
    expect(textValues(root)).toContain('Resolution');
    expect(textValues(root)).toContain('Contrast');
    expect(textValues(root)).toContain('Exposure');
    expect(textValues(root)).toContain('Adjust');

    const hold = root.findByProps({
      accessibilityLabel: 'Press and hold to compare with original',
    });
    await ReactTestRenderer.act(async () => hold.props.onPressIn());
    expect(onCompareChange).toHaveBeenCalledWith(true);
    await ReactTestRenderer.act(async () => hold.props.onPressOut());
    expect(onCompareChange).toHaveBeenCalledWith(false);

    const colorTab = root.findByProps({
      accessibilityLabel: 'Saturation tool',
    });
    await ReactTestRenderer.act(async () => colorTab.props.onPress());
    expect(textValues(root)).toContain('Saturation');
    expect(textValues(root)).toContain('Temp');

    const filtersTab = root.findByProps({
      accessibilityLabel: 'Filters tab',
    });
    await ReactTestRenderer.act(async () => filtersTab.props.onPress());
    expect(textValues(root)).toContain('Vivid');
    expect(textValues(root)).toContain('Mono');
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});

test('ruler edits the selected tool after switching, card row is fixed height', async () => {
  const updateEdit = jest.fn();
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <CustomizeStudio
          studioVisible
          setStudioVisible={() => {}}
          theme={{ colors: { primary: '#0f0' } }}
          edits={normalizeEdits({})}
          updateEdit={updateEdit}
          setEdits={() => {}}
          compareOriginal={false}
          onCompareChange={() => {}}
          cropZoom={1}
          onCropZoom={() => {}}
        />
      </ThemeProvider>,
    );
  });
  const root = renderer.root;
  // Card ScrollView must not expand into a black gap.
  const scroll = root.findByType(ScrollView);
  const scrollStyle = Object.assign({}, ...[].concat(scroll.props.style));
  expect(scrollStyle.flexGrow).toBe(0);
  expect(scrollStyle.height).toBe(84);

  // Switch from default Contrast to Exposure, then drag ruler
  // to 75% of a 300-wide track: exposure range -1..1 => +0.5.
  // Regression: stale PanResponder closure edited Contrast.
  const exposureTool = root.findByProps({
    accessibilityLabel: 'Exposure tool',
  });
  await ReactTestRenderer.act(async () => exposureTool.props.onPress());
  const ruler = root.findByProps({ accessibilityLabel: 'Exposure' });
  await ReactTestRenderer.act(async () =>
    ruler.props.onLayout({ nativeEvent: { layout: { width: 300 } } }),
  );
  const touch = {
    touchActive: true,
    startPageX: 225,
    startPageY: 0,
    startTimeStamp: 1,
    currentPageX: 225,
    currentPageY: 0,
    currentTimeStamp: 2,
    previousPageX: 225,
    previousPageY: 0,
    previousTimeStamp: 1,
  };
  await ReactTestRenderer.act(async () =>
    ruler.props.onResponderGrant({
      nativeEvent: {
        locationX: 225,
        pageX: 225,
        pageY: 0,
        timestamp: 2,
        touches: [{ pageX: 225, pageY: 0, locationX: 225 }],
        changedTouches: [{ pageX: 225, pageY: 0, locationX: 225 }],
      },
      touchHistory: {
        touchBank: [touch],
        numberActiveTouches: 1,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: 2,
      },
    }),
  );
  expect(updateEdit).toHaveBeenCalledWith('exposure', 0.5);
  expect(updateEdit).not.toHaveBeenCalledWith('contrast', expect.anything());
  await ReactTestRenderer.act(async () => renderer.unmount());
});

describe('search bar tap target', () => {
  test('whole bar press focuses input, input is full height', async () => {
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ThemeProvider>
          <SearchInput value="" onChangeText={() => {}} placeholder="Search" />
        </ThemeProvider>,
      );
    });
    const pressables = renderer.root.findAll(
      n => typeof n.props?.onPress === 'function',
    );
    expect(pressables.length).toBeGreaterThan(0);
    expect(typeof pressables[0].props.onPress).toBe('function');
    const input = renderer.root.findByType(TextInput);
    const flat = Object.assign({}, ...[].concat(input.props.style));
    expect(flat.minHeight).toBe(48);
    await ReactTestRenderer.act(async () => renderer.unmount());
  });
});
