// Seyahat planlayıcı: model + saf mantık. Web (src/pages/life/travelCore.ts) ve mobil
// (components/screens/life/travelCore.ts) kopyaları birebir aynıdır; import kullanmaz.
//
// '@Travel:trips' = Trip[]:
//   { id, name, destination, startDate 'YYYY-MM-DD', endDate 'YYYY-MM-DD', notes?, budget?, createdAt,
//     plan: [{ id, date 'YYYY-MM-DD', time? 'HH:MM', title, place?, note? }],
//     packing: [{ id, name, category, checked }] }
// Bilinmeyen alanlar (yeni sürümler) her normalize turunda korunur.

export const TRAVEL_KEY = '@Travel:trips';

export type PackCategory = 'giyim' | 'bakim' | 'elektronik' | 'belgeler' | 'diger';

export const PACK_CATEGORIES: { id: PackCategory; label: string; labelEn: string }[] = [
  { id: 'giyim', label: 'Giyim', labelEn: 'Clothing' },
  { id: 'bakim', label: 'Kişisel bakım', labelEn: 'Toiletries' },
  { id: 'elektronik', label: 'Elektronik', labelEn: 'Electronics' },
  { id: 'belgeler', label: 'Belgeler', labelEn: 'Documents' },
  { id: 'diger', label: 'Diğer', labelEn: 'Other' },
];

export type PlanItem = { id: string; date: string; time?: string; title: string; place?: string; note?: string };
export type PackItem = { id: string; name: string; category: PackCategory; checked: boolean };
export type Trip = {
  id: string;
  name: string;
  destination: string;
  startDate: string;
  endDate: string;
  notes?: string;
  budget?: number;
  createdAt: number;
  plan: PlanItem[];
  packing: PackItem[];
};

type AnyRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is AnyRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

export const createTravelId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------- dates ----------

export const isValidIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
};

export const isValidTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export const todayIso = (now: Date = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

const isoToUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) => Math.round((isoToUtc(to) - isoToUtc(from)) / 86400000);

export const addDaysIso = (iso: string, days: number) => {
  const date = new Date(isoToUtc(iso) + days * 86400000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
};

/** '05.03.2026' (also 5.3.2026, 05/03/2026, 05-03-2026) → '2026-03-05'; otherwise null. */
export const parseTrDate = (value: string): string | null => {
  const match = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s*$/.exec(value || '');
  if (!match) return null;
  const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
};

export const formatTrDate = (iso: string) => (isValidIsoDate(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const WEEKDAYS_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** '12 Mart' (+ ' 2027' when `withYear`). */
export const formatDayMonthTr = (iso: string, withYear = false) =>
  isValidIsoDate(iso) ? `${Number(iso.slice(8, 10))} ${MONTHS_TR[Number(iso.slice(5, 7)) - 1]}${withYear ? ` ${iso.slice(0, 4)}` : ''}` : '';

export const weekdayTr = (iso: string) => (isValidIsoDate(iso) ? WEEKDAYS_TR[new Date(isoToUtc(iso)).getUTCDay()] : '');

/** '12–15 Mart 2026', '30 Mart – 2 Nisan 2026', '30 Aralık 2026 – 2 Ocak 2027'. */
export const formatTripRange = (start: string, end: string) => {
  if (!isValidIsoDate(start)) return '';
  if (!isValidIsoDate(end) || end === start) return formatDayMonthTr(start, true);
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${formatDayMonthTr(start, true)} – ${formatDayMonthTr(end, true)}`;
  if (start.slice(5, 7) !== end.slice(5, 7)) return `${formatDayMonthTr(start)} – ${formatDayMonthTr(end, true)}`;
  return `${Number(start.slice(8, 10))}–${formatDayMonthTr(end, true)}`;
};

// ---------- normalize ----------

const PACK_IDS = new Set<string>(PACK_CATEGORIES.map((item) => item.id));

export const normalizePackCategory = (value: unknown): PackCategory => (typeof value === 'string' && PACK_IDS.has(value) ? (value as PackCategory) : 'diger');

const normalizePlanItem = (raw: unknown, index: number): PlanItem | null => {
  if (!isRecord(raw)) return null;
  const title = str(raw.title).trim();
  if (!title) return null;
  const item: PlanItem & AnyRecord = { ...raw, id: str(raw.id) || `plan-${index}`, date: isValidIsoDate(raw.date) ? raw.date : '', title };
  if (isValidTime(raw.time)) item.time = raw.time;
  else delete item.time;
  if (str(raw.place).trim()) item.place = str(raw.place);
  else delete item.place;
  if (str(raw.note).trim()) item.note = str(raw.note);
  else delete item.note;
  return item;
};

const normalizePackItem = (raw: unknown, index: number): PackItem | null => {
  if (!isRecord(raw)) return null;
  const name = str(raw.name).trim();
  if (!name) return null;
  return { ...raw, id: str(raw.id) || `pack-${index}`, name, category: normalizePackCategory(raw.category), checked: raw.checked === true } as PackItem;
};

export const normalizeTrip = (raw: unknown, index = 0): Trip | null => {
  if (!isRecord(raw)) return null;
  const startDate = isValidIsoDate(raw.startDate) ? raw.startDate : '';
  const endRaw = isValidIsoDate(raw.endDate) ? raw.endDate : startDate;
  const trip: Trip & AnyRecord = {
    ...raw,
    id: str(raw.id) || `trip-${index}`,
    name: str(raw.name).trim() || str(raw.destination).trim() || 'Seyahat',
    destination: str(raw.destination),
    startDate,
    endDate: startDate && endRaw < startDate ? startDate : endRaw,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    plan: Array.isArray(raw.plan) ? raw.plan.map(normalizePlanItem).filter((item): item is PlanItem => item !== null) : [],
    packing: Array.isArray(raw.packing) ? raw.packing.map(normalizePackItem).filter((item): item is PackItem => item !== null) : [],
  };
  if (str(raw.notes).trim()) trip.notes = str(raw.notes);
  else delete trip.notes;
  if (typeof raw.budget === 'number' && Number.isFinite(raw.budget) && raw.budget > 0) trip.budget = raw.budget;
  else delete trip.budget;
  return trip;
};

/** Anything that is not an array becomes [] (the pages refuse to save over unreadable data). */
export const normalizeTrips = (raw: unknown): Trip[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const trips: Trip[] = [];
  raw.forEach((item, index) => {
    const trip = normalizeTrip(item, index);
    if (!trip) return;
    if (seen.has(trip.id)) trip.id = `${trip.id}-${index}`;
    seen.add(trip.id);
    trips.push(trip);
  });
  return trips;
};

// ---------- status / countdown ----------

export type TripPhase = 'upcoming' | 'ongoing' | 'past' | 'undated';

export const tripPhase = (trip: Pick<Trip, 'startDate' | 'endDate'>, today: string): TripPhase => {
  if (!isValidIsoDate(trip.startDate)) return 'undated';
  const end = isValidIsoDate(trip.endDate) ? trip.endDate : trip.startDate;
  if (today < trip.startDate) return 'upcoming';
  if (today > end) return 'past';
  return 'ongoing';
};

/** Number of days (inclusive) of the trip, at least 1; 0 when undated. */
export const tripDayCount = (trip: Pick<Trip, 'startDate' | 'endDate'>) =>
  isValidIsoDate(trip.startDate) ? Math.max(1, daysBetween(trip.startDate, isValidIsoDate(trip.endDate) ? trip.endDate : trip.startDate) + 1) : 0;

/** "12 gün kaldı", "Yarın", "Bugün başlıyor", "Devam ediyor · 2/5. gün", "3 gün önce bitti". */
export const countdownLabel = (trip: Pick<Trip, 'startDate' | 'endDate'>, today: string, en = false) => {
  const phase = tripPhase(trip, today);
  if (phase === 'undated') return en ? 'No date' : 'Tarih yok';
  if (phase === 'upcoming') {
    const days = daysBetween(today, trip.startDate);
    if (days === 1) return en ? 'Tomorrow' : 'Yarın';
    return en ? `${days} days left` : `${days} gün kaldı`;
  }
  if (phase === 'ongoing') {
    const dayIndex = daysBetween(trip.startDate, today) + 1;
    if (dayIndex === 1 && tripDayCount(trip) > 1) return en ? 'Starts today' : 'Bugün başlıyor';
    const total = tripDayCount(trip);
    if (total <= 1) return en ? 'Today' : 'Bugün';
    return en ? `Ongoing · day ${dayIndex}/${total}` : `Devam ediyor · ${dayIndex}/${total}. gün`;
  }
  const ago = daysBetween(trip.endDate || trip.startDate, today);
  if (ago === 1) return en ? 'Ended yesterday' : 'Dün bitti';
  if (ago < 60) return en ? `Ended ${ago} days ago` : `${ago} gün önce bitti`;
  return en ? 'Past' : 'Geçmiş';
};

/** Upcoming = ongoing + future + undated (soonest first); past = most recent first. */
export const groupTrips = (trips: Trip[], today: string) => {
  const upcoming: Trip[] = [];
  const past: Trip[] = [];
  trips.forEach((trip) => (tripPhase(trip, today) === 'past' ? past : upcoming).push(trip));
  upcoming.sort((a, b) => {
    const ka = a.startDate || '9999-99-99';
    const kb = b.startDate || '9999-99-99';
    return ka === kb ? b.createdAt - a.createdAt : ka < kb ? -1 : 1;
  });
  past.sort((a, b) => (a.endDate === b.endDate ? b.createdAt - a.createdAt : a.endDate < b.endDate ? 1 : -1));
  return { upcoming, past };
};

// ---------- plan ----------

const MAX_PLAN_DAYS = 60;

/** Every day of the trip (capped) plus any other day that has plan items; items sorted by time. */
export const planByDay = (trip: Trip) => {
  const map = new Map<string, PlanItem[]>();
  if (isValidIsoDate(trip.startDate)) {
    const count = Math.min(MAX_PLAN_DAYS, tripDayCount(trip));
    for (let index = 0; index < count; index += 1) map.set(addDaysIso(trip.startDate, index), []);
  }
  trip.plan.forEach((item) => {
    const key = item.date || '';
    if (!map.has(key)) map.set(key, []);
    (map.get(key) as PlanItem[]).push(item);
  });
  return [...map.entries()]
    .sort(([a], [b]) => (a === b ? 0 : a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1))
    .map(([date, items]) => ({
      date,
      dayIndex: date && isValidIsoDate(trip.startDate) ? daysBetween(trip.startDate, date) + 1 : null,
      items: [...items].sort((x, y) => {
        const tx = x.time || '99:99';
        const ty = y.time || '99:99';
        return tx === ty ? 0 : tx < ty ? -1 : 1;
      }),
    }));
};

// ---------- packing ----------

/** Turkish-aware lower case without Intl (I→ı, İ→i). */
export const trLower = (value: string) => value.replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase();
const packKey = (name: string) => trLower(name.trim().replace(/\s+/g, ' '));

export const packingProgress = (items: PackItem[]) => {
  const total = items.length;
  const done = items.filter((item) => item.checked).length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
};

export const packingByCategory = (items: PackItem[]) =>
  PACK_CATEGORIES.map((category) => ({ ...category, items: items.filter((item) => item.category === category.id) })).filter((group) => group.items.length > 0);

export const hasPackItem = (items: PackItem[], name: string) => {
  const key = packKey(name);
  return items.some((item) => packKey(item.name) === key);
};

export type PackTemplate = { id: string; label: string; labelEn: string; items: [PackCategory, string][] };

export const PACK_TEMPLATES: PackTemplate[] = [
  {
    id: 'weekend',
    label: 'Hafta sonu',
    labelEn: 'Weekend',
    items: [
      ['giyim', 'Tişört'], ['giyim', 'Pantolon'], ['giyim', 'İç çamaşırı'], ['giyim', 'Çorap'], ['giyim', 'Pijama'], ['giyim', 'Rahat ayakkabı'],
      ['bakim', 'Diş fırçası'], ['bakim', 'Diş macunu'], ['bakim', 'Deodorant'], ['bakim', 'Şampuan'],
      ['elektronik', 'Telefon şarj aleti'], ['elektronik', 'Powerbank'], ['elektronik', 'Kulaklık'],
      ['belgeler', 'Kimlik'], ['belgeler', 'Banka kartı'],
      ['diger', 'Su şişesi'],
    ],
  },
  {
    id: 'summer',
    label: 'Yaz tatili',
    labelEn: 'Summer holiday',
    items: [
      ['giyim', 'Mayo / bikini'], ['giyim', 'Şort'], ['giyim', 'Tişört'], ['giyim', 'İç çamaşırı'], ['giyim', 'Çorap'], ['giyim', 'Pijama'], ['giyim', 'Terlik'], ['giyim', 'Şapka'], ['giyim', 'Hafif ceket'],
      ['bakim', 'Güneş kremi'], ['bakim', 'Diş fırçası'], ['bakim', 'Diş macunu'], ['bakim', 'Deodorant'], ['bakim', 'Şampuan'], ['bakim', 'Sivrisinek kovucu'], ['bakim', 'İlaçlar'],
      ['elektronik', 'Telefon şarj aleti'], ['elektronik', 'Powerbank'], ['elektronik', 'Kulaklık'],
      ['belgeler', 'Kimlik'], ['belgeler', 'Pasaport'], ['belgeler', 'Rezervasyon belgeleri'], ['belgeler', 'Banka kartı'],
      ['diger', 'Güneş gözlüğü'], ['diger', 'Plaj havlusu'], ['diger', 'Su şişesi'],
    ],
  },
  {
    id: 'business',
    label: 'İş seyahati',
    labelEn: 'Business trip',
    items: [
      ['giyim', 'Takım elbise / ceket'], ['giyim', 'Gömlek'], ['giyim', 'Kemer'], ['giyim', 'Klasik ayakkabı'], ['giyim', 'İç çamaşırı'], ['giyim', 'Çorap'], ['giyim', 'Pijama'],
      ['bakim', 'Diş fırçası'], ['bakim', 'Diş macunu'], ['bakim', 'Deodorant'], ['bakim', 'Tıraş seti'], ['bakim', 'Parfüm'],
      ['elektronik', 'Laptop'], ['elektronik', 'Laptop şarj aleti'], ['elektronik', 'Telefon şarj aleti'], ['elektronik', 'Powerbank'], ['elektronik', 'Kulaklık'], ['elektronik', 'Priz adaptörü'],
      ['belgeler', 'Kimlik'], ['belgeler', 'Kartvizit'], ['belgeler', 'Uçak / otel rezervasyonu'], ['belgeler', 'Banka kartı'],
      ['diger', 'Not defteri ve kalem'],
    ],
  },
  {
    id: 'winter',
    label: 'Kış',
    labelEn: 'Winter',
    items: [
      ['giyim', 'Mont'], ['giyim', 'Kazak'], ['giyim', 'Termal içlik'], ['giyim', 'Bere'], ['giyim', 'Atkı'], ['giyim', 'Eldiven'], ['giyim', 'Kalın çorap'], ['giyim', 'Bot'], ['giyim', 'İç çamaşırı'], ['giyim', 'Pijama'],
      ['bakim', 'Nemlendirici krem'], ['bakim', 'Dudak kremi'], ['bakim', 'Diş fırçası'], ['bakim', 'Diş macunu'], ['bakim', 'Deodorant'], ['bakim', 'İlaçlar'],
      ['elektronik', 'Telefon şarj aleti'], ['elektronik', 'Powerbank'],
      ['belgeler', 'Kimlik'], ['belgeler', 'Banka kartı'],
      ['diger', 'Termos'],
    ],
  },
];

/** Adds the template's items that are not on the list yet (case-insensitive name match). */
export const applyPackTemplate = (items: PackItem[], templateId: string, makeId: () => string = () => createTravelId('pack')) => {
  const template = PACK_TEMPLATES.find((item) => item.id === templateId);
  if (!template) return { items, added: 0, skipped: 0 };
  const keys = new Set(items.map((item) => packKey(item.name)));
  const next = [...items];
  let added = 0;
  let skipped = 0;
  template.items.forEach(([category, name]) => {
    const key = packKey(name);
    if (keys.has(key)) {
      skipped += 1;
      return;
    }
    keys.add(key);
    next.push({ id: makeId(), name, category, checked: false });
    added += 1;
  });
  return { items: added ? next : items, added, skipped };
};

/** Plain-text packing list for the clipboard. */
export const packingListText = (trip: Pick<Trip, 'name' | 'destination' | 'startDate' | 'endDate' | 'packing'>, en = false) => {
  const lines: string[] = [];
  const range = formatTripRange(trip.startDate, trip.endDate);
  lines.push(`${trip.name}${trip.destination && trip.destination !== trip.name ? ` – ${trip.destination}` : ''}${range ? ` (${range})` : ''}`);
  const progress = packingProgress(trip.packing);
  lines.push(en ? `Packing list: ${progress.done}/${progress.total} packed` : `Valiz listesi: ${progress.done}/${progress.total} hazır`);
  packingByCategory(trip.packing).forEach((group) => {
    lines.push('');
    lines.push(`${en ? group.labelEn : group.label}:`);
    group.items.forEach((item) => lines.push(`${item.checked ? '[x]' : '[ ]'} ${item.name}`));
  });
  return lines.join('\n');
};

/** Upcoming trip to open by default: ongoing/soonest upcoming, else the latest past one. */
export const defaultTripId = (trips: Trip[], today: string) => {
  const { upcoming, past } = groupTrips(trips, today);
  return upcoming[0]?.id || past[0]?.id || '';
};
