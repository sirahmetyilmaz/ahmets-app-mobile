/**
 * "Para" money hub (budget + subscriptions + bills) shared verbatim by the web app
 * (src/pages/money/moneyCore.ts) and the mobile app (components/screens/money/moneyCore.ts).
 * No imports, no platform APIs: keep both copies byte-identical so both apps show the same numbers.
 *
 * Storage: '@Money:state' (this model) and '@Finance:debtPlanner' (cards, read + linked writes).
 * - Subscriptions paid with a card appear on that card's statements as virtual (computed, never stored)
 *   expenses with ids `sub:<subId>:<YYYY-MM>`.
 * - A bill paid with a card writes a real card expense with `source: { kind: 'bill', billId, period }`;
 *   un-paying removes exactly that expense.
 * - The budget counts manual entries + the owner's card expenses + subscription charges + paid bills.
 *   Card payments are never counted (they only move money to the card).
 */

export const MONEY_KEY = '@Money:state';
export const MONEY_DEBT_PLANNER_KEY = '@Finance:debtPlanner';

// ---------------------------------------------------------------------------------------------
// Small helpers (duplicated from financeMath on purpose: this file has no imports)
// ---------------------------------------------------------------------------------------------

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const rounded = Math.round(Math.abs(value) * 100 + 1e-7) / 100;
  return rounded === 0 ? 0 : sign * rounded;
}

const sumMoney = (values: number[]) => roundMoney(values.reduce((total, value) => total + value, 0));

export function daysInMonth(year: number, month1: number): number {
  return new Date(year, month1, 0).getDate();
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

const pad2 = (value: number) => String(value).padStart(2, '0');

export const isoOf = (year: number, month1: number, day: number) => `${year}-${pad2(month1)}-${pad2(day)}`;

export function todayIsoLocal(date: Date = new Date()): string {
  return isoOf(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Month index = year * 12 + (month - 1) (same as financeMath). */
export const monthIndexOf = (year: number, month1: number) => year * 12 + (month1 - 1);

export function monthFromIndex(index: number): { year: number; month: number } {
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

/** 'YYYY-MM' key of a month index. */
export function monthKeyFromIndex(index: number): string {
  const { year, month } = monthFromIndex(index);
  return `${year}-${pad2(month)}`;
}

export function monthIndexFromKey(key: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(key || '');
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return monthIndexOf(Number(match[1]), month);
}

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && monthIndexFromKey(value) !== null;
}

/** 'YYYY-MM' of an ISO date. */
export const monthKeyOfDate = (iso: string) => iso.slice(0, 7);

export function addMonthsToKey(key: string, count: number): string {
  const index = monthIndexFromKey(key);
  return index === null ? key : monthKeyFromIndex(index + count);
}

export const TR_MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function monthKeyLabel(key: string, english = false): string {
  const index = monthIndexFromKey(key);
  if (index === null) return key;
  const { year, month } = monthFromIndex(index);
  return `${(english ? EN_MONTHS : TR_MONTHS)[month - 1]} ${year}`;
}

/** Statement month index of a purchase date (after the cut-off day it belongs to the next statement). */
export function statementMonthIndexOf(iso: string, statementDay?: number | null): number | null {
  if (!isIsoDate(iso)) return null;
  const [year, month, day] = iso.split('-').map(Number);
  const base = monthIndexOf(year, month);
  if (!statementDay) return base;
  return day > Math.min(statementDay, daysInMonth(year, month)) ? base + 1 : base;
}

/** Splits an amount into n installments in whole kuruş; the last one absorbs the remainder (as financeMath). */
export function installmentSharesOf(amount: number, count: number): number[] {
  const n = Math.min(120, Math.max(1, Math.round(Number.isFinite(count) ? count : 1)));
  const cents = Math.round(Math.max(0, amount) * 100 + 1e-7);
  const baseCents = Math.floor(cents / n);
  const shares: number[] = [];
  for (let index = 0; index < n; index += 1) shares.push((index === n - 1 ? cents - baseCents * (n - 1) : baseCents) / 100);
  return shares;
}

let idCounter = 0;
export function createMoneyId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Lower-case with Turkish I/İ and without diacritics, for keyword matching and duplicate checks. */
export function foldText(value: string): string {
  return String(value || '')
    .replace(/I/g, 'ı')
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
    .trim();
}

const cleanLine = (value: unknown, max: number): string => {
  if (typeof value !== 'string') return '';
  let text = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    text += code < 32 || code === 127 ? ' ' : value[index];
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
};

// ---------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------

export type MoneyKind = 'expense' | 'income';

export type MoneyCategory = { id: string; name: string; kind: MoneyKind };

export const OTHER_EXPENSE_ID = 'diger';
export const OTHER_INCOME_ID = 'diger-gelir';
/** Pseudo category for card expenses without a category (never stored in the list). */
export const CARD_CATEGORY_ID = 'kart';

export const DEFAULT_CATEGORIES: MoneyCategory[] = [
  { id: 'market', name: 'Market', kind: 'expense' },
  { id: 'fatura', name: 'Fatura', kind: 'expense' },
  { id: 'kira', name: 'Kira', kind: 'expense' },
  { id: 'ulasim', name: 'Ulaşım', kind: 'expense' },
  { id: 'eglence', name: 'Eğlence', kind: 'expense' },
  { id: 'saglik', name: 'Sağlık', kind: 'expense' },
  { id: 'abonelik', name: 'Abonelik', kind: 'expense' },
  { id: 'giyim', name: 'Giyim', kind: 'expense' },
  { id: 'yeme', name: 'Yeme-İçme', kind: 'expense' },
  { id: OTHER_EXPENSE_ID, name: 'Diğer', kind: 'expense' },
  { id: 'maas', name: 'Maaş', kind: 'income' },
  { id: OTHER_INCOME_ID, name: 'Diğer gelir', kind: 'income' },
];

/** 'cash' | 'bank' | 'card:<cardId>' (a card of the debt planner). */
export type PayMethod = string;

export const cardMethod = (cardId: string): PayMethod => `card:${cardId}`;

export function methodCardId(method: PayMethod | undefined): string | null {
  return typeof method === 'string' && method.startsWith('card:') && method.length > 5 ? method.slice(5) : null;
}

export type MoneyTransaction = {
  id: string;
  kind: MoneyKind;
  amount: number;
  date: string;
  categoryId: string;
  method: PayMethod;
  note?: string;
  createdAt?: number;
};

export type SubscriptionCycle = 'monthly' | 'yearly';

export type MoneySubscription = {
  id: string;
  name: string;
  amount: number;
  cycle: SubscriptionCycle;
  /** Day of month the charge happens (1–31; short months use their last day). */
  billingDay: number;
  /** First possible charge date (ISO). For yearly ones its month is the charge month. */
  startDate: string;
  /** Cancel / end date (ISO): no charges after it. */
  endDate?: string;
  categoryId: string;
  method: PayMethod;
  note?: string;
};

export type BillRecord = {
  /** Bill month ('YYYY-MM'). */
  period: string;
  amount: number;
  paidDate: string;
  method: PayMethod;
};

export type MoneyBill = {
  id: string;
  name: string;
  categoryId: string;
  /** Typical due day (1–31). */
  dueDay?: number;
  method: PayMethod;
  /** Typical amount (pre-fills "Ödendi"). */
  amount?: number;
  /** First month the bill is shown ('YYYY-MM'). */
  startMonth?: string;
  records: BillRecord[];
};

export type MoneyState = {
  categories: MoneyCategory[];
  transactions: MoneyTransaction[];
  subscriptions: MoneySubscription[];
  bills: MoneyBill[];
  /** Entries that could not be read (kept so they are never lost on the next save). */
  unreadableEntries?: Record<string, unknown[]>;
};

/** Minimal structural view of a debt-planner card / expense (financeMath types are compatible). */
export type CoreExpense = {
  id: string;
  title: string;
  amount: number;
  date: string;
  installments?: number;
  forMonth?: number;
  categoryId?: string;
  source?: { kind: string; [key: string]: unknown };
  virtual?: boolean;
};
export type CoreCard = { id: string; name: string; statementDay?: number; personId?: string; expenses: CoreExpense[] };
export type CorePlanner = { cards: CoreCard[] };

export const OWNER_PERSON_ID = 'me';
export const isOwnerCard = (card: Pick<CoreCard, 'personId'>) => !card.personId || card.personId === OWNER_PERSON_ID;

// ---------------------------------------------------------------------------------------------
// Normalizing (unknown fields are kept; unreadable entries are quarantined, never dropped)
// ---------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Number, plain numeric string or Turkish formatted string ("1.234,50"); null when unreadable or < 0. */
export function readStoredAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value <= 1e10 ? roundMoney(value) : null;
  if (typeof value !== 'string') return null;
  const parsed = parseTrAmount(value);
  return parsed !== null && parsed >= 0 && parsed <= 1e10 ? roundMoney(parsed) : null;
}

const readDay = (value: unknown): number | undefined => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 31 ? parsed : undefined;
};

const readMethod = (value: unknown): PayMethod => (value === 'bank' || methodCardId(value as string) ? (value as string) : 'cash');

function normalizeCategories(raw: unknown): MoneyCategory[] {
  if (!Array.isArray(raw)) return DEFAULT_CATEGORIES.map((category) => ({ ...category }));
  const seen = new Set<string>();
  const list: MoneyCategory[] = [];
  raw.forEach((entry) => {
    if (!isRecord(entry)) return;
    const id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 80) : '';
    if (!id || seen.has(id) || id === CARD_CATEGORY_ID) return;
    seen.add(id);
    const kind: MoneyKind = entry.kind === 'income' ? 'income' : 'expense';
    list.push({ ...entry, id, kind, name: cleanLine(entry.name, 40) || 'Kategori' } as MoneyCategory);
  });
  // The fallback targets always exist (items of deleted categories show under them).
  DEFAULT_CATEGORIES.filter((category) => category.id === OTHER_EXPENSE_ID || category.id === OTHER_INCOME_ID).forEach((category) => {
    if (!seen.has(category.id)) list.push({ ...category });
  });
  return list;
}

export function normalizeMoney(value: unknown): MoneyState {
  const raw = isRecord(value) ? value : {};
  const unreadable: Record<string, unknown[]> = {};
  if (isRecord(raw.unreadableEntries)) {
    Object.entries(raw.unreadableEntries).forEach(([key, list]) => {
      if (Array.isArray(list) && list.length) unreadable[key] = [...list];
    });
  }
  const quarantine = (key: string, entry: unknown) => {
    unreadable[key] = [...(unreadable[key] || []), entry];
  };
  const uniqueId = (seen: Set<string>, id: unknown, fallback: string) => {
    let next = typeof id === 'string' && id.trim() ? id.trim().slice(0, 100) : fallback;
    while (seen.has(next)) next = `${next}-x`;
    seen.add(next);
    return next;
  };

  const txSeen = new Set<string>();
  const transactions: MoneyTransaction[] = [];
  (Array.isArray(raw.transactions) ? raw.transactions : []).forEach((entry, index) => {
    if (!isRecord(entry)) return quarantine('transactions', entry);
    const amount = readStoredAmount(entry.amount);
    if (amount === null || !isIsoDate(entry.date)) return quarantine('transactions', entry);
    const kind: MoneyKind = entry.kind === 'income' ? 'income' : 'expense';
    const item = {
      ...entry,
      id: uniqueId(txSeen, entry.id, `tx-${index + 1}`),
      kind,
      amount,
      date: entry.date,
      categoryId: typeof entry.categoryId === 'string' && entry.categoryId ? entry.categoryId : kind === 'income' ? OTHER_INCOME_ID : OTHER_EXPENSE_ID,
      method: readMethod(entry.method),
    } as MoneyTransaction;
    if (typeof entry.note === 'string' && entry.note.trim()) item.note = cleanLine(entry.note, 200);
    else delete item.note;
    transactions.push(item);
  });

  const subSeen = new Set<string>();
  const subscriptions: MoneySubscription[] = [];
  (Array.isArray(raw.subscriptions) ? raw.subscriptions : []).forEach((entry, index) => {
    if (!isRecord(entry)) return quarantine('subscriptions', entry);
    const amount = readStoredAmount(entry.amount);
    if (amount === null || !isIsoDate(entry.startDate)) return quarantine('subscriptions', entry);
    const item = {
      ...entry,
      id: uniqueId(subSeen, entry.id, `sub-${index + 1}`),
      name: cleanLine(entry.name, 80) || 'Abonelik',
      amount,
      cycle: entry.cycle === 'yearly' ? 'yearly' : 'monthly',
      billingDay: readDay(entry.billingDay) || Number(entry.startDate.slice(8, 10)),
      startDate: entry.startDate,
      categoryId: typeof entry.categoryId === 'string' && entry.categoryId ? entry.categoryId : 'abonelik',
      method: readMethod(entry.method),
    } as MoneySubscription;
    if (isIsoDate(entry.endDate)) item.endDate = entry.endDate;
    else delete item.endDate;
    if (typeof entry.note === 'string' && entry.note.trim()) item.note = cleanLine(entry.note, 200);
    else delete item.note;
    subscriptions.push(item);
  });

  const billSeen = new Set<string>();
  const bills: MoneyBill[] = [];
  (Array.isArray(raw.bills) ? raw.bills : []).forEach((entry, index) => {
    if (!isRecord(entry)) return quarantine('bills', entry);
    const records: BillRecord[] = [];
    const periods = new Set<string>();
    const badRecords: unknown[] = [];
    (Array.isArray(entry.records) ? entry.records : []).forEach((record) => {
      if (!isRecord(record)) return badRecords.push(record);
      const amount = readStoredAmount(record.amount);
      if (amount === null || !isMonthKey(record.period) || !isIsoDate(record.paidDate) || periods.has(record.period)) return badRecords.push(record);
      periods.add(record.period);
      records.push({ ...record, period: record.period, amount, paidDate: record.paidDate, method: readMethod(record.method) } as BillRecord);
    });
    const item = {
      ...entry,
      id: uniqueId(billSeen, entry.id, `bill-${index + 1}`),
      name: cleanLine(entry.name, 80) || 'Fatura',
      categoryId: typeof entry.categoryId === 'string' && entry.categoryId ? entry.categoryId : 'fatura',
      method: readMethod(entry.method),
      records,
    } as MoneyBill & { unreadableRecords?: unknown[] };
    const dueDay = readDay(entry.dueDay);
    if (dueDay) item.dueDay = dueDay;
    else delete item.dueDay;
    const typical = entry.amount === undefined ? null : readStoredAmount(entry.amount);
    if (typical !== null && typical > 0) item.amount = typical;
    else delete item.amount;
    if (isMonthKey(entry.startMonth)) item.startMonth = entry.startMonth;
    else delete item.startMonth;
    const keptBad = Array.isArray(entry.unreadableRecords) ? entry.unreadableRecords : [];
    if (badRecords.length || keptBad.length) item.unreadableRecords = [...keptBad, ...badRecords];
    else delete item.unreadableRecords;
    bills.push(item);
  });

  const state = { ...raw, categories: normalizeCategories(raw.categories), transactions, subscriptions, bills } as MoneyState;
  if (Object.keys(unreadable).length) state.unreadableEntries = unreadable;
  else delete state.unreadableEntries;
  return state;
}

/** Number of stored entries that could not be read (shown as a note; they are kept). */
export function unreadableCount(state: MoneyState): number {
  let count = 0;
  Object.values(state.unreadableEntries || {}).forEach((list) => {
    count += list.length;
  });
  state.bills.forEach((bill) => {
    const extra = (bill as MoneyBill & { unreadableRecords?: unknown[] }).unreadableRecords;
    if (Array.isArray(extra)) count += extra.length;
  });
  return count;
}

// ---------------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------------

export const fallbackCategoryId = (kind: MoneyKind) => (kind === 'income' ? OTHER_INCOME_ID : OTHER_EXPENSE_ID);

/** Category of an item; unknown / deleted ids resolve to "Diğer" (so no item is ever hidden). */
export function resolveCategory(categories: MoneyCategory[], id: string | undefined, kind: MoneyKind): MoneyCategory {
  const found = id ? categories.find((category) => category.id === id && category.kind === kind) : undefined;
  if (found) return found;
  const fallbackId = fallbackCategoryId(kind);
  return categories.find((category) => category.id === fallbackId) || DEFAULT_CATEGORIES.find((category) => category.id === fallbackId) as MoneyCategory;
}

export function categoryName(categories: MoneyCategory[], id: string | undefined, kind: MoneyKind = 'expense'): string {
  if (id === CARD_CATEGORY_ID) return 'Kartla harcama';
  return resolveCategory(categories, id, kind).name;
}

export const isProtectedCategory = (id: string) => id === OTHER_EXPENSE_ID || id === OTHER_INCOME_ID;

export function addCategory(state: MoneyState, name: string, kind: MoneyKind): { state: MoneyState; id: string } {
  const id = createMoneyId('cat');
  return { state: { ...state, categories: [...state.categories, { id, name: cleanLine(name, 40) || 'Kategori', kind }] }, id };
}

export function renameCategory(state: MoneyState, id: string, name: string): MoneyState {
  const clean = cleanLine(name, 40);
  if (!clean) return state;
  return { ...state, categories: state.categories.map((category) => (category.id === id ? { ...category, name: clean } : category)) };
}

/** Removes a category; its items keep their id and show under "Diğer" (undo = put the category back). */
export function deleteCategory(state: MoneyState, id: string): { state: MoneyState; removed: MoneyCategory | null; index: number } {
  const index = state.categories.findIndex((category) => category.id === id);
  if (index < 0 || isProtectedCategory(id)) return { state, removed: null, index: -1 };
  return { state: { ...state, categories: state.categories.filter((category) => category.id !== id) }, removed: state.categories[index], index };
}

export function restoreCategory(state: MoneyState, category: MoneyCategory, index: number): MoneyState {
  if (state.categories.some((item) => item.id === category.id)) return state;
  const categories = [...state.categories];
  categories.splice(Math.min(Math.max(index, 0), categories.length), 0, category);
  return { ...state, categories };
}

/** How many items (Para + the owner's card expenses) use a category. */
export function categoryUsage(state: MoneyState, planner: CorePlanner | null, id: string): number {
  let count = state.transactions.filter((item) => item.categoryId === id).length;
  count += state.subscriptions.filter((item) => item.categoryId === id).length;
  count += state.bills.filter((item) => item.categoryId === id).length;
  (planner?.cards || []).forEach((card) => {
    count += card.expenses.filter((expense) => expense.categoryId === id).length;
  });
  return count;
}

// ---------------------------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------------------------

export function subscriptionChargeDate(sub: Pick<MoneySubscription, 'billingDay'>, monthIndex: number): string {
  const { year, month } = monthFromIndex(monthIndex);
  return isoOf(year, month, Math.min(Math.max(1, sub.billingDay || 1), daysInMonth(year, month)));
}

/** Charge dates of a subscription between two ISO dates (inclusive), respecting start / end. */
export function subscriptionChargeDates(sub: MoneySubscription, fromIso: string, toIso: string): string[] {
  if (!isIsoDate(sub.startDate) || !(sub.amount > 0)) return [];
  const startIndex = monthIndexOf(Number(sub.startDate.slice(0, 4)), Number(sub.startDate.slice(5, 7)));
  const fromIndex = monthIndexOf(Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7)));
  const toIndex = monthIndexOf(Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7)));
  const dates: string[] = [];
  const first = Math.max(startIndex, fromIndex);
  if (toIndex - first > 1200) return dates;
  for (let index = first; index <= toIndex; index += 1) {
    if (sub.cycle === 'yearly' && (index - startIndex) % 12 !== 0) continue;
    const date = subscriptionChargeDate(sub, index);
    if (date < sub.startDate || date < fromIso || date > toIso) continue;
    if (sub.endDate && date > sub.endDate) continue;
    dates.push(date);
  }
  return dates;
}

export function isSubscriptionActive(sub: MoneySubscription, today: string): boolean {
  return !sub.endDate || sub.endDate >= today;
}

/** Next charge on or after `today`, null when cancelled / ended. */
export function nextChargeDate(sub: MoneySubscription, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const dates = subscriptionChargeDates(sub, today, isoOf(year + 2, 12, 31));
  return dates[0] || null;
}

export const monthlyEquivalent = (sub: Pick<MoneySubscription, 'amount' | 'cycle'>) => (sub.cycle === 'yearly' ? sub.amount / 12 : sub.amount);

export function subscriptionTotals(subs: MoneySubscription[], today: string) {
  const active = subs.filter((sub) => isSubscriptionActive(sub, today));
  const monthly = roundMoney(active.reduce((total, sub) => total + monthlyEquivalent(sub), 0));
  const yearly = roundMoney(active.reduce((total, sub) => total + (sub.cycle === 'yearly' ? sub.amount : sub.amount * 12), 0));
  return { activeCount: active.length, monthly, yearly };
}

export const subscriptionChargeId = (subId: string, date: string) => `sub:${subId}:${monthKeyOfDate(date)}`;

export type VirtualSubscriptionExpense = CoreExpense & { virtual: true; source: { kind: 'subscription'; subscriptionId: string } };

/**
 * Subscription charges of one card as read-only virtual expenses, for the statements up to
 * `throughMonthIndex` (statement month index). Computed on the fly, never stored.
 */
export function subscriptionCardCharges(card: Pick<CoreCard, 'id' | 'statementDay'>, subs: MoneySubscription[], throughMonthIndex: number): VirtualSubscriptionExpense[] {
  const method = cardMethod(card.id);
  const { year, month } = monthFromIndex(throughMonthIndex);
  const lastDate = isoOf(year, month, daysInMonth(year, month));
  const charges: VirtualSubscriptionExpense[] = [];
  subs.forEach((sub) => {
    if (sub.method !== method) return;
    subscriptionChargeDates(sub, sub.startDate, lastDate).forEach((date) => {
      const statement = statementMonthIndexOf(date, card.statementDay);
      if (statement === null || statement > throughMonthIndex) return;
      const charge: VirtualSubscriptionExpense = {
        id: subscriptionChargeId(sub.id, date),
        title: sub.name,
        amount: sub.amount,
        date,
        categoryId: sub.categoryId,
        virtual: true,
        source: { kind: 'subscription', subscriptionId: sub.id },
      };
      charges.push(charge);
    });
  });
  return charges;
}

/** The card with its subscription charges added (same object when there are none). */
export function withSubscriptionCharges<C extends CoreCard>(card: C, subs: MoneySubscription[], throughMonthIndex: number): C {
  const charges = subscriptionCardCharges(card, subs, throughMonthIndex);
  if (!charges.length) return card;
  const taken = new Set(charges.map((charge) => charge.id));
  // A stored expense with the same id (should never exist) is replaced by the computed one: no duplicates.
  const real = card.expenses.filter((expense) => !taken.has(expense.id));
  return { ...card, expenses: [...real, ...charges] as C['expenses'] };
}

export const isVirtualExpense = (expense: { virtual?: unknown; source?: { kind?: unknown } }) => expense.virtual === true;

// ---------------------------------------------------------------------------------------------
// Bills (cross-key: a card-paid bill is a real expense on the card)
// ---------------------------------------------------------------------------------------------

export const billExpenseId = (billId: string, period: string) => `bill:${billId}:${period}`;

export function billRecordFor(bill: MoneyBill, period: string): BillRecord | null {
  return bill.records.find((record) => record.period === period) || null;
}

export function billDueDate(bill: Pick<MoneyBill, 'dueDay'>, period: string): string | null {
  const index = monthIndexFromKey(period);
  if (index === null || !bill.dueDay) return null;
  const { year, month } = monthFromIndex(index);
  return isoOf(year, month, Math.min(bill.dueDay, daysInMonth(year, month)));
}

export function isBillShownIn(bill: MoneyBill, period: string): boolean {
  return !bill.startMonth || period >= bill.startMonth || Boolean(billRecordFor(bill, period));
}

const isBillExpenseOf = (expense: CoreExpense, billId: string, period: string) =>
  Boolean(expense.source && expense.source.kind === 'bill' && expense.source.billId === billId && expense.source.period === period);

/** Removes the card expenses linked to one bill month (any card). */
export function removeBillExpenses<P extends CorePlanner>(planner: P, billId: string, period: string): { planner: P; removed: { cardId: string; expense: CoreExpense; index: number }[] } {
  const removed: { cardId: string; expense: CoreExpense; index: number }[] = [];
  const cards = planner.cards.map((card) => {
    if (!card.expenses.some((expense) => isBillExpenseOf(expense, billId, period))) return card;
    card.expenses.forEach((expense, index) => {
      if (isBillExpenseOf(expense, billId, period)) removed.push({ cardId: card.id, expense, index });
    });
    return { ...card, expenses: card.expenses.filter((expense) => !isBillExpenseOf(expense, billId, period)) };
  });
  return { planner: removed.length ? ({ ...planner, cards } as P) : planner, removed };
}

export type BillPaymentResult<P extends CorePlanner> =
  | { ok: true; money: MoneyState; planner: P; plannerChanged: boolean; previous: BillRecord | null }
  | { ok: false; error: 'bill-missing' | 'card-missing' };

/**
 * Marks a bill month as paid (or changes that payment). With a card the payment becomes a real
 * expense on that card (linked by `source`), with cash/bank it is a budget expense only.
 */
export function applyBillPayment<P extends CorePlanner>(money: MoneyState, planner: P, billId: string, record: BillRecord): BillPaymentResult<P> {
  const bill = money.bills.find((item) => item.id === billId);
  if (!bill) return { ok: false, error: 'bill-missing' };
  const cardId = methodCardId(record.method);
  if (cardId && !planner.cards.some((card) => card.id === cardId)) return { ok: false, error: 'card-missing' };
  const previous = billRecordFor(bill, record.period);
  let nextPlanner = removeBillExpenses(planner, billId, record.period).planner;
  if (cardId) {
    const expense: CoreExpense = {
      id: billExpenseId(billId, record.period),
      title: bill.name,
      amount: roundMoney(record.amount),
      date: record.paidDate,
      categoryId: bill.categoryId,
      source: { kind: 'bill', billId, period: record.period },
    };
    nextPlanner = {
      ...nextPlanner,
      cards: nextPlanner.cards.map((card) => (card.id === cardId ? { ...card, expenses: [...card.expenses.filter((item) => item.id !== expense.id), expense] } : card)),
    } as P;
  }
  const saved: BillRecord = { ...(previous || {}), ...record, amount: roundMoney(record.amount) };
  const records = [...bill.records.filter((item) => item.period !== record.period), saved].sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
  return {
    ok: true,
    money: { ...money, bills: money.bills.map((item) => (item.id === billId ? { ...item, records } : item)) },
    planner: nextPlanner,
    plannerChanged: nextPlanner !== planner,
    previous,
  };
}

/** Un-pays a bill month: removes its record and the linked card expense. */
export function removeBillPayment<P extends CorePlanner>(money: MoneyState, planner: P, billId: string, period: string) {
  const bill = money.bills.find((item) => item.id === billId);
  const record = bill ? billRecordFor(bill, period) : null;
  const unlinked = removeBillExpenses(planner, billId, period);
  return {
    money: bill && record ? { ...money, bills: money.bills.map((item) => (item.id === billId ? { ...item, records: item.records.filter((entry) => entry.period !== period) } : item)) } : money,
    planner: unlinked.planner,
    plannerChanged: unlinked.planner !== planner,
    record,
  };
}

// ---------------------------------------------------------------------------------------------
// Budget month
// ---------------------------------------------------------------------------------------------

export type BudgetSource = 'manual' | 'card' | 'subscription' | 'bill';

export type BudgetEntry = {
  id: string;
  kind: MoneyKind;
  source: BudgetSource;
  title: string;
  amount: number;
  date: string;
  categoryId: string;
  method: PayMethod;
  /** Card of a card expense / card-paid subscription or bill. */
  cardId?: string;
  /** Id of the underlying item (transaction, card expense, subscription, bill). */
  refId: string;
  /** Subscription charge later in the month (not charged yet). */
  upcoming?: boolean;
  installmentNo?: number;
  installmentCount?: number;
};

export type BudgetCategoryRow = { categoryId: string; name: string; amount: number; count: number; percent: number };

export type BudgetMonth = {
  monthKey: string;
  entries: BudgetEntry[];
  income: number;
  expense: number;
  net: number;
  bySource: Record<BudgetSource, number>;
  upcomingTotal: number;
  byCategory: BudgetCategoryRow[];
  incomeByCategory: BudgetCategoryRow[];
};

/** Bill months whose card expense is already counted through the bill (key billId|period). */
function paidBillKeys(money: MoneyState): Set<string> {
  const keys = new Set<string>();
  money.bills.forEach((bill) => bill.records.forEach((record) => keys.add(`${bill.id}|${record.period}`)));
  return keys;
}

/**
 * Everything that counts for one calendar month ('YYYY-MM'):
 * - manual income / expenses by date,
 * - the owner's card expenses by purchase date (installments: one share per month from the purchase month),
 * - subscription charges (card-paid ones too: they are only virtual on the card, so never double),
 * - paid bills by bill month (their card expense is skipped so it is not counted twice).
 * Card payments are not expenses and are never counted.
 */
export function buildBudgetMonth(money: MoneyState, planner: CorePlanner | null, monthKey: string, today: string): BudgetMonth {
  const target = monthIndexFromKey(monthKey);
  const entries: BudgetEntry[] = [];
  if (target !== null) {
    money.transactions.forEach((item) => {
      if (monthKeyOfDate(item.date) !== monthKey) return;
      entries.push({
        id: `tx:${item.id}`,
        kind: item.kind,
        source: 'manual',
        title: item.note || categoryName(money.categories, item.categoryId, item.kind),
        amount: item.amount,
        date: item.date,
        categoryId: resolveCategory(money.categories, item.categoryId, item.kind).id,
        method: item.method,
        refId: item.id,
        cardId: methodCardId(item.method) || undefined,
      });
    });

    const billKeys = paidBillKeys(money);
    (planner?.cards || []).filter(isOwnerCard).forEach((card) => {
      card.expenses.forEach((expense) => {
        if (expense.virtual === true || !(expense.amount > 0) || !isIsoDate(expense.date)) return;
        const source = expense.source;
        if (source && source.kind === 'bill' && billKeys.has(`${String(source.billId)}|${String(source.period)}`)) return;
        const start = monthIndexOf(Number(expense.date.slice(0, 4)), Number(expense.date.slice(5, 7)));
        const shares = installmentSharesOf(expense.amount, expense.installments || 1);
        const offset = target - start;
        if (offset < 0 || offset >= shares.length) return;
        const known = expense.categoryId && money.categories.some((category) => category.id === expense.categoryId && category.kind === 'expense');
        entries.push({
          id: `card:${card.id}:${expense.id}:${offset}`,
          kind: 'expense',
          source: 'card',
          title: expense.title,
          amount: shares[offset],
          date: offset === 0 ? expense.date : `${monthKey}-01`,
          categoryId: known ? (expense.categoryId as string) : expense.categoryId ? OTHER_EXPENSE_ID : CARD_CATEGORY_ID,
          method: cardMethod(card.id),
          cardId: card.id,
          refId: expense.id,
          installmentNo: shares.length > 1 ? offset + 1 : undefined,
          installmentCount: shares.length > 1 ? shares.length : undefined,
        });
      });
    });

    const { year, month } = monthFromIndex(target);
    const first = isoOf(year, month, 1);
    const last = isoOf(year, month, daysInMonth(year, month));
    money.subscriptions.forEach((sub) => {
      subscriptionChargeDates(sub, first, last).forEach((date) => {
        entries.push({
          id: subscriptionChargeId(sub.id, date),
          kind: 'expense',
          source: 'subscription',
          title: sub.name,
          amount: sub.amount,
          date,
          categoryId: resolveCategory(money.categories, sub.categoryId, 'expense').id,
          method: sub.method,
          cardId: methodCardId(sub.method) || undefined,
          refId: sub.id,
          upcoming: date > today ? true : undefined,
        });
      });
    });

    money.bills.forEach((bill) => {
      const record = billRecordFor(bill, monthKey);
      if (!record) return;
      entries.push({
        id: `bill:${bill.id}:${monthKey}`,
        kind: 'expense',
        source: 'bill',
        title: bill.name,
        amount: record.amount,
        date: record.paidDate,
        categoryId: resolveCategory(money.categories, bill.categoryId, 'expense').id,
        method: record.method,
        cardId: methodCardId(record.method) || undefined,
        refId: bill.id,
      });
    });
  }

  entries.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1));
  const expenses = entries.filter((entry) => entry.kind === 'expense');
  const incomes = entries.filter((entry) => entry.kind === 'income');
  const income = sumMoney(incomes.map((entry) => entry.amount));
  const expense = sumMoney(expenses.map((entry) => entry.amount));
  const bySource: Record<BudgetSource, number> = { manual: 0, card: 0, subscription: 0, bill: 0 };
  expenses.forEach((entry) => {
    bySource[entry.source] = roundMoney(bySource[entry.source] + entry.amount);
  });
  const group = (list: BudgetEntry[], total: number, kind: MoneyKind): BudgetCategoryRow[] => {
    const map = new Map<string, BudgetCategoryRow>();
    list.forEach((entry) => {
      const row = map.get(entry.categoryId) || { categoryId: entry.categoryId, name: categoryName(money.categories, entry.categoryId, kind), amount: 0, count: 0, percent: 0 };
      row.amount = roundMoney(row.amount + entry.amount);
      row.count += 1;
      map.set(entry.categoryId, row);
    });
    return [...map.values()]
      .map((row) => ({ ...row, percent: total > 0 ? (row.amount / total) * 100 : 0 }))
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  };
  return {
    monthKey,
    entries,
    income,
    expense,
    net: roundMoney(income - expense),
    bySource,
    upcomingTotal: sumMoney(expenses.filter((entry) => entry.upcoming).map((entry) => entry.amount)),
    byCategory: group(expenses, expense, 'expense'),
    incomeByCategory: group(incomes, income, 'income'),
  };
}

// ---------------------------------------------------------------------------------------------
// CSV / statement import
// ---------------------------------------------------------------------------------------------

export type CsvDelimiter = ';' | ',' | '\t';

/** Quote-aware CSV parser (CRLF, "" escapes, newlines inside quotes). Empty rows are skipped. */
export function parseCsv(text: string, delimiter: CsvDelimiter, maxRows = 5000): string[][] {
  const source = String(text || '').replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const pushRow = () => {
    row.push(cell);
    if (row.some((value) => value.trim() !== '')) rows.push(row.map((value) => value.trim()));
    row = [];
    cell = '';
  };
  for (let index = 0; index < source.length && rows.length < maxRows; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      pushRow();
    } else cell += char;
  }
  if (cell !== '' || row.length) pushRow();
  return rows;
}

/** Picks the delimiter that splits the first lines into the most consistent number (>1) of columns. */
export function detectDelimiter(text: string): CsvDelimiter {
  const sample = String(text || '').split(/\r?\n/).filter((line) => line.trim()).slice(0, 25).join('\n');
  let best: { delimiter: CsvDelimiter; score: number } = { delimiter: ';', score: 0 };
  (['\t', ';', ','] as CsvDelimiter[]).forEach((delimiter) => {
    const counts = parseCsv(sample, delimiter, 25).map((row) => row.length);
    const frequency = new Map<number, number>();
    counts.forEach((count) => {
      if (count > 1) frequency.set(count, (frequency.get(count) || 0) + 1);
    });
    let score = 0;
    frequency.forEach((times, count) => {
      // Consistent rows matter most; more columns break ties.
      const value = times * 100 + count;
      if (value > score) score = value;
    });
    if (score > best.score) best = { delimiter, score };
  });
  return best.delimiter;
}

/** Turkish / ISO dates: 15.10.2026, 15/10/2026, 15-10-2026, 15.10.26, 2026-10-15 (time suffix ignored). */
export function parseTrDate(value: string): string | null {
  const text = String(value || '').trim().split(/[\sT]/)[0];
  if (isIsoDate(text)) return text;
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(text);
  if (!match) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const iso = isoOf(year, Number(match[2]), Number(match[1]));
  return isIsoDate(iso) ? iso : null;
}

/** "1.234,56", "-1.234,56", "1.234,56-", "(45,90)", "1,234.56", "₺250", "250 TL" → signed number; null when unreadable. */
export function parseTrAmount(value: string): number | null {
  let text = String(value || '').replace(/ /g, ' ').replace(/₺|TL|TRY/gi, '').replace(/\s+/g, '');
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith('-') || text.startsWith('−')) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.startsWith('+')) text = text.slice(1);
  if (text.endsWith('-')) {
    negative = !negative;
    text = text.slice(0, -1);
  }
  if (!/^\d[\d.,]*$/.test(text) || /[.,]$/.test(text)) return null;
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    text = lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const parts = text.split(',');
    text = parts.length === 2 && parts[1].length <= 2 ? text.replace(',', '.') : text.replace(/,/g, '');
  } else if (lastDot >= 0) {
    const parts = text.split('.');
    // "1.234" / "12.345.678" are Turkish thousands; "12.5" / "12.50" are decimals.
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) text = text.replace(/\./g, '');
  }
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  return roundMoney(negative ? -parsed : parsed);
}

export type ImportMapping = { hasHeader: boolean; date: number; description: number; amount: number };

const HEADER_DATE = /tarih|date/;
const HEADER_AMOUNT = /tutar|amount|miktar|bedel|^tl$/;
const HEADER_DESC = /aciklama|islem|description|detay|merchant|isyeri|firma/;

/** Guesses the header row and the date / description / amount columns. */
export function guessMapping(rows: string[][]): ImportMapping {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const header = rows[0] ? rows[0].map(foldText) : [];
  const headerDate = header.findIndex((cell) => HEADER_DATE.test(cell));
  const headerAmount = header.findIndex((cell, index) => index !== headerDate && HEADER_AMOUNT.test(cell));
  if (headerDate >= 0 && headerAmount >= 0 && !parseTrDate(rows[0][headerDate])) {
    let description = header.findIndex((cell, index) => index !== headerDate && index !== headerAmount && HEADER_DESC.test(cell));
    if (description < 0) description = header.findIndex((_, index) => index !== headerDate && index !== headerAmount);
    return { hasHeader: true, date: headerDate, description: Math.max(0, description), amount: headerAmount };
  }
  const sample = rows.slice(0, 30);
  const hasHeader = sample.length > 1 && !sample[0].some((cell) => parseTrDate(cell)) && sample.slice(1).some((row) => row.some((cell) => parseTrDate(cell)));
  const data = hasHeader ? sample.slice(1) : sample;
  const score = (test: (cell: string) => boolean) =>
    Array.from({ length: width }, (_, column) => data.filter((row) => row[column] !== undefined && test(row[column])).length);
  const dateScores = score((cell) => parseTrDate(cell) !== null);
  const date = dateScores.indexOf(Math.max(...dateScores, 0));
  const amountScores = score((cell) => /\d/.test(cell) && parseTrAmount(cell) !== null).map((value, column) => (column === date ? -1 : value));
  const amount = amountScores.indexOf(Math.max(...amountScores, 0));
  const textScores = Array.from({ length: width }, (_, column) =>
    column === date || column === amount ? -1 : data.reduce((total, row) => total + (row[column] || '').replace(/[\d\s.,:/-]/g, '').length, 0),
  );
  const description = textScores.indexOf(Math.max(...textScores, 0));
  return { hasHeader, date: Math.max(0, date), description: Math.max(0, description), amount: Math.max(0, amount) };
}

/** True when most amounts are negative (some banks write purchases as negative numbers). */
export function guessNegativeIsExpense(rows: string[][], mapping: ImportMapping): boolean {
  let negative = 0;
  let positive = 0;
  rows.slice(mapping.hasHeader ? 1 : 0).forEach((row) => {
    const amount = parseTrAmount(row[mapping.amount] || '');
    if (amount === null || amount === 0) return;
    if (amount < 0) negative += 1;
    else positive += 1;
  });
  return negative > positive;
}

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  market: ['migros', 'a101', 'bim ', 'bim.', 'sok market', 'carrefour', 'file market', 'macrocenter', 'metro ', 'getir', 'market', 'bakkal', 'manav', 'kasap', 'firin'],
  yeme: ['yemeksepeti', 'trendyol yemek', 'restoran', 'restaurant', 'cafe', 'kafe', 'kahve', 'starbucks', 'burger', 'pizza', 'doner', 'lokanta', 'pastane', 'simit'],
  ulasim: ['shell', 'opet', 'petrol', 'akaryakit', 'total', ' bp ', 'aytemiz', 'uber', 'bitaksi', 'taksi', 'istanbulkart', 'otopark', 'hgs', 'ogs', 'pegasus', 'thy', 'turk hava', 'ajet', 'obilet', 'metro turizm', 'marti'],
  abonelik: ['netflix', 'spotify', 'youtube', 'apple.com', 'itunes', 'icloud', 'google', 'disney', 'exxen', 'blutv', 'gain', 'amazon prime', 'prime video', 'tod ', 'chatgpt', 'openai', 'microsoft'],
  fatura: ['turkcell', 'vodafone', 'turk telekom', 'superonline', 'enerjisa', 'ck enerji', 'elektrik', 'igdas', 'dogalgaz', 'iski', 'aski', 'izsu', 'su idaresi', 'fatura'],
  giyim: ['lc waikiki', 'zara', 'h&m', 'defacto', 'koton', 'mavi', 'boyner', 'pull&bear', 'bershka', 'flo ', 'decathlon', 'giyim'],
  saglik: ['eczane', 'hastane', 'saglik', 'medical', 'klinik', 'dis hek', 'optik'],
  eglence: ['sinema', 'cinemaximum', 'biletix', 'passo', 'steam', 'playstation', 'xbox', 'konser', 'tiyatro'],
  kira: ['kira'],
};

/** Category guessed from a description (custom category names first, then keywords); null when unsure. */
export function guessCategory(description: string, categories: MoneyCategory[]): string | null {
  const text = ` ${foldText(description)} `;
  const expenseCategories = categories.filter((category) => category.kind === 'expense' && category.id !== OTHER_EXPENSE_ID);
  for (const category of expenseCategories) {
    const name = foldText(category.name);
    if (name.length >= 3 && !CATEGORY_KEYWORDS[category.id] && text.includes(name)) return category.id;
  }
  for (const [id, words] of Object.entries(CATEGORY_KEYWORDS)) {
    if (!expenseCategories.some((category) => category.id === id)) continue;
    if (words.some((word) => text.includes(word))) return id;
  }
  return null;
}

export type ImportRowStatus = 'ok' | 'duplicate' | 'credit' | 'invalid';

export type ImportRow = {
  rowIndex: number;
  status: ImportRowStatus;
  date: string | null;
  title: string;
  /** Expense amount (positive) or the credit amount for credit rows. */
  amount: number;
  categoryId: string | null;
  /** Statement month the row goes to. */
  monthIndex: number | null;
};

const duplicateKey = (date: string, amount: number, title: string) => `${date}|${roundMoney(amount).toFixed(2)}|${foldText(title)}`;

/**
 * Turns parsed rows into import candidates. Rows equal (date + amount + description) to an existing
 * card expense are duplicates (each existing expense matches one row). Credits / refunds and zero rows
 * are listed as 'credit' and not imported.
 */
export function buildImportRows(
  rows: string[][],
  mapping: ImportMapping,
  options: { negativeIsExpense: boolean; statementDay?: number; existing: Pick<CoreExpense, 'date' | 'amount' | 'title'>[]; categories: MoneyCategory[]; targetMonthIndex?: number | null },
): ImportRow[] {
  const remaining = new Map<string, number>();
  options.existing.forEach((expense) => {
    const key = duplicateKey(expense.date, expense.amount, expense.title);
    remaining.set(key, (remaining.get(key) || 0) + 1);
  });
  const result: ImportRow[] = [];
  rows.forEach((row, rowIndex) => {
    if (mapping.hasHeader && rowIndex === 0) return;
    const date = parseTrDate(row[mapping.date] || '');
    const signed = parseTrAmount(row[mapping.amount] || '');
    const title = cleanLine(row[mapping.description] || '', 80) || 'Harcama';
    if (!date || signed === null) {
      result.push({ rowIndex, status: 'invalid', date, title, amount: signed === null ? 0 : Math.abs(signed), categoryId: null, monthIndex: null });
      return;
    }
    const expenseAmount = options.negativeIsExpense ? -signed : signed;
    const amount = roundMoney(Math.abs(signed));
    const monthIndex = typeof options.targetMonthIndex === 'number' ? options.targetMonthIndex : statementMonthIndexOf(date, options.statementDay);
    if (!(expenseAmount > 0)) {
      result.push({ rowIndex, status: 'credit', date, title, amount, categoryId: null, monthIndex });
      return;
    }
    const key = duplicateKey(date, amount, title);
    const left = remaining.get(key) || 0;
    if (left > 0) remaining.set(key, left - 1);
    result.push({ rowIndex, status: left > 0 ? 'duplicate' : 'ok', date, title, amount, categoryId: guessCategory(title, options.categories), monthIndex });
  });
  return result;
}

/** Card expenses for the importable rows ('ok'). `targetMonthIndex` pins them to one statement. */
export function importRowsToExpenses(rows: ImportRow[], targetMonthIndex: number | null, importedAt: string): CoreExpense[] {
  return rows
    .filter((row) => row.status === 'ok' && row.date)
    .map((row) => {
      const expense: CoreExpense = {
        id: createMoneyId('imp'),
        title: row.title,
        amount: row.amount,
        date: row.date as string,
        source: { kind: 'import', importedAt },
      };
      if (row.categoryId) expense.categoryId = row.categoryId;
      if (typeof targetMonthIndex === 'number') expense.forMonth = targetMonthIndex;
      return expense;
    });
}
