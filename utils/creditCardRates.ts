import { CARD_RATES_API_URL, fetchWithWorkerAuth } from '@/utils/workerApi';

export type CreditCardRates = {
  monthlyContractRate: number;
  monthlyDelayRate: number;
  monthlyCashAdvanceRate: number;
};

const DEFAULT_RATES: CreditCardRates = {
  monthlyContractRate: 3.25,
  monthlyDelayRate: 3.55,
  monthlyCashAdvanceRate: 4.25,
};

const TCMB_RATES_URL = 'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Istatistikler/Bankacilik+Verileri/Kredi_Karti_Islemlerinde_Uygulanacak_Azami_Faiz_Oranlari';

export const getDefaultCreditCardRates = () => DEFAULT_RATES;

const toDecimal = (value: string) => Number(value.replace(',', '.').trim());

const parseRatesFromHtml = (html: string): CreditCardRates | null => {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const row of rows) {
    if (!/\d{1,2}\/\d{1,2}\/\d{4}/.test(row)) continue;
    const cleaned = row
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const values = cleaned.match(/\d+,\d+/g) || [];
    if (values.length < 8) continue;
    const parsed = values.map(toDecimal).filter((item) => Number.isFinite(item));
    if (parsed.length < 8) continue;
    return {
      monthlyContractRate: parsed[1],
      monthlyDelayRate: parsed[2],
      monthlyCashAdvanceRate: parsed[7],
    };
  }
  return null;
};

const fetchRatesFromTcmb = async (): Promise<CreditCardRates> => {
  const response = await fetch(TCMB_RATES_URL);
  if (!response.ok) {
    throw new Error(`TCMB request failed: ${response.status}`);
  }
  const html = await response.text();
  const parsedRates = parseRatesFromHtml(html);
  if (!parsedRates) {
    throw new Error('TCMB page parse failed');
  }
  return parsedRates;
};

const isValidRates = (rates: CreditCardRates) =>
  Number.isFinite(rates.monthlyContractRate) &&
  Number.isFinite(rates.monthlyDelayRate) &&
  Number.isFinite(rates.monthlyCashAdvanceRate);

export const fetchCreditCardRates = async (): Promise<CreditCardRates> => {
  if (CARD_RATES_API_URL) {
    try {
      const response = await fetchWithWorkerAuth(CARD_RATES_API_URL);
      if (!response.ok) {
        throw new Error(`Rate request failed: ${response.status}`);
      }
      const data = await response.json();
      const apiRates: CreditCardRates = {
        monthlyContractRate: Number(data?.monthlyContractRate),
        monthlyDelayRate: Number(data?.monthlyDelayRate),
        monthlyCashAdvanceRate: Number(data?.monthlyCashAdvanceRate),
      };
      if (isValidRates(apiRates)) {
        return apiRates;
      }
    } catch (error) {
      console.warn('Worker oranlarÄ± alÄ±namadÄ±, TCMB fallback deneniyor.', error);
    }
  }
  try {
    const tcmbRates = await fetchRatesFromTcmb();
    if (isValidRates(tcmbRates)) {
      return tcmbRates;
    }
  } catch (error) {
    console.warn('TCMB oranları alınamadı, varsayılan oranlar kullanılacak.', error);
  }
  return DEFAULT_RATES;
};
