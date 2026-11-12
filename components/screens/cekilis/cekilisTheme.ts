import { uiColors } from '@/constants/uiTheme';

/**
 * Çekiliş palette: the Home screen's navy accent family (see components/screens/home/homeTheme.ts)
 * plus an amber "winner" accent. Kept local so other screens are not affected.
 */
export const ckColors = {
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
