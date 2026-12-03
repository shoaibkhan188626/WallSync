import { colors } from './color.js';
import { spacing, radius } from './spacing.js';
import { typography } from './typography.js';
import { shadows } from './shadows.js';

export { colors, spacing, radius, typography, shadows };

export const createTheme = (mode = 'dark') => {
  const resolvedMode = mode === 'light' ? 'light' : 'dark';

  return {
    mode: resolvedMode,
    isDark: resolvedMode === 'dark',
    colors: colors[resolvedMode],
    shadows: shadows[resolvedMode],
    spacing,
    radius,
    typography,
  };
};
