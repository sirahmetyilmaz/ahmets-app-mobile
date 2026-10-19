import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  createDefaultRateInfo,
  DEFAULT_RATES,
  normalizeCachedRateInfo,
  normalizeRatePayload,
  parseTcmbRatesHtml,
  toIsoDate,
  type CardRateInfo,
} from '@/components/screens/finance/financeMath';
import { CARD_RATES_API_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError } from '@/utils/workerApi';

export type CreditCardRates = {
  monthlyContractRate: number;
  monthlyDelayRate: number;
  monthlyCashAdvanceRate: number;
};

const TCMB_RATES_URL = 'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Istatistikler/Bankacilik+Verileri/Kredi_Karti_Islemlerinde_Uygulanacak_Azami_Faiz_Oranlari';
/** Local-only cache (not a synced key): public rate data, refreshed when older than ~1 month. */
const RATE_CACHE_KEY = 'recto:cardRateInfo';

export const getDefaultCreditCardRates = (): CreditCardRates => ({ ...DEFAULT_RATES });

export async function readCachedRateInfo(): Promise<CardRateInfo | null> {
  try {
    const raw = await AsyncStorage.getItem(RATE_CACHE_KEY);
    return raw ? normalizeCachedRateInfo(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

async function writeCachedRateInfo(info: CardRateInfo) {
  try {
    await AsyncStorage.setItem(RATE_CACHE_KEY, JSON.stringify(info));
  } catch {
    // The in-memory value is still used.
  }
}

/**
 * What happened during a refresh (screens turn it into tx() text, so language changes never refetch):
 * - tcmb: live TCMB rates (+ rule) from the worker
 * - workerDefault: worker reachable but TCMB unreadable -> built-in rates, rule updated
 * - keptPrevious: worker reachable but TCMB unreadable -> last real TCMB snapshot kept, rule updated
 * - directTcmb: worker unavailable, TCMB page read directly (rule = last known)
 * - authRequired / failed: nothing new; cached or built-in values stay
 */
export type RateFetchStatus = 'tcmb' | 'workerDefault' | 'keptPrevious' | 'directTcmb' | 'authRequired' | 'failed';

export type RateFetchOutcome = { info: CardRateInfo; status: RateFetchStatus };

export async function fetchCardRateInfo(previous: CardRateInfo | null): Promise<RateFetchOutcome> {
  const fetchedAt = new Date().toISOString();
  let authRequired = false;
  if (CARD_RATES_API_URL) {
    try {
      const response = await fetchWithWorkerAuth(CARD_RATES_API_URL);
      if (response.ok) {
        const info = normalizeRatePayload(await response.json(), fetchedAt);
        if (info) {
          if (info.rateSource === 'default' && previous?.rateSource === 'tcmb') {
            const merged: CardRateInfo = { ...previous, minPaymentRule: info.minPaymentRule, ruleSource: info.ruleSource };
            await writeCachedRateInfo(merged);
            return { info: merged, status: 'keptPrevious' };
          }
          await writeCachedRateInfo(info);
          return { info, status: info.rateSource === 'tcmb' ? 'tcmb' : 'workerDefault' };
        }
      }
    } catch (error) {
      authRequired = isWorkerAuthRequiredError(error);
    }
  }
  try {
    const response = await fetch(TCMB_RATES_URL);
    if (response.ok) {
      const parsed = parseTcmbRatesHtml(await response.text(), toIsoDate(new Date()));
      if (parsed) {
        const base = previous || createDefaultRateInfo();
        const info: CardRateInfo = { ...parsed, minPaymentRule: base.minPaymentRule, ruleSource: base.ruleSource, fetchedAt };
        await writeCachedRateInfo(info);
        return { info, status: 'directTcmb' };
      }
    }
  } catch {
    // Offline or blocked.
  }
  return { info: previous || createDefaultRateInfo(), status: authRequired ? 'authRequired' : 'failed' };
}

/** Rates plus where they came from; `source` is 'online' only for real TCMB data (never for defaults). */
export async function fetchCreditCardRatesWithSource(): Promise<{ rates: CreditCardRates; source: 'online' | 'default' }> {
  const { info } = await fetchCardRateInfo(await readCachedRateInfo());
  return {
    rates: { monthlyContractRate: info.monthlyContractRate, monthlyDelayRate: info.monthlyDelayRate, monthlyCashAdvanceRate: info.monthlyCashAdvanceRate },
    source: info.rateSource === 'tcmb' ? 'online' : 'default',
  };
}

/** Backward-compatible: lowest-tier rates (defaults when nothing could be fetched). */
export async function fetchCreditCardRates(): Promise<CreditCardRates> {
  return (await fetchCreditCardRatesWithSource()).rates;
}
