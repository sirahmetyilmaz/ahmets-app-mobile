import { uiColors } from '@/constants/uiTheme';

/**
 * Çekiliş palette: the Home screen's navy accent family (see components/screens/home/homeTheme.ts)
 * plus an amber "winner" accent. Kept local so other screens are not affected.
 */
export const ckColors = {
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
  winner: '#F5B63D',
  winnerSoft: '#3A2F17',
  winnerBorder: '#8A6A2A',
  winnerText: '#FFE7A3',
  dangerSoft: '#4A1F24',
  dangerText: '#FFD5D8',
  warningSoft: '#3D3A1E',
  warningText: '#FFE7A3',
  backdrop: 'rgba(0, 0, 0, 0.7)',
} as const;

export const CK_GUTTER = 16;
