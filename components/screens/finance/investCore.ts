// Yatırım Hesaplayıcı: pure calculation logic (no imports). Kept IDENTICAL in the web app
// (src/pages/finance/investCore.ts) and the mobile app (components/screens/finance/investCore.ts).
//
// Conventions
// - Rates are given in percent (e.g. 45 = %45 yıllık).
// - Vadeli mevduat: simple interest per term on a 365-day year (Turkish banks' TL convention):
//   brüt faiz = anapara × oran × gün / 36500, stopaj = brüt faiz × stopaj oranı.
// - Düzenli birikim / Hedef: nominal annual rate compounded monthly (aylık oran = yıllık / 12),
//   deposits at the END of each month (the first deposit earns interest from the next month on).
// - Inflation (optional) only deflates the result to today's money: reel = nominal / (1 + enf)^yıl.

export const DAY_BASIS = 365;
export const MAX_TERM_DAYS = 3650;
export const MAX_PERIODS = 120;
export const MAX_YEARS = 50;
export const MAX_ANNUAL_RATE = 1000;
export const DEFAULT_WITHHOLDING_PERCENT = 17.5;

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Whole days between two ISO dates (YYYY-MM-DD), end − start; null when invalid. */
export function daysBetweenIso(startIso: string, endIso: string): number | null {
  const parse = (iso: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const time = Date.UTC(year, month - 1, day);
    const check = new Date(time);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return time;
  };
  const start = parse(startIso);
  const end = parse(endIso);
  if (start === null || end === null) return null;
  return Math.round((end - start) / 86400000);
}

/** ISO date (YYYY-MM-DD) `days` after `startIso`; '' when invalid. */
export function addDaysIso(startIso: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startIso || '').trim());
  if (!match || !isNum(days)) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Math.round(days)));
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Today's money value of `amount` received after `years` with `inflationPercent` yearly inflation. */
export function toRealValue(amount: number, inflationPercent: number, years: number): number {
  if (!isNum(amount) || !isNum(inflationPercent) || !isNum(years) || years <= 0) return amount;
  const factor = Math.pow(1 + inflationPercent / 100, years);
  return factor > 0 ? amount / factor : amount;
}

// ---------------------------------------------------------------------------------------------
// 1) Vadeli mevduat
// ---------------------------------------------------------------------------------------------

export type DepositInput = {
  principal: number;
  annualRatePercent: number;
  days: number;
  withholdingPercent: number;
  /** Number of consecutive terms; the net amount is re-deposited at maturity (compound). Default 1. */
  periods?: number;
  inflationPercent?: number | null;
};

export type DepositPeriodRow = {
  period: number;
  startBalance: number;
  grossInterest: number;
  tax: number;
  netInterest: number;
  endBalance: number;
};

export type DepositResult = {
  periods: number;
  days: number;
  totalDays: number;
  /** First term. */
  grossInterest: number;
  tax: number;
  netInterest: number;
  maturityAmount: number;
  /** Net simple annual rate of one term: net faiz / anapara × 365 / gün. */
  netAnnualSimplePercent: number;
  /** Net compounded annual equivalent if the term were rolled over all year: (1 + net/anapara)^(365/gün) − 1. */
  netAnnualEffectivePercent: number;
  /** All terms. */
  totalGrossInterest: number;
  totalTax: number;
  totalNetInterest: number;
  finalAmount: number;
  rows: DepositPeriodRow[];
  /** Only when inflation is given. */
  realFinalAmount: number | null;
  realReturnPercent: number | null;
};

export function calcTermDeposit(input: DepositInput): DepositResult | null {
  const principal = input.principal;
  const rate = input.annualRatePercent;
  const days = Math.round(input.days);
  const taxPercent = input.withholdingPercent;
  const periods = Math.round(isNum(input.periods) ? input.periods : 1);
  if (!isNum(principal) || principal <= 0) return null;
  if (!isNum(rate) || rate < 0 || rate > MAX_ANNUAL_RATE) return null;
  if (!isNum(days) || days < 1 || days > MAX_TERM_DAYS) return null;
  if (!isNum(taxPercent) || taxPercent < 0 || taxPercent > 100) return null;
  if (periods < 1 || periods > MAX_PERIODS) return null;

  const rows: DepositPeriodRow[] = [];
  let balance = principal;
  for (let period = 1; period <= periods; period += 1) {
    const grossInterest = round2((balance * rate * days) / (DAY_BASIS * 100));
    const tax = round2((grossInterest * taxPercent) / 100);
    const netInterest = round2(grossInterest - tax);
    const endBalance = round2(balance + netInterest);
    rows.push({ period, startBalance: balance, grossInterest, tax, netInterest, endBalance });
    balance = endBalance;
  }
  const first = rows[0];
  const netRatio = first.netInterest / principal;
  const totalGrossInterest = round2(rows.reduce((sum, row) => sum + row.grossInterest, 0));
  const totalTax = round2(rows.reduce((sum, row) => sum + row.tax, 0));
  const totalNetInterest = round2(balance - principal);
  const totalDays = days * periods;
  const inflation = input.inflationPercent;
  const hasInflation = isNum(inflation);
  const realFinalAmount = hasInflation ? round2(toRealValue(balance, inflation as number, totalDays / DAY_BASIS)) : null;
  return {
    periods,
    days,
    totalDays,
    grossInterest: first.grossInterest,
    tax: first.tax,
    netInterest: first.netInterest,
    maturityAmount: first.endBalance,
    netAnnualSimplePercent: (netRatio * DAY_BASIS * 100) / days,
    netAnnualEffectivePercent: (Math.pow(1 + netRatio, DAY_BASIS / days) - 1) * 100,
    totalGrossInterest,
    totalTax,
    totalNetInterest,
    finalAmount: balance,
    rows,
    realFinalAmount,
    realReturnPercent: realFinalAmount === null ? null : ((realFinalAmount - principal) / principal) * 100,
  };
}

// ---------------------------------------------------------------------------------------------
// 2) Düzenli birikim
// ---------------------------------------------------------------------------------------------

export type SavingsInput = {
  monthlyDeposit: number;
  annualRatePercent: number;
  years: number;
  initialAmount?: number;
  inflationPercent?: number | null;
};

export type SavingsYearRow = {
  year: number;
  /** Cumulative money put in (initial + deposits) at the end of the year. */
  deposited: number;
  /** Cumulative interest at the end of the year. */
  interest: number;
  balance: number;
  /** Balance in today's money (only when inflation is given). */
  realBalance: number | null;
};

export type SavingsResult = {
  months: number;
  finalBalance: number;
  totalDeposited: number;
  totalInterest: number;
  rows: SavingsYearRow[];
  realFinalBalance: number | null;
};

export function calcSavingsPlan(input: SavingsInput): SavingsResult | null {
  const monthly = input.monthlyDeposit;
  const rate = input.annualRatePercent;
  const years = Math.round(input.years);
  const initial = isNum(input.initialAmount) ? input.initialAmount : 0;
  if (!isNum(monthly) || monthly < 0) return null;
  if (!isNum(initial) || initial < 0) return null;
  if (monthly <= 0 && initial <= 0) return null;
  if (!isNum(rate) || rate < 0 || rate > MAX_ANNUAL_RATE) return null;
  if (!isNum(years) || years < 1 || years > MAX_YEARS) return null;

  const monthlyRate = rate / 1200;
  const inflation = input.inflationPercent;
  const hasInflation = isNum(inflation);
  const rows: SavingsYearRow[] = [];
  let balance = initial;
  let deposited = initial;
  for (let month = 1; month <= years * 12; month += 1) {
    balance = balance * (1 + monthlyRate) + monthly;
    deposited += monthly;
    if (month % 12 === 0) {
      const year = month / 12;
      const roundedBalance = round2(balance);
      const roundedDeposited = round2(deposited);
      rows.push({
        year,
        deposited: roundedDeposited,
        interest: round2(roundedBalance - roundedDeposited),
        balance: roundedBalance,
        realBalance: hasInflation ? round2(toRealValue(balance, inflation as number, year)) : null,
      });
    }
  }
  const finalBalance = round2(balance);
  const totalDeposited = round2(deposited);
  return {
    months: years * 12,
    finalBalance,
    totalDeposited,
    totalInterest: round2(finalBalance - totalDeposited),
    rows,
    realFinalBalance: hasInflation ? round2(toRealValue(balance, inflation as number, years)) : null,
  };
}

// ---------------------------------------------------------------------------------------------
// 3) Hedef: gereken aylık birikim
// ---------------------------------------------------------------------------------------------

export type GoalInput = {
  targetAmount: number;
  years: number;
  annualRatePercent: number;
  initialAmount?: number;
  /** When given with `targetInTodayMoney`, the target is grown by inflation to a nominal target. */
  inflationPercent?: number | null;
  targetInTodayMoney?: boolean;
};

export type GoalResult = {
  months: number;
  /** Nominal target actually aimed at (equals targetAmount unless inflation-adjusted). */
  nominalTarget: number;
  /** Future value of the initial amount alone. */
  initialFutureValue: number;
  /** Required end-of-month deposit (0 when the initial amount alone reaches the target). */
  monthlyDeposit: number;
  totalDeposited: number;
  totalInterest: number;
  alreadyReached: boolean;
  /** Target in today's money (only when inflation is given). */
  realTarget: number | null;
};

export function calcRequiredMonthly(input: GoalInput): GoalResult | null {
  const target = input.targetAmount;
  const years = Math.round(input.years);
  const rate = input.annualRatePercent;
  const initial = isNum(input.initialAmount) ? input.initialAmount : 0;
  if (!isNum(target) || target <= 0) return null;
  if (!isNum(years) || years < 1 || years > MAX_YEARS) return null;
  if (!isNum(rate) || rate < 0 || rate > MAX_ANNUAL_RATE) return null;
  if (!isNum(initial) || initial < 0) return null;

  const inflation = input.inflationPercent;
  const hasInflation = isNum(inflation);
  const nominalTarget = hasInflation && input.targetInTodayMoney ? target * Math.pow(1 + (inflation as number) / 100, years) : target;
  const months = years * 12;
  const monthlyRate = rate / 1200;
  const growth = Math.pow(1 + monthlyRate, months);
  const initialFutureValue = initial * growth;
  const remaining = nominalTarget - initialFutureValue;
  const alreadyReached = remaining <= 0;
  let monthlyDeposit = 0;
  if (!alreadyReached) {
    monthlyDeposit = monthlyRate === 0 ? remaining / months : (remaining * monthlyRate) / (growth - 1);
  }
  // Round the deposit UP to the kuruş so following the plan never falls short of the target.
  monthlyDeposit = Math.ceil(monthlyDeposit * 100 - 1e-6) / 100;
  if (!(monthlyDeposit > 0)) monthlyDeposit = 0;
  const totalDeposited = round2(initial + monthlyDeposit * months);
  const reachedAmount = alreadyReached ? initialFutureValue : nominalTarget;
  return {
    months,
    nominalTarget: round2(nominalTarget),
    initialFutureValue: round2(initialFutureValue),
    monthlyDeposit,
    totalDeposited,
    totalInterest: round2(Math.max(0, reachedAmount - totalDeposited)),
    alreadyReached,
    realTarget: hasInflation ? round2(toRealValue(nominalTarget, inflation as number, years)) : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Chart helper (shared by both apps' SVG chart)
// ---------------------------------------------------------------------------------------------

/** Rounded-up "nice" axis maximum (1, 2, 2.5, 5 × 10^n) for a chart whose largest value is `value`. */
export function niceAxisMax(value: number): number {
  if (!isNum(value) || value <= 0) return 1;
  const exponent = Math.pow(10, Math.floor(Math.log10(value)));
  const steps = [1, 2, 2.5, 5, 10];
  for (const step of steps) {
    if (value <= step * exponent) return step * exponent;
  }
  return 10 * exponent;
}
