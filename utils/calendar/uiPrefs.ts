import AsyncStorage from '@react-native-async-storage/async-storage';

import type { CalendarCollectionId } from '@/utils/calendar/types';

/**
 * Device-local calendar display preferences (layer toggles). Deliberately NOT a synced key:
 * it lives only in this device's AsyncStorage and older builds simply ignore it.
 */
export const CALENDAR_UI_PREFS_KEY = '@TakvimScreen:uiPrefs';

export type CalendarLayerPrefs = {
  holidays: boolean;
  specialDays: boolean;
  specialWeeks: boolean;
  fixedDates: boolean;
  weekNumbers: boolean;
  collections: Record<CalendarCollectionId, boolean>;
};

export const DEFAULT_CALENDAR_UI_PREFS: CalendarLayerPrefs = {
  holidays: true,
  specialDays: true,
  specialWeeks: true,
  fixedDates: true,
  weekNumbers: false,
  collections: { personal: true, family: true, work: true, health: true },
};

const asBoolean = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

export const sanitizeCalendarUiPrefs = (value: unknown): CalendarLayerPrefs => {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<CalendarLayerPrefs>;
  const collections = (source.collections && typeof source.collections === 'object' ? source.collections : {}) as Partial<Record<CalendarCollectionId, unknown>>;
  return {
    holidays: asBoolean(source.holidays, DEFAULT_CALENDAR_UI_PREFS.holidays),
    specialDays: asBoolean(source.specialDays, DEFAULT_CALENDAR_UI_PREFS.specialDays),
    specialWeeks: asBoolean(source.specialWeeks, DEFAULT_CALENDAR_UI_PREFS.specialWeeks),
    fixedDates: asBoolean(source.fixedDates, DEFAULT_CALENDAR_UI_PREFS.fixedDates),
    weekNumbers: asBoolean(source.weekNumbers, DEFAULT_CALENDAR_UI_PREFS.weekNumbers),
    collections: {
      personal: asBoolean(collections.personal, true),
      family: asBoolean(collections.family, true),
      work: asBoolean(collections.work, true),
      health: asBoolean(collections.health, true),
    },
  };
};

export const loadCalendarUiPrefs = async (): Promise<CalendarLayerPrefs> => {
  try {
    const raw = await AsyncStorage.getItem(CALENDAR_UI_PREFS_KEY);
    return raw ? sanitizeCalendarUiPrefs(JSON.parse(raw)) : DEFAULT_CALENDAR_UI_PREFS;
  } catch {
    return DEFAULT_CALENDAR_UI_PREFS;
  }
};

export const saveCalendarUiPrefs = async (prefs: CalendarLayerPrefs) => {
  try {
    await AsyncStorage.setItem(CALENDAR_UI_PREFS_KEY, JSON.stringify(sanitizeCalendarUiPrefs(prefs)));
  } catch (error) {
    console.warn('Takvim görünüm tercihleri kaydedilemedi:', error);
  }
};
