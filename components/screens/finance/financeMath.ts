/**
 * Pure credit-card / debt calculations shared verbatim by the web app (src/pages/finance/financeMath.ts)
 * and the mobile app (components/screens/finance/financeMath.ts). No imports, no platform APIs:
 * keep both copies identical so both apps show the same numbers.
 *
 * Conventions
 * - Rates are monthly percentages (3.25 means %3,25 per month).
 * - Every money value that is shown to the user is rounded to kuruş (roundMoney) and totals are sums of
 *   the rounded parts, so tables always add up.
 * - KKDF %15 + BSMV %15 are charged on interest (interest x 1.30).
 */

export const KKDF_RATE = 0.15;
export const BSMV_RATE = 0.15;
export const TAX_MULTIPLIER = 1 + KKDF_RATE + BSMV_RATE;
export const MAX_MONTHLY_RATE_PERCENT = 20;
export const MAX_INSTALLMENTS = 120;
export const PAYOFF_MAX_MONTHS = 120;

export type RateTier = {
  /** Upper bound of the statement debt for this tier (inclusive); null = no upper bound. */
  maxDebt: number | null;
  monthlyContractRate: number;
  monthlyDelayRate: number;
};

export type MinPaymentTier = {
  /** Upper bound of the card limit for this tier (inclusive); null = no upper bound. */
  maxLimit: number | null;
  ratePercent: number;
};

export type MinPaymentRule = {
  /** Two-tier summary kept for old clients; `tiers` is what the calculations use. */
  limitThreshold: number;
  lowRatePercent: number;
  highRatePercent: number;
  /** Card-limit brackets, ascending; the last one has no upper bound. */
  tiers: MinPaymentTier[];
  effectiveDate: string;
  source: string;
};

export type CardRateInfo = {
  /** Lowest-tier rates (legacy fields). */
  monthlyContractRate: number;
  monthlyDelayRate: number;
  monthlyCashAdvanceRate: number;
  monthlyCashAdvanceDelayRate: number | null;
  tiers: RateTier[];
  /** Date of the TCMB table row (YYYY-MM-DD) or null. */
  effectiveDate: string | null;
  /** 'tcmb' only when the numbers really came from the TCMB table. */
  rateSource: 'tcmb' | 'default';
  minPaymentRule: MinPaymentRule;
  /** 'worker' when the rule came from the server, 'builtin' when the app default is used. */
  ruleSource: 'worker' | 'builtin';
  /** When the info was fetched (ISO timestamp); null = never fetched. */
  fetchedAt: string | null;
};

/** Lowest-tier TCMB maximums in effect from 2026-12-01; only used until real data is fetched. */
export const DEFAULT_RATES = {
  monthlyContractRate: 3.08,
  monthlyDelayRate: 3.38,
  monthlyCashAdvanceRate: 4.08,
} as const;

export const DEFAULT_TIER_LIMITS: readonly number[] = [30000, 180000];

/** BDDK decision of 2026-11-19: limit up to 100k %20, up to 200k (inclusive) %30, above %40. */
export const DEFAULT_MIN_PAYMENT_RULE: MinPaymentRule = {
  limitThreshold: 100000,
  lowRatePercent: 20,
  highRatePercent: 40,
  tiers: [
    { maxLimit: 100000, ratePercent: 20 },
    { maxLimit: 200000, ratePercent: 30 },
    { maxLimit: null, ratePercent: 40 },
  ],
  effectiveDate: '2026-11-19',
  source: 'BDDK',
};

/** Rates older than this are refreshed automatically when a page opens. */
export const RATE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------------------------
// Rounding
// ---------------------------------------------------------------------------------------------

/** Round half-up to kuruş; tiny epsilon absorbs binary noise (1.005 -> 1.01). Never returns -0. */
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const rounded = Math.round(Math.abs(value) * 100 + 1e-7) / 100;
  return rounded === 0 ? 0 : sign * rounded;
}

const sumMoney = (values: number[]) => roundMoney(values.reduce((total, value) => total + value, 0));

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// ---------------------------------------------------------------------------------------------
// Rate info (worker payload, TCMB HTML, defaults)
// ---------------------------------------------------------------------------------------------

export const isValidMonthlyRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_MONTHLY_RATE_PERCENT;

export function buildTiers(contractRates: number[], delayRates: number[], limits: readonly number[] = DEFAULT_TIER_LIMITS): RateTier[] {
  const count = Math.min(contractRates.length, delayRates.length);
  const tiers: RateTier[] = [];
  for (let index = 0; index < count; index += 1) {
    tiers.push({
      maxDebt: index < count - 1 && index < limits.length ? limits[index] : null,
      monthlyContractRate: contractRates[index],
      monthlyDelayRate: delayRates[index],
    });
  }
  if (tiers.length) tiers[tiers.length - 1] = { ...tiers[tiers.length - 1], maxDebt: null };
  return tiers;
}

export function createDefaultRateInfo(): CardRateInfo {
  return {
    monthlyContractRate: DEFAULT_RATES.monthlyContractRate,
    monthlyDelayRate: DEFAULT_RATES.monthlyDelayRate,
    monthlyCashAdvanceRate: DEFAULT_RATES.monthlyCashAdvanceRate,
    monthlyCashAdvanceDelayRate: null,
    // No verified tier table is bundled: every tier uses the same default rate until real data is fetched.
    tiers: buildTiers(
      [DEFAULT_RATES.monthlyContractRate, DEFAULT_RATES.monthlyContractRate, DEFAULT_RATES.monthlyContractRate],
      [DEFAULT_RATES.monthlyDelayRate, DEFAULT_RATES.monthlyDelayRate, DEFAULT_RATES.monthlyDelayRate],
    ),
    effectiveDate: null,
    rateSource: 'default',
    minPaymentRule: { ...DEFAULT_MIN_PAYMENT_RULE, tiers: DEFAULT_MIN_PAYMENT_RULE.tiers.map((tier) => ({ ...tier })) },
    ruleSource: 'builtin',
    fetchedAt: null,
  };
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Replaces ASCII control characters with spaces (no control-character regex, lint friendly). */
export function stripControlChars(value: string): string {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    result += code < 32 || code === 127 ? ' ' : value[index];
  }
  return result;
}

/** Strip tags/control characters and cap the length of server-provided display text. */
export function sanitizeDisplayText(value: unknown, fallback: string, maxLength = 40): string {
  if (typeof value !== 'string') return fallback;
  const text = stripControlChars(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>"'`{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
  return text || fallback;
}

const isValidRulePercent = (value: number) => Number.isFinite(value) && value >= 1 && value <= 100;

function normalizeMinPaymentTiers(value: unknown): MinPaymentTier[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return null;
  const tiers: MinPaymentTier[] = [];
  let previousMax = 0;
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return null;
    const ratePercent = Number(raw.ratePercent);
    if (!isValidRulePercent(ratePercent)) return null;
    let maxLimit: number | null = null;
    if (index < value.length - 1) {
      const parsedMax = Number(raw.maxLimit);
      if (!Number.isFinite(parsedMax) || parsedMax <= previousMax || parsedMax > 10_000_000) return null;
      maxLimit = parsedMax;
      previousMax = parsedMax;
    }
    tiers.push({ maxLimit, ratePercent });
  }
  return tiers;
}

export function normalizeMinPaymentRule(value: unknown): MinPaymentRule | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const threshold = Number(raw.limitThreshold);
  const low = Number(raw.lowRatePercent);
  const high = Number(raw.highRatePercent);
  if (!Number.isFinite(threshold) || threshold < 1 || threshold > 10_000_000) return null;
  if (!isValidRulePercent(low) || !isValidRulePercent(high)) return null;
  return {
    limitThreshold: threshold,
    lowRatePercent: low,
    highRatePercent: high,
    // Servers without `tiers` only know the two-bracket rule.
    tiers: normalizeMinPaymentTiers(raw.tiers) || [
      { maxLimit: threshold, ratePercent: low },
      { maxLimit: null, ratePercent: high },
    ],
    effectiveDate: isValidIsoDate(raw.effectiveDate) ? raw.effectiveDate : DEFAULT_MIN_PAYMENT_RULE.effectiveDate,
    source: sanitizeDisplayText(raw.source, DEFAULT_MIN_PAYMENT_RULE.source),
  };
}

function normalizeTiers(value: unknown): RateTier[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return null;
  const tiers: RateTier[] = [];
  let previousMax = 0;
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return null;
    const contract = Number(raw.monthlyContractRate);
    const delay = Number(raw.monthlyDelayRate);
    if (!isValidMonthlyRate(contract) || !isValidMonthlyRate(delay)) return null;
    const isLast = index === value.length - 1;
    let maxDebt: number | null = null;
    if (!isLast) {
      const parsedMax = Number(raw.maxDebt);
      if (!Number.isFinite(parsedMax) || parsedMax <= previousMax || parsedMax > 1e9) return null;
      maxDebt = parsedMax;
      previousMax = parsedMax;
    }
    tiers.push({ maxDebt, monthlyContractRate: contract, monthlyDelayRate: delay });
  }
  return tiers;
}

/**
 * Turns a GET /card-rates response (new or legacy worker) into CardRateInfo. Legacy workers return only
 * the three flat rates and no `source`; when those equal the built-in defaults we must not claim "TCMB".
 */
export function normalizeRatePayload(payload: unknown, fetchedAt: string): CardRateInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as Record<string, unknown>;
  const defaults = createDefaultRateInfo();
  const contract = Number(data.monthlyContractRate);
  const delay = Number(data.monthlyDelayRate);
  const cash = Number(data.monthlyCashAdvanceRate);
  const hasFlat = isValidMonthlyRate(contract) && isValidMonthlyRate(delay);
  const tiers = normalizeTiers(data.tiers);
  if (!hasFlat && !tiers) return null;

  const lowest = tiers ? tiers[0] : null;
  const monthlyContractRate = lowest ? lowest.monthlyContractRate : contract;
  const monthlyDelayRate = lowest ? lowest.monthlyDelayRate : delay;
  const monthlyCashAdvanceRate = isValidMonthlyRate(cash) ? cash : defaults.monthlyCashAdvanceRate;
  const cashDelay = Number(data.monthlyCashAdvanceDelayRate);

  let rateSource: CardRateInfo['rateSource'];
  if (data.source === 'tcmb') rateSource = 'tcmb';
  else if (data.source === 'default') rateSource = 'default';
  else {
    const equalsDefaults =
      monthlyContractRate === DEFAULT_RATES.monthlyContractRate &&
      monthlyDelayRate === DEFAULT_RATES.monthlyDelayRate &&
      monthlyCashAdvanceRate === DEFAULT_RATES.monthlyCashAdvanceRate;
    rateSource = equalsDefaults ? 'default' : 'tcmb';
  }

  // A rule older than the built-in one (old worker or old cache) is outdated: use the built-in rule.
  const parsedRule = normalizeMinPaymentRule(data.minPaymentRule);
  const rule = parsedRule && parsedRule.effectiveDate >= DEFAULT_MIN_PAYMENT_RULE.effectiveDate ? parsedRule : null;
  return {
    monthlyContractRate,
    monthlyDelayRate,
    monthlyCashAdvanceRate,
    monthlyCashAdvanceDelayRate: isValidMonthlyRate(cashDelay) ? cashDelay : null,
    tiers: tiers || buildTiers([monthlyContractRate, monthlyContractRate, monthlyContractRate], [monthlyDelayRate, monthlyDelayRate, monthlyDelayRate]),
    effectiveDate: isValidIsoDate(data.effectiveDate) ? data.effectiveDate : null,
    rateSource,
    minPaymentRule: rule || defaults.minPaymentRule,
    ruleSource: rule ? 'worker' : 'builtin',
    fetchedAt,
  };
}

/** Restores a cached CardRateInfo (written by this app); anything malformed falls back to null. */
export function normalizeCachedRateInfo(value: unknown): CardRateInfo | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const fetchedAt = typeof raw.fetchedAt === 'string' && !Number.isNaN(Date.parse(raw.fetchedAt)) ? raw.fetchedAt : null;
  const info = normalizeRatePayload(
    { ...raw, source: raw.rateSource === 'tcmb' ? 'tcmb' : 'default', minPaymentRule: raw.ruleSource === 'worker' ? raw.minPaymentRule : undefined },
    fetchedAt || '',
  );
  if (!info) return null;
  return { ...info, fetchedAt };
}

/**
 * Parses the TCMB "Kredi Kartı İşlemlerinde Uygulanacak Azami Faiz Oranları" table.
 * Row values: [0] reference; [1]/[2] contract/delay < 30k; [3]/[4] 30k–180k; [5]/[6] > 180k;
 * [7]/[8] cash advance contract/delay; [9]/[10] FX. Picks the newest row that is already in effect.
 */
export function parseTcmbRatesHtml(html: string, todayIsoDate: string): Omit<CardRateInfo, 'minPaymentRule' | 'ruleSource' | 'fetchedAt'> | null {
  if (typeof html !== 'string' || !html) return null;
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  let current: { date: string; values: number[] } | null = null;
  let upcoming: { date: string; values: number[] } | null = null;
  for (const row of rows) {
    const cleaned = row.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
    const dateMatch = cleaned.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
    if (!dateMatch) continue;
    const isoDate = `${dateMatch[3]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}`;
    if (!isValidIsoDate(isoDate)) continue;
    const numbers = cleaned.replace(dateMatch[0], ' ').match(/\d+,\d+/g) || [];
    if (numbers.length < 8) continue;
    const values = numbers.map((item) => Number(item.replace(',', '.')));
    let valid = true;
    for (let index = 1; index <= 7; index += 1) {
      if (!isValidMonthlyRate(values[index])) valid = false;
    }
    if (!valid) continue;
    const candidate = { date: isoDate, values };
    if (isoDate <= todayIsoDate) {
      if (!current || isoDate > current.date) current = candidate;
    } else if (!upcoming || isoDate < upcoming.date) {
      upcoming = candidate;
    }
  }
  const chosen = current || upcoming;
  if (!chosen) return null;
  const v = chosen.values;
  return {
    monthlyContractRate: v[1],
    monthlyDelayRate: v[2],
    monthlyCashAdvanceRate: v[7],
    monthlyCashAdvanceDelayRate: isValidMonthlyRate(v[8]) ? v[8] : null,
    tiers: buildTiers([v[1], v[3], v[5]], [v[2], v[4], v[6]]),
    effectiveDate: chosen.date,
    rateSource: 'tcmb',
  };
}

export function isRateInfoStale(info: CardRateInfo, nowMs: number): boolean {
  if (!info.fetchedAt) return true;
  const fetched = Date.parse(info.fetchedAt);
  return !Number.isFinite(fetched) || nowMs - fetched > RATE_MAX_AGE_MS || fetched - nowMs > 24 * 60 * 60 * 1000;
}

// ---------------------------------------------------------------------------------------------
// Tiers & minimum payment
// ---------------------------------------------------------------------------------------------

export function pickRateTier(tiers: RateTier[], debt: number): { tier: RateTier; index: number; fromDebt: number } {
  const list = tiers.length ? tiers : createDefaultRateInfo().tiers;
  let fromDebt = 0;
  for (let index = 0; index < list.length; index += 1) {
    const tier = list[index];
    if (tier.maxDebt === null || debt <= tier.maxDebt) return { tier, index, fromDebt };
    fromDebt = tier.maxDebt;
  }
  return { tier: list[list.length - 1], index: list.length - 1, fromDebt };
}

export type MinimumPaymentResult = {
  ratePercent: number;
  amount: number;
  /** Debt above the card limit (0 when within the limit). */
  overLimit: number;
  /** Card-limit bracket that applied: above `limitFrom` (null = from zero) up to `limitTo` inclusive (null = no cap). */
  limitFrom: number | null;
  limitTo: number | null;
};

/** The rule's tiers, or the two-bracket legacy fields when a rule has none. */
export function minPaymentTiers(rule: MinPaymentRule): MinPaymentTier[] {
  if (Array.isArray(rule.tiers) && rule.tiers.length) return rule.tiers;
  return [
    { maxLimit: rule.limitThreshold, ratePercent: rule.lowRatePercent },
    { maxLimit: null, ratePercent: rule.highRatePercent },
  ];
}

export function calcMinimumPayment(debt: number, limit: number, rule: MinPaymentRule): MinimumPaymentResult {
  const safeDebt = Math.max(0, debt);
  const tiers = minPaymentTiers(rule);
  let index = tiers.findIndex((tier) => tier.maxLimit === null || limit <= tier.maxLimit);
  if (index < 0) index = tiers.length - 1;
  const ratePercent = tiers[index].ratePercent;
  const amount = roundMoney(Math.min(safeDebt, (safeDebt * ratePercent) / 100));
  return {
    ratePercent,
    amount,
    overLimit: roundMoney(Math.max(0, safeDebt - Math.max(0, limit))),
    limitFrom: index > 0 ? tiers[index - 1].maxLimit : null,
    limitTo: tiers[index].maxLimit,
  };
}

/** Newest first by date (YYYY-MM-DD); same day: the one added later first. Returns a new array. */
export function sortNewestFirst<T extends { date: string }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (a.item.date < b.item.date ? 1 : a.item.date > b.item.date ? -1 : b.index - a.index))
    .map((entry) => entry.item);
}

export type NextMonthResult = {
  payment: number;
  remaining: number;
  /** Part of the minimum payment left unpaid (charged at the delay rate). */
  unpaidMinimum: number;
  contractBase: number;
  delayInterest: number;
  contractInterest: number;
  interest: number;
  kkdf: number;
  bsmv: number;
  totalCost: number;
  nextBalance: number;
};

/**
 * One-month estimate after paying `payment` on a statement of `debt`:
 * the unpaid part of the minimum gets the delay (gecikme) rate, the rest of the remaining debt gets
 * the contract (akdi) rate, and KKDF + BSMV are added on the interest.
 */
export function calcNextMonth(params: { debt: number; payment: number; minPayment: number; tier: RateTier }): NextMonthResult {
  const debt = roundMoney(Math.max(0, params.debt));
  const payment = roundMoney(clamp(Number.isFinite(params.payment) ? params.payment : 0, 0, debt));
  const remaining = roundMoney(debt - payment);
  const minimum = roundMoney(clamp(params.minPayment, 0, debt));
  const unpaidMinimum = roundMoney(Math.max(0, minimum - payment));
  const contractBase = roundMoney(remaining - unpaidMinimum);
  const delayInterest = roundMoney((unpaidMinimum * params.tier.monthlyDelayRate) / 100);
  const contractInterest = roundMoney((contractBase * params.tier.monthlyContractRate) / 100);
  const interest = roundMoney(delayInterest + contractInterest);
  const kkdf = roundMoney(interest * KKDF_RATE);
  const bsmv = roundMoney(interest * BSMV_RATE);
  const totalCost = roundMoney(interest + kkdf + bsmv);
  return {
    payment,
    remaining,
    unpaidMinimum,
    contractBase,
    delayInterest,
    contractInterest,
    interest,
    kkdf,
    bsmv,
    totalCost,
    nextBalance: roundMoney(remaining + totalCost),
  };
}

export type PaymentScenario = { key: 'none' | 'minimum' | 'full' | 'custom'; result: NextMonthResult; belowMinimum: boolean };

export function buildPaymentScenarios(params: {
  debt: number;
  limit: number;
  rule: MinPaymentRule;
  tiers: RateTier[];
  customPayment?: number | null;
}) {
  const minimum = calcMinimumPayment(params.debt, params.limit, params.rule);
  const picked = pickRateTier(params.tiers, params.debt);
  const make = (key: PaymentScenario['key'], payment: number): PaymentScenario => {
    const result = calcNextMonth({ debt: params.debt, payment, minPayment: minimum.amount, tier: picked.tier });
    return { key, result, belowMinimum: result.payment < minimum.amount - 0.004 };
  };
  const scenarios: PaymentScenario[] = [make('minimum', minimum.amount), make('full', params.debt), make('none', 0)];
  if (params.customPayment !== null && params.customPayment !== undefined && Number.isFinite(params.customPayment) && params.customPayment >= 0) {
    scenarios.splice(2, 0, make('custom', params.customPayment));
  }
  return { minimum, tier: picked, scenarios };
}

// ---------------------------------------------------------------------------------------------
// Late interest (gecikme faizi) and cash advance
// ---------------------------------------------------------------------------------------------

export function calcLateInterest(principal: number, days: number, monthlyDelayRatePercent: number) {
  const interest = roundMoney(principal * (monthlyDelayRatePercent / 100 / 30) * days);
  const kkdf = roundMoney(interest * KKDF_RATE);
  const bsmv = roundMoney(interest * BSMV_RATE);
  return { interest, kkdf, bsmv, total: roundMoney(interest + kkdf + bsmv), dailyRatePercent: monthlyDelayRatePercent / 30 };
}

export type CashAdvanceRow = {
  month: number;
  installment: number;
  principal: number;
  interest: number;
  kkdf: number;
  bsmv: number;
  remaining: number;
};

export type CashAdvanceResult = {
  /** Installment without taxes (annuity on the nominal monthly rate). */
  nominalInstallment: number;
  /** Average monthly installment including KKDF + BSMV (taxes shrink every month). */
  averageInstallment: number;
  totalInterest: number;
  kkdf: number;
  bsmv: number;
  totalRepayment: number;
  schedule: CashAdvanceRow[];
  /** Monthly cost rate including taxes (internal rate of return), e.g. 0.055. */
  monthlyCostRate: number;
  /** (1 + monthlyCostRate)^12 - 1. */
  annualEffectiveCostRate: number;
  annualNominalRate: number;
};

/** Internal rate of return per period for: amount received now, cash flows paid at periods 1..n. */
export function solveMonthlyRate(principal: number, payments: number[]): number {
  const total = payments.reduce((sum, value) => sum + value, 0);
  if (!(principal > 0) || !(total > principal)) return 0;
  const presentValue = (rate: number) => payments.reduce((sum, value, index) => sum + value / Math.pow(1 + rate, index + 1), 0);
  let low = 0;
  let high = 1;
  while (presentValue(high) > principal && high < 1e6) high *= 2;
  for (let step = 0; step < 200; step += 1) {
    const mid = (low + high) / 2;
    if (presentValue(mid) > principal) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/** Same formula as before (annuity on the nominal rate, KKDF/BSMV on the interest), plus the schedule. */
export function calcCashAdvance(principal: number, count: number, monthlyRatePercent: number): CashAdvanceResult {
  const n = Math.max(1, Math.round(count));
  const r = monthlyRatePercent / 100;
  const nominal = r === 0 ? principal / n : principal * ((r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  const exactInterest = nominal * n - principal;

  const exactRows: CashAdvanceRow[] = [];
  let balance = principal;
  for (let month = 1; month <= n; month += 1) {
    const interest = balance * r;
    const principalPart = month === n ? balance : nominal - interest;
    balance = month === n ? 0 : balance - principalPart;
    const kkdf = interest * KKDF_RATE;
    const bsmv = interest * BSMV_RATE;
    exactRows.push({ month, installment: principalPart + interest + kkdf + bsmv, principal: principalPart, interest, kkdf, bsmv, remaining: Math.max(0, balance) });
  }

  const totalPrincipal = roundMoney(principal);
  const totalInterest = roundMoney(exactInterest);
  const totalKkdf = roundMoney(exactInterest * KKDF_RATE);
  const totalBsmv = roundMoney(exactInterest * BSMV_RATE);
  const schedule: CashAdvanceRow[] = [];
  const running = { principal: 0, interest: 0, kkdf: 0, bsmv: 0 };
  exactRows.forEach((row, index) => {
    const isLast = index === exactRows.length - 1;
    const principalPart = isLast ? roundMoney(totalPrincipal - running.principal) : roundMoney(row.principal);
    const interest = isLast ? roundMoney(totalInterest - running.interest) : roundMoney(row.interest);
    const kkdf = isLast ? roundMoney(totalKkdf - running.kkdf) : roundMoney(row.kkdf);
    const bsmv = isLast ? roundMoney(totalBsmv - running.bsmv) : roundMoney(row.bsmv);
    running.principal = roundMoney(running.principal + principalPart);
    running.interest = roundMoney(running.interest + interest);
    running.kkdf = roundMoney(running.kkdf + kkdf);
    running.bsmv = roundMoney(running.bsmv + bsmv);
    schedule.push({
      month: row.month,
      principal: principalPart,
      interest,
      kkdf,
      bsmv,
      installment: roundMoney(principalPart + interest + kkdf + bsmv),
      remaining: isLast ? 0 : roundMoney(totalPrincipal - running.principal),
    });
  });

  const totalRepayment = roundMoney(totalPrincipal + totalInterest + totalKkdf + totalBsmv);
  const monthlyCostRate = solveMonthlyRate(principal, exactRows.map((row) => row.installment));
  return {
    nominalInstallment: roundMoney(nominal),
    averageInstallment: roundMoney(totalRepayment / n),
    totalInterest,
    kkdf: totalKkdf,
    bsmv: totalBsmv,
    totalRepayment,
    schedule,
    monthlyCostRate,
    annualEffectiveCostRate: Math.pow(1 + monthlyCostRate, 12) - 1,
    annualNominalRate: r * 12,
  };
}

// ---------------------------------------------------------------------------------------------
// Dates (local calendar, ISO YYYY-MM-DD strings, month index = year * 12 + (month - 1))
// ---------------------------------------------------------------------------------------------

export function daysInMonth(year: number, month1: number): number {
  return new Date(year, month1, 0).getDate();
}

export function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  if (!isValidIsoDate(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  return { year, month, day };
}

export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export const monthIndexOf = (year: number, month1: number) => year * 12 + (month1 - 1);

export function monthFromIndex(index: number): { year: number; month: number } {
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

export const TURKISH_MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

export function formatMonthIndexTr(index: number): string {
  const { year, month } = monthFromIndex(index);
  return `${TURKISH_MONTHS[month - 1]} ${year}`;
}

/** GG.AA.YYYY for an ISO date (input that is not a valid ISO date is returned unchanged). */
export function formatIsoDateTr(value: string): string {
  const parsed = parseIsoDate(value);
  if (!parsed) return value;
  return `${String(parsed.day).padStart(2, '0')}.${String(parsed.month).padStart(2, '0')}.${parsed.year}`;
}

/** Accepts GG.AA.YYYY, G.A.YYYY, GG/AA/YYYY or YYYY-MM-DD; returns ISO or null. */
export function parseUserDate(value: string): string | null {
  const text = String(value || '').trim();
  if (isValidIsoDate(text)) return text;
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text);
  if (!match) return null;
  const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

/**
 * Month index of the statement that contains a purchase. With a statement (hesap kesim) day S,
 * purchases after day S belong to the next month's statement; without S the calendar month is used.
 */
export function statementMonthIndex(isoDate: string, statementDay?: number | null): number | null {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) return null;
  const base = monthIndexOf(parsed.year, parsed.month);
  if (!statementDay) return base;
  const cutDay = Math.min(statementDay, daysInMonth(parsed.year, parsed.month));
  return parsed.day > cutDay ? base + 1 : base;
}

// ---------------------------------------------------------------------------------------------
// Debt planner
// ---------------------------------------------------------------------------------------------

export type DebtExpense = {
  id: string;
  title: string;
  amount: number;
  date: string;
  installments?: number;
  /**
   * Statement the expense (its first installment) belongs to, chosen by the month it was entered in.
   * Without it the purchase date and the statement (cut-off) day decide.
   */
  forMonth?: number;
  /** Shared "Para" category id (optional; unknown ids show as "Diğer"). */
  categoryId?: string;
  /** Where the expense came from, e.g. { kind: 'bill', billId, period } or { kind: 'import' }. */
  source?: { kind: string; [key: string]: unknown };
  /** Computed read-only charge (a Para subscription); never stored. */
  virtual?: boolean;
};

/** First statement of an expense: its saved month, otherwise derived from the date and cut-off day. */
export function expenseStartMonth(expense: DebtExpense, card: Pick<DebtCard, 'statementDay'>): number | null {
  return typeof expense.forMonth === 'number' ? expense.forMonth : statementMonthIndex(expense.date, card.statementDay);
}

/** A payment made towards one statement (`forMonth` = that statement's month index). */
export type DebtPayment = {
  id: string;
  amount: number;
  date: string;
  forMonth: number;
  note?: string;
};

export type DebtCard = {
  id: string;
  name: string;
  limit: number;
  /** Opening balance (from before payments were tracked), added to the statement of `carriedMonth`. */
  carriedBalance?: number;
  /** Statement month the opening balance belongs to; older data without it uses the open statement. */
  carriedMonth?: number;
  /** Hesap kesim günü (1–31). */
  statementDay?: number;
  /** Son ödeme günü (1–31). */
  dueDay?: number;
  /** Owner profile; missing = the account owner ("Ben"). */
  personId?: string;
  expenses: DebtExpense[];
  payments?: DebtPayment[];
};

/** A profile whose cards are tracked in this account (e.g. a friend). */
export type DebtPerson = { id: string; name: string };

export type DebtPlannerState = {
  cards: DebtCard[];
  plannedPayments?: Record<string, number>;
  people?: DebtPerson[];
};

export const DEFAULT_PERSON_ID = 'me';

export const cardPersonId = (card: Pick<DebtCard, 'personId'>) => card.personId || DEFAULT_PERSON_ID;

/** All profiles, the account owner first (named "Ben" unless renamed). */
export function plannerPeople(state: Pick<DebtPlannerState, 'people'>): DebtPerson[] {
  const stored = state.people || [];
  const me = stored.find((person) => person.id === DEFAULT_PERSON_ID);
  return [{ ...(me || {}), id: DEFAULT_PERSON_ID, name: me?.name || 'Ben' }, ...stored.filter((person) => person.id !== DEFAULT_PERSON_ID)];
}

export const DEBT_TEXT_MAX = 80;

/** Splits an amount into n installments in whole kuruş; the last one absorbs the remainder. */
export function installmentShares(amount: number, count: number): number[] {
  const n = clamp(Math.round(Number.isFinite(count) ? count : 1), 1, MAX_INSTALLMENTS);
  const cents = Math.round(Math.max(0, amount) * 100 + 1e-7);
  const baseCents = Math.floor(cents / n);
  const shares: number[] = [];
  for (let index = 0; index < n; index += 1) {
    shares.push((index === n - 1 ? cents - baseCents * (n - 1) : baseCents) / 100);
  }
  return shares;
}

export type CardPeriodLine = { expense: DebtExpense; share: number; installmentNo: number; installmentCount: number };

export type CardPeriodResult = {
  monthIndex: number;
  lines: CardPeriodLine[];
  /** Opening balance entered on the card (only in the statement of its month). */
  carried: number;
  /** Unpaid rest of the previous statements (+ interest and taxes), from recorded payments. */
  carriedIn: number;
  /** Overpayment of earlier statements that lowers this one (0 or positive). */
  creditIn: number;
  expenseTotal: number;
  statementDebt: number;
  /** New installment charges for the months after `monthIndex` (index 0 = next month). */
  futureCharges: number[];
  futureInstallmentTotal: number;
  /** Statement debt + all later installment shares (what blocks the limit). */
  usedLimit: number;
  availableLimit: number;
  /** Payments recorded for this statement. */
  payments: DebtPayment[];
  paidTotal: number;
  /** Statement debt still unpaid after the recorded payments. */
  remaining: number;
  /** Paid more than the statement: carried as credit to the next one. */
  overpaid: number;
  dueDate: string | null;
  /** True once the due date passed (before that the carry-over is "if not paid by the due date"). */
  duePassed: boolean;
  /** What moves to the next statement if nothing more is paid (remaining + interest + taxes). */
  carryOut: NextMonthResult | null;
  /** Unpaid rest carries on from this statement (older statements count as paid). */
  tracked: boolean;
};

/** Optional context for chaining statements through recorded payments. */
export type CardChainContext = { today: string; rule: MinPaymentRule; tiers: RateTier[] };

const MAX_CHAIN_MONTHS = 240;

const paymentsFor = (card: DebtCard, monthIndex: number) => (card.payments || []).filter((payment) => payment.forMonth === monthIndex);

/** First statement with a recorded payment; statements before it are treated as paid in full. */
export function firstTrackedMonth(card: DebtCard): number | null {
  const months = (card.payments || []).map((payment) => payment.forMonth);
  return months.length ? Math.min(...months) : null;
}

/** Due date passed (no due day: one full statement period later). */
export function isStatementDuePassed(card: DebtCard, monthIndex: number, today: string): boolean {
  const due = dueDateForStatement(card, monthIndex);
  if (due) return today > due;
  return currentStatementMonthIndex(card, today) > monthIndex + 1;
}

/** Statement charges of one month without any carry-over from earlier statements. */
function basePeriod(card: DebtCard, monthIndex: number, currentMonthIndex: number, horizon: number) {
  const lines: CardPeriodLine[] = [];
  const futureCharges = new Array<number>(horizon).fill(0);
  let futureTotal = 0;
  for (const expense of card.expenses) {
    const first = expenseStartMonth(expense, card);
    if (first === null || !(expense.amount > 0)) continue;
    const shares = installmentShares(expense.amount, expense.installments || 1);
    shares.forEach((share, offset) => {
      const index = first + offset;
      if (index === monthIndex) {
        lines.push({ expense, share, installmentNo: offset + 1, installmentCount: shares.length });
      } else if (index > monthIndex) {
        futureTotal += share;
        const slot = index - monthIndex - 1;
        if (slot < horizon) futureCharges[slot] = roundMoney(futureCharges[slot] + share);
      }
    });
  }
  // The opening balance belongs to its own statement (older data: the statement open right now).
  const anchor = typeof card.carriedMonth === 'number' ? card.carriedMonth : currentMonthIndex;
  const carried = monthIndex === anchor ? roundMoney(Math.max(0, card.carriedBalance || 0)) : 0;
  return { lines, futureCharges, futureTotal: roundMoney(futureTotal), carried, expenseTotal: sumMoney(lines.map((line) => line.share)) };
}

/** One statement's outcome: what is still owed and what moves on (interest + taxes when unpaid). */
function settleStatement(debt: number, paid: number, limit: number, ctx: CardChainContext) {
  if (debt <= 0 || paid >= debt) return { remaining: 0, overpaid: roundMoney(Math.max(0, paid - Math.max(0, debt)) + Math.max(0, -debt)), carryOut: null as NextMonthResult | null };
  const minimum = calcMinimumPayment(debt, limit, ctx.rule).amount;
  const tier = pickRateTier(ctx.tiers, debt).tier;
  const carryOut = calcNextMonth({ debt, payment: paid, minPayment: minimum, tier });
  return { remaining: carryOut.remaining, overpaid: 0, carryOut };
}

/**
 * First statement whose unpaid rest is carried on: the last cut statement (the one being paid now),
 * or an earlier one when payments were entered for it. Older statements count as paid.
 */
export function chainStartMonth(card: DebtCard, currentMonthIndex: number): number {
  const tracked = firstTrackedMonth(card);
  return tracked === null ? currentMonthIndex - 1 : Math.min(tracked, currentMonthIndex - 1);
}

/**
 * Balance moved into `monthIndex` from earlier statements: from chainStartMonth on, every statement
 * passes its unpaid rest + interest + taxes (or its overpayment as credit) to the next one, using the
 * payments entered (future-dated planned payments included). Positive = debt, negative = credit.
 */
function chainBalanceInto(card: DebtCard, monthIndex: number, currentMonthIndex: number, ctx: CardChainContext): number {
  const first = chainStartMonth(card, currentMonthIndex);
  if (monthIndex <= first) return 0;
  let balance = 0;
  for (let month = Math.max(first, monthIndex - MAX_CHAIN_MONTHS); month < monthIndex; month += 1) {
    const base = basePeriod(card, month, currentMonthIndex, 0);
    const debt = roundMoney(balance + base.carried + base.expenseTotal);
    const paid = sumMoney(paymentsFor(card, month).map((payment) => payment.amount));
    const settled = settleStatement(debt, paid, card.limit, ctx);
    balance = settled.carryOut ? settled.carryOut.nextBalance : -settled.overpaid;
  }
  return roundMoney(balance);
}

export function calcCardPeriod(card: DebtCard, monthIndex: number, currentMonthIndex: number, horizon = PAYOFF_MAX_MONTHS, ctx?: CardChainContext): CardPeriodResult {
  const base = basePeriod(card, monthIndex, currentMonthIndex, horizon);
  const chained = ctx ? chainBalanceInto(card, monthIndex, currentMonthIndex, ctx) : 0;
  const carriedIn = Math.max(0, chained);
  const creditIn = Math.max(0, -chained);
  const lines = base.lines;
  const futureCharges = base.futureCharges;
  const carried = base.carried;
  const expenseTotal = base.expenseTotal;
  // Negative when an earlier overpayment is larger than this statement's charges.
  const rawDebt = roundMoney(expenseTotal + carried + chained);
  const statementDebt = roundMoney(Math.max(0, rawDebt));
  const futureInstallmentTotal = base.futureTotal;
  const payments = paymentsFor(card, monthIndex);
  const paidTotal = sumMoney(payments.map((payment) => payment.amount));
  const first = chainStartMonth(card, currentMonthIndex);
  const settled = ctx
    ? settleStatement(rawDebt, paidTotal, card.limit, ctx)
    : { remaining: roundMoney(Math.max(0, statementDebt - paidTotal)), overpaid: roundMoney(Math.max(0, paidTotal - rawDebt)), carryOut: null };
  // Paid parts no longer block the limit.
  const usedLimit = roundMoney(Math.max(0, statementDebt - paidTotal) + futureInstallmentTotal);
  return {
    monthIndex,
    lines,
    carried,
    carriedIn,
    creditIn,
    expenseTotal,
    statementDebt,
    futureCharges,
    futureInstallmentTotal,
    usedLimit,
    availableLimit: roundMoney(card.limit - usedLimit),
    payments,
    paidTotal,
    remaining: settled.remaining,
    overpaid: settled.overpaid,
    dueDate: dueDateForStatement(card, monthIndex),
    duePassed: ctx ? isStatementDuePassed(card, monthIndex, ctx.today) : false,
    carryOut: settled.carryOut,
    tracked: monthIndex >= first,
  };
}

/** Statement month a payment made on `isoDate` usually pays: the last statement cut before it. */
export function defaultPaymentMonth(card: Pick<DebtCard, 'statementDay'>, isoDate: string): number | null {
  const index = statementMonthIndex(isoDate, card.statementDay);
  return index === null ? null : index - 1;
}

export function currentStatementMonthIndex(card: Pick<DebtCard, 'statementDay'>, today: string): number {
  return statementMonthIndex(today, card.statementDay) ?? 0;
}

/** Due date (ISO) of the statement in `monthIndex`, when both days are known. */
export function dueDateForStatement(card: Pick<DebtCard, 'statementDay' | 'dueDay'>, monthIndex: number): string | null {
  if (!card.dueDay) return null;
  const offset = card.statementDay && card.dueDay <= card.statementDay ? 1 : card.statementDay ? 0 : 1;
  const { year, month } = monthFromIndex(monthIndex + offset);
  const day = Math.min(card.dueDay, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export type PayoffRow = {
  month: number;
  startBalance: number;
  minimumPayment: number;
  payment: number;
  interest: number;
  taxes: number;
  newCharges: number;
  endBalance: number;
  belowMinimum: boolean;
};

export type PayoffResult = {
  status: 'paid' | 'never' | 'capped' | 'empty';
  rows: PayoffRow[];
  /** Number of months with a payment (when paid off). */
  months: number;
  /**
   * `month` (1-based) of the last row with a payment, 0 when none. Use this (not `months`) for the
   * "Son ödeme" month: months without a payment (nothing due yet) do not count in `months`.
   */
  lastPaymentMonth: number;
  totalInterest: number;
  totalTaxes: number;
  totalPaid: number;
  belowMinimumMonths: number;
};

/**
 * Fixed monthly payment projection. Each month: pay min(payment, balance); the rest gets interest via
 * calcNextMonth (delay rate on any unpaid minimum); known future installments are added; no new spending.
 */
export function simulatePayoff(params: {
  startBalance: number;
  monthlyPayment: number;
  limit: number;
  rule: MinPaymentRule;
  tiers: RateTier[];
  futureCharges?: number[];
  maxMonths?: number;
}): PayoffResult {
  const maxMonths = clamp(Math.round(params.maxMonths ?? PAYOFF_MAX_MONTHS), 1, 600);
  const charges = params.futureCharges || [];
  const chargesFrom = (index: number) => charges.slice(index).reduce((sum, value) => sum + value, 0);
  const payment = Math.max(0, Number.isFinite(params.monthlyPayment) ? params.monthlyPayment : 0);
  const rows: PayoffRow[] = [];
  let balance = roundMoney(Math.max(0, params.startBalance));
  let totalInterest = 0;
  let totalTaxes = 0;
  let totalPaid = 0;
  let belowMinimumMonths = 0;

  const lastPaymentMonth = () => {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (rows[index].payment > 0) return rows[index].month;
    }
    return 0;
  };

  if (balance <= 0 && chargesFrom(0) <= 0) {
    return { status: 'empty', rows, months: 0, lastPaymentMonth: 0, totalInterest: 0, totalTaxes: 0, totalPaid: 0, belowMinimumMonths: 0 };
  }

  for (let month = 0; month < maxMonths; month += 1) {
    const minimum = calcMinimumPayment(balance, params.limit, params.rule).amount;
    const tier = pickRateTier(params.tiers, balance).tier;
    const next = calcNextMonth({ debt: balance, payment, minPayment: minimum, tier });
    const newCharges = roundMoney(charges[month] || 0);
    const endBalance = roundMoney(next.nextBalance + newCharges);
    const belowMinimum = balance > 0 && next.payment < minimum - 0.004;
    if (belowMinimum) belowMinimumMonths += 1;
    rows.push({
      month: month + 1,
      startBalance: balance,
      minimumPayment: minimum,
      payment: next.payment,
      interest: next.interest,
      taxes: roundMoney(next.kkdf + next.bsmv),
      newCharges,
      endBalance,
      belowMinimum,
    });
    totalInterest += next.interest;
    totalTaxes += next.kkdf + next.bsmv;
    totalPaid += next.payment;

    const laterCharges = chargesFrom(month + 1);
    if (endBalance <= 0.004 && laterCharges <= 0.004) {
      return {
        status: 'paid',
        rows,
        months: rows.filter((row) => row.payment > 0).length,
        lastPaymentMonth: lastPaymentMonth(),
        totalInterest: roundMoney(totalInterest),
        totalTaxes: roundMoney(totalTaxes),
        totalPaid: roundMoney(totalPaid),
        belowMinimumMonths,
      };
    }
    // With no installments left to arrive, a balance that does not shrink will never be paid off.
    if (newCharges <= 0 && laterCharges <= 0.004 && endBalance >= balance - 0.004) {
      return {
        status: 'never',
        rows,
        months: 0,
        lastPaymentMonth: lastPaymentMonth(),
        totalInterest: roundMoney(totalInterest),
        totalTaxes: roundMoney(totalTaxes),
        totalPaid: roundMoney(totalPaid),
        belowMinimumMonths,
      };
    }
    balance = endBalance;
  }
  return {
    status: 'capped',
    rows,
    months: 0,
    lastPaymentMonth: lastPaymentMonth(),
    totalInterest: roundMoney(totalInterest),
    totalTaxes: roundMoney(totalTaxes),
    totalPaid: roundMoney(totalPaid),
    belowMinimumMonths,
  };
}

const cleanText = (value: unknown, fallback: string) => {
  if (typeof value !== 'string') return fallback;
  const text = stripControlChars(value).replace(/\s+/g, ' ').trim().slice(0, DEBT_TEXT_MAX);
  return text || fallback;
};

const toMoneyOrNull = (value: unknown, max = 1e10): number | null => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) return null;
  return roundMoney(parsed);
};

/**
 * Expense amount written by another client / an older version: a number, a plain numeric string, or a
 * Turkish formatted string ("1.234,50", "₺1.500", "250 TL"). Values plain Number() already reads are
 * kept exactly as before; only otherwise-unreadable strings get the locale parse.
 */
const toExpenseAmountOrNull = (value: unknown): number | null => {
  const direct = toMoneyOrNull(value);
  if (direct !== null || typeof value !== 'string') return direct;
  let text = value.replace(/\s+/g, '').replace(/₺|TL|TRY/gi, '');
  if (!/^\d[\d.,]*$/.test(text)) return null;
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Both present: the later one is the decimal separator.
    text = lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (lastComma >= 0) {
    text = (text.match(/,/g) || []).length === 1 ? text.replace(',', '.') : text.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '');
  }
  return toMoneyOrNull(text);
};

/** Expense date: user formats / ISO, an ISO timestamp with time ("2026-10-19T08:00:00Z"), or epoch ms. */
const toExpenseDateOrNull = (value: unknown): string | null => {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : toIsoDate(date);
  }
  if (typeof value !== 'string') return null;
  const direct = parseUserDate(value);
  if (direct) return direct;
  const withTime = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(value.trim());
  return withTime && isValidIsoDate(withTime[1]) ? withTime[1] : null;
};

// Sane statement-month range (year 2000 … 2199) for stored month indexes.
const MIN_MONTH_INDEX = 2000 * 12;
const MAX_MONTH_INDEX = 2200 * 12 - 1;

const toDayOrUndefined = (value: unknown): number | undefined => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 31 ? parsed : undefined;
};

let generatedIdCounter = 0;
export function createId(prefix: string): string {
  generatedIdCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${generatedIdCounter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Defensive parse of '@Finance:debtPlanner'. Unknown fields on the state, cards and expenses are kept
 * (spread first) so data written by a newer app version is never dropped on the next save.
 */
export function normalizeDebtPlanner(value: unknown): DebtPlannerState {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const rawCards = Array.isArray(raw.cards) ? raw.cards : [];
  const seenCardIds = new Set<string>();
  const cards: DebtCard[] = [];
  rawCards.forEach((item, cardIndex) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const card = item as Record<string, unknown>;
    let id = typeof card.id === 'string' && card.id.trim() ? card.id.trim().slice(0, 80) : `card-${cardIndex + 1}`;
    while (seenCardIds.has(id)) id = `${id}-x`;
    seenCardIds.add(id);
    const seenExpenseIds = new Set<string>();
    const expenses: DebtExpense[] = [];
    (Array.isArray(card.expenses) ? card.expenses : []).forEach((entry, expenseIndex) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const expense = entry as Record<string, unknown>;
      // Coerce what can be read (formatted amounts, ISO timestamps) instead of dropping the expense.
      const amount = toExpenseAmountOrNull(expense.amount);
      const date = toExpenseDateOrNull(expense.date);
      if (amount === null || !date) return;
      let expenseId = typeof expense.id === 'string' && expense.id.trim() ? expense.id.trim().slice(0, 80) : `${id}-e${expenseIndex + 1}`;
      while (seenExpenseIds.has(expenseId)) expenseId = `${expenseId}-x`;
      seenExpenseIds.add(expenseId);
      const installments = Number(expense.installments);
      const normalized: DebtExpense = {
        ...(expense as object),
        id: expenseId,
        title: cleanText(expense.title, 'Harcama'),
        amount,
        date,
      } as DebtExpense;
      if (Number.isInteger(installments) && installments >= 2 && installments <= MAX_INSTALLMENTS) normalized.installments = installments;
      else delete normalized.installments;
      const expenseMonth = Number(expense.forMonth);
      if (Number.isInteger(expenseMonth) && expenseMonth >= MIN_MONTH_INDEX && expenseMonth <= MAX_MONTH_INDEX) normalized.forMonth = expenseMonth;
      else delete normalized.forMonth;
      expenses.push(normalized);
    });
    const normalizedCard: DebtCard = {
      ...(card as object),
      id,
      name: cleanText(card.name, `Kart ${cardIndex + 1}`),
      limit: toMoneyOrNull(card.limit) ?? 0,
      expenses,
    } as DebtCard;
    const carried = toMoneyOrNull(card.carriedBalance);
    if (carried !== null && carried > 0) normalizedCard.carriedBalance = carried;
    else delete normalizedCard.carriedBalance;
    const statementDay = toDayOrUndefined(card.statementDay);
    if (statementDay) normalizedCard.statementDay = statementDay;
    else delete normalizedCard.statementDay;
    const dueDay = toDayOrUndefined(card.dueDay);
    if (dueDay) normalizedCard.dueDay = dueDay;
    else delete normalizedCard.dueDay;
    const carriedMonth = Number(card.carriedMonth);
    if (Number.isInteger(carriedMonth) && carriedMonth >= MIN_MONTH_INDEX && carriedMonth <= MAX_MONTH_INDEX) normalizedCard.carriedMonth = carriedMonth;
    else delete normalizedCard.carriedMonth;
    const personId = typeof card.personId === 'string' ? card.personId.trim().slice(0, 80) : '';
    if (personId && personId !== DEFAULT_PERSON_ID) normalizedCard.personId = personId;
    else delete normalizedCard.personId;

    const seenPaymentIds = new Set<string>();
    const payments: DebtPayment[] = [];
    (Array.isArray(card.payments) ? card.payments : []).forEach((entry, paymentIndex) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const payment = entry as Record<string, unknown>;
      const amount = toExpenseAmountOrNull(payment.amount);
      const date = toExpenseDateOrNull(payment.date);
      if (amount === null || amount <= 0 || !date) return;
      const storedMonth = Number(payment.forMonth);
      const forMonth = Number.isInteger(storedMonth) && storedMonth >= MIN_MONTH_INDEX && storedMonth <= MAX_MONTH_INDEX
        ? storedMonth
        : defaultPaymentMonth(normalizedCard, date);
      if (forMonth === null) return;
      let paymentId = typeof payment.id === 'string' && payment.id.trim() ? payment.id.trim().slice(0, 80) : `${id}-p${paymentIndex + 1}`;
      while (seenPaymentIds.has(paymentId)) paymentId = `${paymentId}-x`;
      seenPaymentIds.add(paymentId);
      const normalizedPayment = { ...(payment as object), id: paymentId, amount, date, forMonth } as DebtPayment;
      const note = typeof payment.note === 'string' ? cleanText(payment.note, '') : '';
      if (note) normalizedPayment.note = note;
      else delete normalizedPayment.note;
      payments.push(normalizedPayment);
    });
    if (payments.length) normalizedCard.payments = payments;
    else delete normalizedCard.payments;
    cards.push(normalizedCard);
  });

  const seenPeople = new Set<string>();
  const people: DebtPerson[] = [];
  (Array.isArray(raw.people) ? raw.people : []).forEach((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const person = entry as Record<string, unknown>;
    const personId = typeof person.id === 'string' ? person.id.trim().slice(0, 80) : '';
    if (!personId || seenPeople.has(personId)) return;
    seenPeople.add(personId);
    people.push({ ...(person as object), id: personId, name: cleanText(person.name, personId === DEFAULT_PERSON_ID ? 'Ben' : 'Kişi') } as DebtPerson);
  });
  // A card of a profile that is missing from the list (e.g. list edited elsewhere) keeps a visible owner.
  cards.forEach((card) => {
    if (card.personId && !seenPeople.has(card.personId)) {
      seenPeople.add(card.personId);
      people.push({ id: card.personId, name: 'Kişi' });
    }
  });

  const plannedPayments: Record<string, number> = {};
  if (raw.plannedPayments && typeof raw.plannedPayments === 'object' && !Array.isArray(raw.plannedPayments)) {
    Object.entries(raw.plannedPayments as Record<string, unknown>).forEach(([cardId, amount]) => {
      const parsed = toMoneyOrNull(amount);
      // Payments of deleted cards are kept too (harmless, and never silently dropped).
      if (parsed !== null) plannedPayments[cardId] = parsed;
    });
  }
  const result = { ...(raw as object), cards, plannedPayments } as DebtPlannerState;
  if (people.length) result.people = people;
  else delete result.people;
  return result;
}

export type PlannerSummary = {
  totalStatementDebt: number;
  totalLimit: number;
  totalUsed: number;
  utilizationPercent: number | null;
  totalMinimum: number;
};

export function summarizePlanner(rows: { card: DebtCard; period: CardPeriodResult; minimum: number }[]): PlannerSummary {
  const totalStatementDebt = sumMoney(rows.map((row) => row.period.statementDebt));
  const totalLimit = sumMoney(rows.map((row) => row.card.limit));
  const totalUsed = sumMoney(rows.map((row) => row.period.usedLimit));
  return {
    totalStatementDebt,
    totalLimit,
    totalUsed,
    utilizationPercent: totalLimit > 0 ? (totalUsed / totalLimit) * 100 : null,
    totalMinimum: sumMoney(rows.map((row) => row.minimum)),
  };
}
