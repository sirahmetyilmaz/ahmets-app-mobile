export const uiColors = {
  background: '#000000',
  surface: '#1C1C1E',
  surfaceSecondary: '#2C2C2E',
  /** Elevated surfaces (modals, sheets, menus) that sit above `surface`. */
  surfaceRaised: '#242426',
  border: '#2A2A2D',
  textPrimary: '#FFFFFF',
  textSecondary: '#A1A1AA',
  textMuted: '#8E8E93',
  /**
   * Slightly darker than iOS blue (#007AFF, ~4.0:1 with white text) so white
   * button labels reach ~4.6:1 while staying ~4.6:1 as text on pure black.
   */
  primary: '#0A6FF5',
  primaryPressed: '#0858C4',
  danger: '#FF453A',
  success: '#30D158',
  warning: '#F5AD44',
} as const;

export const uiSpacing = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 24,
} as const;

export const uiRadius = {
  sm: 8,
  md: 10,
  lg: 12,
  xl: 14,
} as const;

/** Shared type scale. Spread into StyleSheet entries, e.g. `{ ...uiType.body, color: uiColors.textPrimary }`. */
export const uiType = {
  title: { fontSize: 28, fontWeight: '700', lineHeight: 34 },
  h2: { fontSize: 20, fontWeight: '700', lineHeight: 26 },
  body: { fontSize: 16, fontWeight: '400', lineHeight: 22 },
  caption: { fontSize: 13, fontWeight: '400', lineHeight: 18 },
} as const;

/** Cap Dynamic Type / font scaling so layouts don't break at very large system font sizes. */
export const uiMaxFontSizeMultiplier = 1.3;
