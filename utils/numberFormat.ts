/**
 * Locale-tolerant number helpers for user-typed amounts (TR-first app).
 *
 * parseLocaleNumber rules:
 * - Whitespace (incl. NBSP), "₺", "TL" and "%" are ignored; a leading +/- sign is allowed.
 * - If the value contains a comma: dots are thousands separators and the (single) comma is the
 *   decimal separator. "15.000,50" -> 15000.5, "4,25" -> 4.25. More than one comma -> NaN.
 * - If the value contains only dots and every dot is followed by exactly 3 digits with a
 *   non-zero digit group before it, the dots are treated as thousands separators:
 *   "15.000" -> 15000, "1.250.000" -> 1250000. Pass `{ allowThousandsDots: false }` for fields
 *   that are never large (rates, grades) so "4.250" stays 4.25.
 * - Otherwise a single dot is the decimal separator: "15000.5" -> 15000.5, "0.125" -> 0.125.
 * - Empty or invalid input -> NaN (callers already check with isNaN / Number.isFinite).
 */
export function parseLocaleNumber(
  value: string,
  options: { allowThousandsDots?: boolean } = {},
): number {
  if (typeof value !== 'string') return NaN;
  const allowThousandsDots = options.allowThousandsDots !== false;
  let text = value.replace(/[\s  ]/g, '').replace(/₺|TL|%/gi, '');
  if (!text) return NaN;

  let sign = '';
  if (text[0] === '-' || text[0] === '+') {
    sign = text[0] === '-' ? '-' : '';
    text = text.slice(1);
  }
  if (!text) return NaN;

  let normalized: string;
  const commaCount = (text.match(/,/g) || []).length;
  if (commaCount > 1) return NaN;

  if (commaCount === 1) {
    const [intPart, fracPart] = text.split(',');
    if (intPart.includes('.') && !/^\d{1,3}(\.\d{3})+$/.test(intPart)) return NaN;
    normalized = `${intPart.replace(/\./g, '')}.${fracPart}`;
  } else if (text.includes('.')) {
    if (allowThousandsDots && /^[1-9]\d{0,2}(\.\d{3})+$/.test(text)) {
      normalized = text.replace(/\./g, '');
    } else {
      normalized = text;
    }
  } else {
    normalized = text;
  }

  if (!/^(\d+\.?\d*|\.\d+)$/.test(normalized)) return NaN;
  const result = Number(`${sign}${normalized}`);
  return Number.isFinite(result) ? result : NaN;
}

/**
 * Whole numbers only (days, installment counts): digits with optional surrounding spaces.
 * "15" -> 15, "1.500" / "1,5" / "12a" / "" -> NaN (parseInt("1.500") used to give 1).
 */
export function parseIntegerStrict(value: string): number {
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  if (!/^\d{1,9}$/.test(text)) return NaN;
  return Number(text);
}

/** Half-up rounding that ignores binary noise (1.005 -> 1.01); never returns -0. */
export function roundHalfUp(value: number, fractionDigits = 2): number {
  if (!Number.isFinite(value)) return value;
  const factor = Math.pow(10, fractionDigits);
  const sign = value < 0 ? -1 : 1;
  const rounded = Math.round(Math.abs(value) * factor + 1e-7) / factor;
  return rounded === 0 ? 0 : sign * rounded;
}

/**
 * Turkish grouping/decimal separators without relying on Intl (same output as the web app):
 * formatNumberTr(65.5, 2) -> "65,50", formatNumberTr(1234567.891) -> "1.234.567,89",
 * without fractionDigits up to 2 decimals are shown and trailing zeros dropped.
 */
export function formatNumberTr(value: number, fractionDigits?: number): string {
  if (!Number.isFinite(value)) return '--';
  const digits = fractionDigits ?? 2;
  const rounded = roundHalfUp(value, digits);
  const negative = rounded < 0;
  let [intPart, fracPart = ''] = Math.abs(rounded).toFixed(digits).split('.');
  if (fractionDigits === undefined) fracPart = fracPart.replace(/0+$/, '');
  intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}${intPart}${fracPart ? `,${fracPart}` : ''}`;
}

/** "%3,25" style percent label (value already in percent units). */
export function formatPercentTr(value: number, fractionDigits = 2): string {
  return `%${formatNumberTr(value, fractionDigits)}`;
}

let tryFormatter: Intl.NumberFormat | null | undefined;

const getTryFormatter = () => {
  if (tryFormatter !== undefined) return tryFormatter;
  try {
    const formatter = new Intl.NumberFormat('tr-TR', {
      style: 'currency',
      currency: 'TRY',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    // Some engines accept the options but return garbage; sanity-check the output.
    tryFormatter = /\d/.test(formatter.format(1)) ? formatter : null;
  } catch {
    tryFormatter = null;
  }
  return tryFormatter;
};

/** Formats an amount as Turkish lira, e.g. "₺15.000,50"; falls back to "₺15.000,50" without Intl. */
export function formatTry(amount: number): string {
  const n = Number.isFinite(amount) ? roundHalfUp(amount, 2) : 0;
  const formatter = getTryFormatter();
  if (formatter) {
    try {
      return formatter.format(n);
    } catch {
      // fall through to the plain fallback
    }
  }
  return `${n < 0 ? '-' : ''}₺${formatNumberTr(Math.abs(n), 2)}`;
}

/**
 * Live formatting of a typed amount (Turkish): "1250000" → "1.250.000", "1250,5" → "1.250,5".
 * A dot typed at the end (English keypad) starts the decimals. Idempotent on its own output, and
 * parseLocaleNumber reads every result. KEEP IDENTICAL in web and mobile numberFormat.ts.
 */
export function formatAmountInput(raw: string, maxDecimals = 2): string {
  let text = String(raw ?? '').replace(/[^\d.,]/g, '');
  if (!text) return '';
  if (maxDecimals > 0 && text.endsWith('.') && !text.includes(',')) text = `${text.slice(0, -1)},`;
  const commaIndex = maxDecimals > 0 ? text.indexOf(',') : -1;
  let intPart = (commaIndex >= 0 ? text.slice(0, commaIndex) : text).replace(/\D/g, '');
  const fracPart = commaIndex >= 0 ? text.slice(commaIndex + 1).replace(/\D/g, '').slice(0, maxDecimals) : '';
  intPart = intPart.replace(/^0+(?=\d)/, '');
  if (!intPart && commaIndex >= 0) intPart = '0';
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return commaIndex >= 0 ? `${grouped},${fracPart}` : grouped;
}