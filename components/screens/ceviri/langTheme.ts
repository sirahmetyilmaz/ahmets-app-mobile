import { uiColors } from '@/constants/uiTheme';

/**
 * Palette for the Çeviri and AhmetGPT screens: the same navy accent family as the Home screen
 * (components/screens/home/homeTheme.ts), kept local so other screens are not affected.
 */
export const langColors = {
  ...uiColors,
  accent: '#8FB9FF',
  panel: '#141C28',
  panelBorder: '#243347',
  row: '#1E2026',
  rowBorder: '#2A2E37',
  chip: '#1A2230',
  chipBorder: '#2C3A4F',
  chipText: '#B7C2D6',
  chipActive: '#1D324D',
  chipActiveBorder: '#5A92D6',
  chipActiveText: '#E4F0FF',
  star: '#FFD60A',
  warningSoft: '#3D3A1E',
  warningText: '#FFE7A3',
  dangerSoft: '#2A1C1C',
  dangerBorder: 'rgba(255, 107, 107, 0.45)',
  dangerText: '#FFD6D6',
  backdrop: 'rgba(0, 0, 0, 0.7)',
} as const;

export const LANG_GUTTER = 16;
