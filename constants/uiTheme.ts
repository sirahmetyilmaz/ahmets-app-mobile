/**
 * Safran palette. Values mirror ahmet-web/src/styles/base.css — keep both in sync.
 */
export const uiColors = {
  background: '#11131A',
  surface: '#191C25',
  surfaceSecondary: '#222633',
  /** Elevated surfaces (modals, sheets, menus) that sit above `surface`. */
  surfaceRaised: '#1E2230',
  border: '#2B3040',
  textPrimary: '#ECEAE4',
  textSecondary: '#A3A7B6',
  textMuted: '#9095A6',
  /** Saffron accent. Text/icons on a `primary` fill must use `onPrimary` (white fails contrast). */
  primary: '#F2A93B',
  primaryPressed: '#E0921F',
  primarySoft: 'rgba(242, 169, 59, 0.15)',
  onPrimary: '#1A1206',
  danger: '#FF6B6B',
  success: '#4CC9A0',
  warning: '#F2A93B',
} as const;

/** Tool-group colours (icons, tags). Same values as the web `--g-*` tokens (web tool groups). */
export const uiGroupColors = {
  gunluk: '#9B8CFF',
  yasam: '#E8875A',
  medya: '#FF7A90',
  dil: '#5AB8F0',
  hesap: '#4CC9A0',
  veri: '#A7AFC2',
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

/**
 * Manrope families (loaded in app/_layout.tsx). Custom fonts on Android ignore `fontWeight`,
 * so pick the family by weight instead of setting fontWeight alongside it.
 */
export const uiFonts = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
} as const;

/** Shared type scale. Spread into StyleSheet entries, e.g. `{ ...uiType.body, color: uiColors.textPrimary }`. */
export const uiType = {
  title: { fontSize: 28, fontFamily: uiFonts.extrabold, lineHeight: 34 },
  h2: { fontSize: 20, fontFamily: uiFonts.bold, lineHeight: 26 },
  body: { fontSize: 16, fontFamily: uiFonts.regular, lineHeight: 22 },
  caption: { fontSize: 13, fontFamily: uiFonts.regular, lineHeight: 18 },
} as const;

/** Cap Dynamic Type / font scaling so layouts don't break at very large system font sizes. */
export const uiMaxFontSizeMultiplier = 1.3;
