import { parseIntegerStrict, parseLocaleNumber } from '@/utils/numberFormat';

type Tx = (tr: string, en: string) => string;

export type Parsed = { value: number | null; error?: string };

/** Money input (same rules as the web pages): empty -> no error, invalid / not positive -> message. */
export function readAmount(text: string, tx: Tx, allowZero = false): Parsed {
  if (!text.trim()) return { value: null };
  const value = parseLocaleNumber(text);
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) return { value: null, error: tx('Geçerli bir tutar girin (örn. 15.000,50).', 'Enter a valid amount (e.g. 15000.50).') };
  if (value > 1e10) return { value: null, error: tx('Tutar çok büyük.', 'Amount is too large.') };
  return { value };
}

/** Whole numbers only: "1.500" or "1,5" is an error instead of silently becoming 1. */
export function readCount(text: string, tx: Tx, min: number, max: number): Parsed {
  if (!text.trim()) return { value: null };
  const value = parseIntegerStrict(text);
  if (!Number.isFinite(value)) return { value: null, error: tx('Tam sayı girin (nokta/virgül olmadan).', 'Enter a whole number (no dots/commas).') };
  if (value < min || value > max) return { value: null, error: tx(`${min}–${max} arasında olmalı.`, `Must be between ${min} and ${max}.`) };
  return { value };
}

/** Monthly percent rate, a dot is always decimal here ("3.55" = 3,55). */
export function readRate(text: string, tx: Tx): Parsed {
  if (!text.trim()) return { value: null };
  const value = parseLocaleNumber(text, { allowThousandsDots: false });
  if (!Number.isFinite(value) || value < 0 || value > 20) return { value: null, error: tx('Aylık oran 0 ile 20 arasında olmalı (örn. 3,55).', 'Monthly rate must be between 0 and 20 (e.g. 3.55).') };
  return { value };
}
