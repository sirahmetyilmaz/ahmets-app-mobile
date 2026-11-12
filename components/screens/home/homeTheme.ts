import { uiColors } from '@/constants/uiTheme';

/**
 * Home-screen palette: Safran accent family on top of the shared uiColors tokens.
 * Used by several tool screens (habits, reminders…), not only home.
 */
export const homeColors = {
  ...uiColors,
  accent: '#F7C77A',
  accentMuted: '#B3A58E',
  panel: '#191C25',
  panelBorder: '#2B3040',
  row: '#1E2230',
  rowBorder: '#2B3040',
  chip: '#222633',
  chipBorder: '#323849',
  chipText: '#C5C8D3',
  chipActive: '#3A2F1E',
  chipActiveBorder: '#F2A93B',
  chipActiveText: '#FBE3BC',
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
