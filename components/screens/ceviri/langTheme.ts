import { uiColors } from '@/constants/uiTheme';

/**
 * Palette for the Çeviri and AhmetGPT screens: the same navy accent family as the Home screen
 * (components/screens/home/homeTheme.ts), kept local so other screens are not affected.
 */
export const langColors = {
  ...uiColors,
  accent: '#F7C77A',
  panel: uiColors.surface,
  panelBorder: uiColors.border,
  row: uiColors.surfaceRaised,
  rowBorder: uiColors.border,
  chip: uiColors.surfaceSecondary,
  chipBorder: '#323849',
  chipText: '#C5C8D3',
  chipActive: '#3A2F1E',
  chipActiveBorder: uiColors.primary,
  chipActiveText: '#FBE3BC',
  star: '#FFD60A',
  warningSoft: '#3D3A1E',
  warningText: '#FFE7A3',
  dangerSoft: '#2A1C1C',
  dangerBorder: 'rgba(255, 107, 107, 0.45)',
  dangerText: '#FFD6D6',
  backdrop: 'rgba(0, 0, 0, 0.7)',
} as const;

export const LANG_GUTTER = 16;
