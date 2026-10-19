import { uiColors } from '@/constants/uiTheme';

/**
 * Home-screen palette: one navy accent family on top of the shared uiColors tokens.
 * Kept local so other screens are not affected.
 */
export const homeColors = {
  ...uiColors,
  accent: '#8FB9FF',
  accentMuted: '#9FB0CA',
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
  overdueRow: '#2E1F22',
  overdueBorder: '#8F3A3A',
  successSoft: '#1C3A2A',
  successText: '#B8F5D0',
  warningSoft: '#3D3A1E',
  warningText: '#FFE7A3',
  dangerSoft: '#4A1F24',
  dangerText: '#FFD5D8',
  backdrop: 'rgba(0, 0, 0, 0.7)',
} as const;

export const HOME_GUTTER = 16;
