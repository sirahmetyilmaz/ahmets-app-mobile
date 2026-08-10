export type BuiltInSpecialDaySource = 'Özel Gün' | 'Hafta';

export interface BuiltInSpecialDayEvent {
  id: string;
  date: string;
  title: string;
  source: BuiltInSpecialDaySource;
}

export interface CollapsedBuiltInSpecialDayEvent {
  id: string;
  date: string;
  endDate?: string;
  title: string;
  source: BuiltInSpecialDaySource;
}

type FixedDayRule = {
  id: string;
  title: string;
  kind: 'fixed-day';
  month: number;
  day: number;
  source: BuiltInSpecialDaySource;
};

type DateRangeRule = {
  id: string;
  title: string;
  kind: 'date-range';
  month: number;
  startDay: number;
  endDay: number;
  source: BuiltInSpecialDaySource;
};

type NthWeekdayRule = {
  id: string;
  title: string;
  kind: 'nth-weekday';
  month: number;
  weekday: number;
  nth: number;
  source: BuiltInSpecialDaySource;
};

type LastWeekdayRangeRule = {
  id: string;
  title: string;
  kind: 'last-weekday-range';
  month: number;
  weekday: number;
  durationDays: number;
  source: BuiltInSpecialDaySource;
};

type SpecialDayRule = FixedDayRule | DateRangeRule | NthWeekdayRule | LastWeekdayRangeRule;

const BUILT_IN_SPECIAL_DAY_RULES: SpecialDayRule[] = [
  { id: 'valentines-day', title: 'Sevgililer Günü', kind: 'fixed-day', month: 2, day: 14, source: 'Özel Gün' },
  { id: 'womens-day', title: 'Dünya Kadınlar Günü', kind: 'fixed-day', month: 3, day: 8, source: 'Özel Gün' },
  { id: 'istiklal-marsi', title: "İstiklal Marşı'nın Kabulü ve Mehmet Akif Ersoy'u Anma Günü", kind: 'fixed-day', month: 3, day: 12, source: 'Özel Gün' },
  { id: 'canakkale-zaferi', title: 'Çanakkale Zaferi ve Şehitleri Anma Günü', kind: 'fixed-day', month: 3, day: 18, source: 'Özel Gün' },
  { id: 'orman-haftasi', title: 'Orman Haftası', kind: 'date-range', month: 3, startDay: 21, endDay: 26, source: 'Hafta' },
  { id: 'theatre-day', title: 'Dünya Tiyatrolar Günü', kind: 'fixed-day', month: 3, day: 27, source: 'Özel Gün' },
  { id: 'library-week', title: 'Kütüphane Haftası', kind: 'last-weekday-range', month: 3, weekday: 1, durationDays: 7, source: 'Hafta' },
  { id: 'turkculuk-gunu', title: 'Türkçülük Günü', kind: 'fixed-day', month: 5, day: 3, source: 'Özel Gün' },
  { id: 'mothers-day', title: 'Anneler Günü', kind: 'nth-weekday', month: 5, weekday: 0, nth: 2, source: 'Özel Gün' },
  { id: 'genclik-haftasi', title: 'Gençlik Haftası', kind: 'date-range', month: 5, startDay: 15, endDay: 21, source: 'Hafta' },
  { id: 'istanbul-fethi', title: "İstanbul'un Fethi", kind: 'fixed-day', month: 5, day: 29, source: 'Özel Gün' },
  { id: 'environment-day', title: 'Dünya Çevre Günü', kind: 'fixed-day', month: 6, day: 5, source: 'Özel Gün' },
  { id: 'fathers-day', title: 'Babalar Günü', kind: 'nth-weekday', month: 6, weekday: 0, nth: 3, source: 'Özel Gün' },
  { id: 'cabotage-day', title: 'Denizcilik ve Kabotaj Bayramı', kind: 'fixed-day', month: 7, day: 1, source: 'Özel Gün' },
  { id: 'malazgirt', title: "Malazgirt Zaferi ve Büyük Taarruz'un Başlangıcı", kind: 'fixed-day', month: 8, day: 26, source: 'Özel Gün' },
  { id: 'gaziler-day', title: 'Gaziler Günü', kind: 'fixed-day', month: 9, day: 19, source: 'Özel Gün' },
  { id: 'ankara-capital', title: "Ankara'nın Başkent Oluşu", kind: 'fixed-day', month: 10, day: 13, source: 'Özel Gün' },
  { id: 'child-rights-day', title: 'Dünya Çocuk Hakları Günü', kind: 'fixed-day', month: 11, day: 20, source: 'Özel Gün' },
  { id: 'teachers-day', title: 'Öğretmenler Günü', kind: 'fixed-day', month: 11, day: 24, source: 'Özel Gün' },
  { id: 'disabled-day', title: 'Dünya Engelliler Günü', kind: 'fixed-day', month: 12, day: 3, source: 'Özel Gün' },
  { id: 'women-right-to-vote', title: 'Türk Kadınına Seçme ve Seçilme Hakkının Verilmesi', kind: 'fixed-day', month: 12, day: 5, source: 'Özel Gün' },
  { id: 'human-rights-day', title: 'Dünya İnsan Hakları Günü', kind: 'fixed-day', month: 12, day: 10, source: 'Özel Gün' },
  { id: 'yerli-mali-haftasi', title: 'Tutum, Yatırım ve Türk Malları Haftası', kind: 'date-range', month: 12, startDay: 12, endDay: 18, source: 'Hafta' },
];

const pad = (value: number) => String(value).padStart(2, '0');

const toDateKey = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

const isValidDate = (year: number, month: number, day: number) => {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
};

const getNthWeekdayOfMonth = (year: number, month: number, weekday: number, nth: number) => {
  const firstDay = new Date(year, month - 1, 1);
  const offset = (weekday - firstDay.getDay() + 7) % 7;
  const day = 1 + offset + ((nth - 1) * 7);
  return isValidDate(year, month, day) ? day : null;
};

const getLastWeekdayOfMonth = (year: number, month: number, weekday: number) => {
  const lastDate = new Date(year, month, 0);
  const offset = (lastDate.getDay() - weekday + 7) % 7;
  return lastDate.getDate() - offset;
};

const getRangeEventTitle = (title: string, index: number, total: number) => {
  if (total <= 1) return title;
  if (index === 0) return `${title} Başlangıç`;
  if (index === total - 1) return `${title} Bitiş`;
  return title;
};

const getBaseRangeTitle = (title: string) => title.replace(/ Başlangıç$| Bitiş$/, '');

const getNextDateKey = (dateKey: string) => {
  const date = new Date(`${dateKey}T00:00:00`);
  date.setDate(date.getDate() + 1);
  return toDateKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
};

export const resolveBuiltInSpecialDaysForYear = (year: number): BuiltInSpecialDayEvent[] => {
  const events: BuiltInSpecialDayEvent[] = [];

  BUILT_IN_SPECIAL_DAY_RULES.forEach((rule) => {
    if (rule.kind === 'fixed-day') {
      if (!isValidDate(year, rule.month, rule.day)) return;
      events.push({ id: `${rule.id}-${year}`, date: toDateKey(year, rule.month, rule.day), title: rule.title, source: rule.source });
      return;
    }

    if (rule.kind === 'date-range') {
      const totalDays = rule.endDay - rule.startDay + 1;
      for (let day = rule.startDay; day <= rule.endDay; day += 1) {
        if (!isValidDate(year, rule.month, day)) continue;
        const index = day - rule.startDay;
        events.push({
          id: `${rule.id}-${year}-${pad(day)}`,
          date: toDateKey(year, rule.month, day),
          title: getRangeEventTitle(rule.title, index, totalDays),
          source: rule.source,
        });
      }
      return;
    }

    if (rule.kind === 'nth-weekday') {
      const day = getNthWeekdayOfMonth(year, rule.month, rule.weekday, rule.nth);
      if (!day) return;
      events.push({ id: `${rule.id}-${year}`, date: toDateKey(year, rule.month, day), title: rule.title, source: rule.source });
      return;
    }

    const startDay = getLastWeekdayOfMonth(year, rule.month, rule.weekday);
    const startDate = new Date(year, rule.month - 1, startDay);
    for (let index = 0; index < rule.durationDays; index += 1) {
      const current = new Date(startDate);
      current.setDate(startDate.getDate() + index);
      if (current.getFullYear() !== year) continue;
      events.push({
        id: `${rule.id}-${year}-${pad(index + 1)}`,
        date: toDateKey(current.getFullYear(), current.getMonth() + 1, current.getDate()),
        title: getRangeEventTitle(rule.title, index, rule.durationDays),
        source: rule.source,
      });
    }
  });

  return events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'tr'));
};

export const resolveBuiltInSpecialDaysForYears = (years: number[]): BuiltInSpecialDayEvent[] => {
  const uniqueYears = Array.from(new Set(years)).filter((year) => Number.isFinite(year)).sort((a, b) => a - b);
  const seen = new Set<string>();
  const events: BuiltInSpecialDayEvent[] = [];

  uniqueYears.forEach((year) => {
    resolveBuiltInSpecialDaysForYear(year).forEach((event) => {
      const key = `${event.date}__${event.title}`;
      if (seen.has(key)) return;
      seen.add(key);
      events.push(event);
    });
  });

  return events;
};

export const collapseBuiltInSpecialDaysForList = (events: BuiltInSpecialDayEvent[]): CollapsedBuiltInSpecialDayEvent[] => {
  const collapsed: CollapsedBuiltInSpecialDayEvent[] = [];

  events
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'tr'))
    .forEach((event) => {
      if (event.source !== 'Hafta') {
        collapsed.push({ id: event.id, date: event.date, title: event.title, source: event.source });
        return;
      }

      const title = getBaseRangeTitle(event.title);
      const previous = collapsed[collapsed.length - 1];
      const previousEndDate = previous?.endDate || previous?.date;

      if (
        previous &&
        previous.source === 'Hafta' &&
        previous.title === title &&
        previousEndDate &&
        getNextDateKey(previousEndDate) === event.date
      ) {
        previous.endDate = event.date;
        return;
      }

      collapsed.push({
        id: event.id,
        date: event.date,
        endDate: event.date,
        title,
        source: event.source,
      });
    });

  return collapsed.map((event) => ({
    ...event,
    endDate: event.endDate && event.endDate !== event.date ? event.endDate : undefined,
  }));
};

const getSourceIdForYear = (id: string, year: number) => {
  const yearToken = `-${year}`;
  const yearIndex = id.indexOf(yearToken);
  return yearIndex >= 0 ? id.slice(0, yearIndex) : id;
};

export const resolveBuiltInSpecialDayForSourceId = (
  sourceId: string,
  year: number,
): CollapsedBuiltInSpecialDayEvent | null =>
  collapseBuiltInSpecialDaysForList(resolveBuiltInSpecialDaysForYear(year))
    .find((event) => getSourceIdForYear(event.id, year) === sourceId) || null;
