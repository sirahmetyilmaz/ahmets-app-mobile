// Doğum günleri & hediyeler: model + saf mantık. Web (src/pages/life/giftsCore.ts) ve mobil
// (components/screens/life/giftsCore.ts) kopyaları birebir aynıdır; import kullanmaz.
//
// Kişi listesi takvimin '@TakvimScreen:fixedAnnualEvents' anahtarından okunur
// ({ id, month 'MM', day 'DD', title, description?, type?: 'birthday' | 'myBirthday' | 'other' }).
// Hediye verisi '@Gifts:state' = { people: { [fixedEventId]: { name?, month?, day?, ideas: GiftIdea[] } } }
//   GiftIdea = { id, title, price?, link? (yalnız https), note?, status: 'idea'|'bought'|'given', year?, createdAt }
// name/month/day: kişinin son bilinen adı/tarihi; etkinlik takvimden silinirse "Takvimden silinenler"de gösterilir.
// Bilinmeyen alanlar korunur.

export const GIFTS_KEY = '@Gifts:state';
export const FIXED_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';

export type GiftStatus = 'idea' | 'bought' | 'given';
export const GIFT_STATUSES: { id: GiftStatus; label: string; labelEn: string }[] = [
  { id: 'idea', label: 'Fikir', labelEn: 'Idea' },
  { id: 'bought', label: 'Alındı', labelEn: 'Bought' },
  { id: 'given', label: 'Verildi', labelEn: 'Given' },
];

export type GiftIdea = { id: string; title: string; price?: number; link?: string; note?: string; status: GiftStatus; year?: number; createdAt: number };
export type GiftPerson = { name?: string; month?: string; day?: string; ideas: GiftIdea[] };
export type GiftsState = { people: Record<string, GiftPerson> };

export type CalendarFixedEvent = { id: string; month: string; day: string; title: string; description?: string; type?: 'birthday' | 'myBirthday' | 'other' };

type AnyRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is AnyRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

export const createGiftId = () => `gift-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------- dates ----------

export const todayIsoLocal = (now: Date = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

const isoToUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const daysUntil = (from: string, to: string) => Math.round((isoToUtc(to) - isoToUtc(from)) / 86400000);

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Valid month/day for a yearly date (checked against a leap year, so 29.02 is allowed). */
export const isValidMonthDay = (month: number, day: number) =>
  Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2024, month, 0)).getUTCDate();

const monthDayNumbers = (event: { month?: unknown; day?: unknown }) => {
  const month = Number(String(event.month ?? '').trim());
  const day = Number(String(event.day ?? '').trim());
  return isValidMonthDay(month, day) ? { month, day } : null;
};

/** Next date (today counts) of a yearly date; 29 Feb falls on 28 Feb in non-leap years (same as the calendar). */
export const nextAnnualDate = (month: number, day: number, today: string) => {
  const year = Number(today.slice(0, 4));
  const forYear = (y: number) => `${y}-${String(month).padStart(2, '0')}-${String(month === 2 && day === 29 && !isLeap(y) ? 28 : day).padStart(2, '0')}`;
  const current = forYear(year);
  return current >= today ? current : forYear(year + 1);
};

const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const formatMonthDay = (month: number, day: number, en = false) => (en ? `${MONTHS_EN[month - 1]} ${day}` : `${day} ${MONTHS_TR[month - 1]}`);

/**
 * Birth year from the calendar description, only when unambiguous: exactly one 4-digit number between
 * 1900 and this year and no other 4+ digit number (e.g. "1990", "Doğum yılı: 1990", "12.03.1990").
 */
export const parseBirthYear = (description: unknown, currentYear: number): number | null => {
  if (typeof description !== 'string') return null;
  const numbers = description.match(/\d+/g) || [];
  const long = numbers.filter((item) => item.length >= 4);
  if (long.length !== 1 || long[0].length !== 4) return null;
  const year = Number(long[0]);
  return year >= 1900 && year <= currentYear ? year : null;
};

/** Turkish locative suffix for a year: 2025'te, 2024'te, 2020'de, 2030'da, 2000'de. */
export const yearLocative = (year: number) => {
  const n = Math.abs(Math.trunc(year));
  const last = n % 10;
  const tens = Math.floor(n / 10) % 10;
  const hundreds = Math.floor(n / 100) % 10;
  let suffix: string;
  if (last) suffix = ['', 'de', 'de', 'te', 'te', 'te', 'da', 'de', 'de', 'da'][last];
  else if (tens) suffix = ['', 'da', 'de', 'da', 'ta', 'de', 'ta', 'te', 'de', 'da'][tens];
  else if (hundreds) suffix = 'de';
  else suffix = 'de';
  return `${n}'${suffix}`;
};

// ---------- calendar people ----------

export type BirthdayPerson = {
  id: string;
  title: string;
  isMine: boolean;
  month: number;
  day: number;
  nextDate: string;
  daysLeft: number;
  /** Age turned on `nextDate`, when the birth year is known. */
  turningAge: number | null;
  birthYear: number | null;
};

/** Birthdays ('birthday' + 'myBirthday') from the raw calendar list, soonest first. Malformed entries are skipped. */
export const listBirthdayPeople = (events: unknown, today: string): BirthdayPerson[] => {
  if (!Array.isArray(events)) return [];
  const currentYear = Number(today.slice(0, 4));
  const people: BirthdayPerson[] = [];
  events.forEach((event) => {
    if (!isRecord(event)) return;
    if (event.type !== 'birthday' && event.type !== 'myBirthday') return;
    const id = event.id === undefined || event.id === null ? '' : String(event.id);
    const md = monthDayNumbers(event);
    if (!id || !md) return;
    const nextDate = nextAnnualDate(md.month, md.day, today);
    const birthYear = parseBirthYear(event.description, currentYear);
    const turningAge = birthYear !== null ? Number(nextDate.slice(0, 4)) - birthYear : null;
    people.push({
      id,
      title: str(event.title).trim(),
      isMine: event.type === 'myBirthday',
      month: md.month,
      day: md.day,
      nextDate,
      daysLeft: daysUntil(today, nextDate),
      turningAge: turningAge !== null && turningAge >= 0 && turningAge < 130 ? turningAge : null,
      birthYear,
    });
  });
  return people.sort((a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title, 'tr'));
};

export const daysLeftLabel = (daysLeft: number, en = false) => {
  if (daysLeft === 0) return en ? 'Today 🎉' : 'Bugün 🎉';
  if (daysLeft === 1) return en ? 'Tomorrow' : 'Yarın';
  return en ? `${daysLeft} days left` : `${daysLeft} gün kaldı`;
};

/** True when the stored raw value can be safely extended (nothing stored, or a JSON array). */
export const parseFixedEventsRaw = (raw: string | null): { ok: true; list: unknown[] } | { ok: false } => {
  if (raw === null || raw.trim() === '') return { ok: true, list: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null) return { ok: true, list: [] };
    return Array.isArray(parsed) ? { ok: true, list: parsed } : { ok: false };
  } catch {
    return { ok: false };
  }
};

/** A new birthday in the calendar's exact format (zero-padded strings, unique id). */
export const buildBirthdayEvent = (existing: unknown[], input: { title: string; month: number; day: number; birthYear?: number | null }, now = Date.now()): CalendarFixedEvent => {
  const ids = new Set(existing.map((item) => (isRecord(item) && item.id !== undefined && item.id !== null ? String(item.id) : '')));
  let id = `fixed-${now}`;
  let counter = 1;
  while (ids.has(id)) {
    id = `fixed-${now}-${counter}`;
    counter += 1;
  }
  const event: CalendarFixedEvent = {
    id,
    month: String(input.month).padStart(2, '0'),
    day: String(input.day).padStart(2, '0'),
    title: input.title.trim(),
    type: 'birthday',
  };
  if (input.birthYear) event.description = `Doğum yılı: ${input.birthYear}`;
  return event;
};

/** Same person + date already in the calendar (case-insensitive title)? */
export const findDuplicateBirthday = (existing: unknown[], title: string, month: number, day: number) => {
  const key = title.trim().replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase();
  return existing.some((item) => {
    if (!isRecord(item) || (item.type !== 'birthday' && item.type !== 'myBirthday')) return false;
    const md = monthDayNumbers(item);
    return !!md && md.month === month && md.day === day && str(item.title).trim().replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase() === key;
  });
};

// ---------- gift state ----------

const STATUS_IDS = new Set<string>(['idea', 'bought', 'given']);

/** 'https://…' kept; 'www.x.com' / 'x.com/a' become https; http:, javascript: etc. → null. */
export const normalizeGiftLink = (value: string): string | null => {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) candidate = `https://${candidate.replace(/^\/+/, '')}`;
  if (!/^https:\/\/[^\s/?#@]+\.[^\s/?#@]{2,}([/?#][^\s]*)?$/i.test(candidate)) return null;
  return candidate.length <= 500 ? candidate : null;
};

const normalizeIdea = (raw: unknown, index: number): GiftIdea | null => {
  if (!isRecord(raw)) return null;
  const title = str(raw.title).trim();
  if (!title) return null;
  const idea: GiftIdea & AnyRecord = {
    ...raw,
    id: str(raw.id) || `gift-${index}`,
    title,
    status: typeof raw.status === 'string' && STATUS_IDS.has(raw.status) ? (raw.status as GiftStatus) : 'idea',
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  };
  if (typeof raw.price === 'number' && Number.isFinite(raw.price) && raw.price > 0) idea.price = raw.price;
  else delete idea.price;
  const link = typeof raw.link === 'string' ? normalizeGiftLink(raw.link) : null;
  if (link) idea.link = link;
  else delete idea.link;
  if (str(raw.note).trim()) idea.note = str(raw.note);
  else delete idea.note;
  if (typeof raw.year === 'number' && Number.isInteger(raw.year) && raw.year >= 1900 && raw.year <= 2200) idea.year = raw.year;
  else delete idea.year;
  return idea;
};

const normalizePerson = (raw: unknown): GiftPerson => {
  const record = isRecord(raw) ? raw : {};
  const person: GiftPerson & AnyRecord = {
    ...record,
    ideas: Array.isArray(record.ideas) ? record.ideas.map(normalizeIdea).filter((item): item is GiftIdea => item !== null) : [],
  };
  if (typeof record.name === 'string') person.name = record.name;
  else delete person.name;
  if (typeof record.month === 'string') person.month = record.month;
  else delete person.month;
  if (typeof record.day === 'string') person.day = record.day;
  else delete person.day;
  return person;
};

export const normalizeGiftsState = (raw: unknown): GiftsState => {
  const record = isRecord(raw) ? raw : {};
  const peopleRaw = isRecord(record.people) ? record.people : {};
  const people: Record<string, GiftPerson> = {};
  Object.keys(peopleRaw).forEach((id) => {
    people[id] = normalizePerson(peopleRaw[id]);
  });
  return { ...record, people } as GiftsState;
};

const ensurePerson = (state: GiftsState, person: Pick<BirthdayPerson, 'id' | 'title' | 'month' | 'day'>): GiftPerson => {
  const current = state.people[person.id] || { ideas: [] };
  return { ...current, name: person.title, month: String(person.month).padStart(2, '0'), day: String(person.day).padStart(2, '0') };
};

/** Adds or replaces an idea of a person (also refreshes the person's name/date snapshot). */
export const upsertIdea = (state: GiftsState, person: Pick<BirthdayPerson, 'id' | 'title' | 'month' | 'day'>, idea: GiftIdea): GiftsState => {
  const current = ensurePerson(state, person);
  const exists = current.ideas.some((item) => item.id === idea.id);
  return {
    ...state,
    people: { ...state.people, [person.id]: { ...current, ideas: exists ? current.ideas.map((item) => (item.id === idea.id ? idea : item)) : [...current.ideas, idea] } },
  };
};

/** Updates an idea of a stored person (also orphaned ones); no-op when missing. */
export const updateIdea = (state: GiftsState, personId: string, ideaId: string, producer: (idea: GiftIdea) => GiftIdea): GiftsState => {
  const current = state.people[personId];
  if (!current || !current.ideas.some((item) => item.id === ideaId)) return state;
  return { ...state, people: { ...state.people, [personId]: { ...current, ideas: current.ideas.map((item) => (item.id === ideaId ? producer(item) : item)) } } };
};

export const removeIdea = (state: GiftsState, personId: string, ideaId: string): { state: GiftsState; removed: GiftIdea | null; index: number } => {
  const current = state.people[personId];
  const index = current ? current.ideas.findIndex((item) => item.id === ideaId) : -1;
  if (!current || index < 0) return { state, removed: null, index: -1 };
  const ideas = current.ideas.filter((item) => item.id !== ideaId);
  return { state: { ...state, people: { ...state.people, [personId]: { ...current, ideas } } }, removed: current.ideas[index], index };
};

/** Puts a removed idea back (undo); keeps the person record even if it was emptied meanwhile. */
export const restoreIdea = (state: GiftsState, personId: string, idea: GiftIdea, index: number, snapshot?: Pick<GiftPerson, 'name' | 'month' | 'day'>): GiftsState => {
  const current = state.people[personId] || { ...(snapshot || {}), ideas: [] };
  if (current.ideas.some((item) => item.id === idea.id)) return state;
  const ideas = [...current.ideas];
  ideas.splice(Math.max(0, Math.min(index, ideas.length)), 0, idea);
  return { ...state, people: { ...state.people, [personId]: { ...current, ideas } } };
};

/** Status change; 'given' gets the given year (default this year), other statuses drop it. */
export const withStatus = (idea: GiftIdea, status: GiftStatus, currentYear: number): GiftIdea => {
  const next: GiftIdea = { ...idea, status };
  if (status === 'given') next.year = idea.year || currentYear;
  else delete next.year;
  return next;
};

/** Open ideas (idea/bought) first: bought before idea, then newest. */
export const activeIdeas = (person: GiftPerson | undefined) =>
  (person?.ideas || []).filter((idea) => idea.status !== 'given').sort((a, b) => (a.status === b.status ? b.createdAt - a.createdAt : a.status === 'bought' ? -1 : 1));

/** Given gifts, newest year first: [{ year, label: "2025'te: kitap", idea }]. */
export const giftHistory = (person: GiftPerson | undefined) =>
  (person?.ideas || [])
    .filter((idea) => idea.status === 'given')
    .sort((a, b) => (b.year || 0) - (a.year || 0) || b.createdAt - a.createdAt)
    .map((idea) => ({ idea, year: idea.year || null, label: idea.year ? `${yearLocative(idea.year)}: ${idea.title}` : idea.title }));

/** Gift records whose calendar event no longer exists (and that still hold ideas). */
export const orphanedPeople = (state: GiftsState, people: BirthdayPerson[]) => {
  const known = new Set(people.map((person) => person.id));
  return Object.keys(state.people)
    .filter((id) => !known.has(id) && state.people[id].ideas.length > 0)
    .map((id) => ({ id, person: state.people[id] }))
    .sort((a, b) => (a.person.name || '').localeCompare(b.person.name || '', 'tr'));
};

export const giftCounts = (person: GiftPerson | undefined) => {
  const ideas = person?.ideas || [];
  return {
    ideas: ideas.filter((idea) => idea.status === 'idea').length,
    bought: ideas.filter((idea) => idea.status === 'bought').length,
    given: ideas.filter((idea) => idea.status === 'given').length,
  };
};
