/*
 * Altın & Döviz cüzdanı — pure model shared by web and mobile. KEEP IDENTICAL:
 *   web:    ahmet-web/src/pages/wallet/walletCore.ts
 *   mobile: recto/components/screens/wallet/walletCore.ts
 *
 * Synced storage key '@Wallet:holdings': { lots: WalletLot[], ...unknown fields kept }.
 * A lot is one purchase: { id, asset, amount, unitCost?, date?, note?, createdAt, ...unknown kept }.
 * Prices come from the worker ('/market-rates'), in TL: `buying` = what a dealer pays you (used for
 * the value of what you hold), `selling` = what you pay when buying.
 */

export const WALLET_KEY = '@Wallet:holdings';

export type WalletAssetGroup = 'gold' | 'currency' | 'other';
export type WalletAssetUnit = 'gr' | 'adet' | 'currency';

export type WalletAsset = {
  code: string;
  label: string;
  short: string;
  unit: WalletAssetUnit;
  group: WalletAssetGroup;
  /** Currency sign shown before amounts (currencies only). */
  symbol?: string;
  /** Max decimals for the amount (0 = whole pieces). */
  decimals: number;
};

export const WALLET_ASSETS: WalletAsset[] = [
  { code: 'GRA', label: 'Gram altın (24 ayar)', short: 'Gram altın', unit: 'gr', group: 'gold', decimals: 3 },
  { code: 'CEYREKALTIN', label: 'Çeyrek altın', short: 'Çeyrek', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'YARIMALTIN', label: 'Yarım altın', short: 'Yarım', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'TAMALTIN', label: 'Tam altın', short: 'Tam', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'CUMHURIYETALTINI', label: 'Cumhuriyet altını', short: 'Cumhuriyet', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'ATAALTIN', label: 'Ata altın', short: 'Ata', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'RESATALTIN', label: 'Reşat altın', short: 'Reşat', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'IKIBUCUKALTIN', label: 'İkibuçukluk altın', short: 'İkibuçukluk', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'BESLIALTIN', label: 'Beşli altın', short: 'Beşli', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'GREMSEALTIN', label: 'Gremse altın', short: 'Gremse', unit: 'adet', group: 'gold', decimals: 0 },
  { code: 'YIA', label: '22 ayar bilezik (gram)', short: '22 ayar', unit: 'gr', group: 'gold', decimals: 3 },
  { code: '18AYARALTIN', label: '18 ayar altın (gram)', short: '18 ayar', unit: 'gr', group: 'gold', decimals: 3 },
  { code: '14AYARALTIN', label: '14 ayar altın (gram)', short: '14 ayar', unit: 'gr', group: 'gold', decimals: 3 },
  { code: 'HAS', label: 'Has altın (gram)', short: 'Has altın', unit: 'gr', group: 'gold', decimals: 3 },
  { code: 'GUMUS', label: 'Gram gümüş', short: 'Gümüş', unit: 'gr', group: 'other', decimals: 3 },
  { code: 'USD', label: 'Amerikan doları', short: 'Dolar', unit: 'currency', group: 'currency', symbol: '$', decimals: 2 },
  { code: 'EUR', label: 'Euro', short: 'Euro', unit: 'currency', group: 'currency', symbol: '€', decimals: 2 },
  { code: 'GBP', label: 'İngiliz sterlini', short: 'Sterlin', unit: 'currency', group: 'currency', symbol: '£', decimals: 2 },
  { code: 'CHF', label: 'İsviçre frangı', short: 'Frank', unit: 'currency', group: 'currency', symbol: 'CHF ', decimals: 2 },
  { code: 'CAD', label: 'Kanada doları', short: 'Kanada $', unit: 'currency', group: 'currency', symbol: 'C$', decimals: 2 },
  { code: 'AUD', label: 'Avustralya doları', short: 'Avustralya $', unit: 'currency', group: 'currency', symbol: 'A$', decimals: 2 },
  { code: 'SAR', label: 'Suudi riyali', short: 'Riyal', unit: 'currency', group: 'currency', symbol: 'SAR ', decimals: 2 },
  { code: 'AED', label: 'BAE dirhemi', short: 'Dirhem', unit: 'currency', group: 'currency', symbol: 'AED ', decimals: 2 },
  { code: 'RUB', label: 'Rus rublesi', short: 'Ruble', unit: 'currency', group: 'currency', symbol: '₽', decimals: 2 },
];

const ASSET_BY_CODE = new Map(WALLET_ASSETS.map((asset) => [asset.code, asset]));

/** Known asset, or a neutral stand-in for a code added by a newer app version (never dropped). */
export const getWalletAsset = (code: string): WalletAsset =>
  ASSET_BY_CODE.get(code) || { code, label: code, short: code, unit: 'adet', group: 'other', decimals: 3 };

/** Prices shown in the "Piyasa" list, in this order. */
export const MARKET_WATCH_CODES = ['GRA', 'CEYREKALTIN', 'YARIMALTIN', 'TAMALTIN', 'CUMHURIYETALTINI', 'ATAALTIN', 'YIA', 'GUMUS', 'USD', 'EUR', 'GBP', 'CHF'];

/* ---------------- Market rates ---------------- */

export type MarketPrice = { buying: number; selling: number; change: number | null };

export type MarketRates = {
  rates: Record<string, MarketPrice>;
  /** Feed time ("YYYY-MM-DD HH:mm:ss", Turkey time) when known. */
  updatedAt: string | null;
  source: 'truncgil' | 'tcmb';
  /** When this device received it (ISO). */
  fetchedAt: string;
  /** The worker could not reach the feed and served its last copy. */
  stale?: boolean;
};

const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** Validates a worker payload or a cached copy; null when unusable. */
export const normalizeMarketRates = (raw: unknown): MarketRates | null => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const rawRates = value.rates && typeof value.rates === 'object' ? (value.rates as Record<string, unknown>) : null;
  if (!rawRates) return null;
  const rates: Record<string, MarketPrice> = {};
  Object.entries(rawRates).forEach(([code, entry]) => {
    if (!entry || typeof entry !== 'object') return;
    const price = entry as Record<string, unknown>;
    const buying = positive(price.buying);
    const selling = positive(price.selling);
    if (!buying && !selling) return;
    const change = typeof price.change === 'number' && Number.isFinite(price.change) ? price.change : null;
    rates[code] = { buying: (buying ?? selling) as number, selling: (selling ?? buying) as number, change };
  });
  if (!Object.keys(rates).length) return null;
  const fetchedAt = typeof value.fetchedAt === 'string' && !Number.isNaN(Date.parse(value.fetchedAt)) ? value.fetchedAt : new Date().toISOString();
  return {
    rates,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
    source: value.source === 'tcmb' ? 'tcmb' : 'truncgil',
    fetchedAt,
    stale: value.stale === true ? true : undefined,
  };
};

/** Rates older than this are refreshed automatically when the page opens. */
export const MARKET_RATES_MAX_AGE_MS = 5 * 60 * 1000;

export const isMarketRatesStale = (rates: MarketRates | null, nowMs: number) => {
  if (!rates) return true;
  const fetched = Date.parse(rates.fetchedAt);
  return !Number.isFinite(fetched) || nowMs - fetched >= MARKET_RATES_MAX_AGE_MS;
};

/* ---------------- Holdings ---------------- */

export type WalletLot = {
  id: string;
  asset: string;
  amount: number;
  /** TL paid per unit (gram / piece / currency unit); without it profit is not calculated. */
  unitCost?: number;
  /** Purchase date, YYYY-MM-DD. */
  date?: string;
  note?: string;
  createdAt: number;
};

export type WalletState = { lots: WalletLot[] };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AMOUNT = 1e9;
const MAX_UNIT_COST = 1e9;

export const createLotId = () => `lot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** One stored lot, unknown fields kept; null when it has no asset or no positive amount. */
export const normalizeWalletLot = (raw: unknown, index: number): WalletLot | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const asset = typeof item.asset === 'string' ? item.asset.trim() : '';
  const amount = positive(item.amount);
  if (!asset || amount === null || amount > MAX_AMOUNT) return null;
  const lot: WalletLot & Record<string, unknown> = {
    ...item,
    id: typeof item.id === 'string' && item.id ? item.id : `lot-legacy-${index}-${asset}`,
    asset,
    amount,
    createdAt: positive(item.createdAt) ?? 0,
  };
  const unitCost = positive(item.unitCost);
  if (unitCost !== null && unitCost <= MAX_UNIT_COST) lot.unitCost = unitCost;
  else delete lot.unitCost;
  if (typeof item.date === 'string' && ISO_DATE.test(item.date)) lot.date = item.date;
  else delete lot.date;
  const note = typeof item.note === 'string' ? item.note.trim().slice(0, 200) : '';
  if (note) lot.note = note;
  else delete lot.note;
  return lot;
};

/** Defensive parse of '@Wallet:holdings'; unknown top-level fields are kept. */
export const normalizeWallet = (raw: unknown): WalletState => {
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawLots = Array.isArray(base.lots) ? base.lots : [];
  const lots = rawLots.map((lot, index) => normalizeWalletLot(lot, index)).filter((lot): lot is WalletLot => lot !== null);
  return { ...base, lots } as WalletState;
};

/* ---------------- Summaries ---------------- */

export type HoldingSummary = {
  asset: WalletAsset;
  amount: number;
  lots: WalletLot[];
  price: MarketPrice | null;
  /** amount × buying price; null without a price. */
  value: number | null;
  /** Total paid for the lots that have a unit cost. */
  cost: number;
  /** Amount covered by lots with a unit cost. */
  costedAmount: number;
  profit: number | null;
  profitPercent: number | null;
  /** Value change since the previous close (from the feed's daily %). */
  dayChange: number | null;
};

const dayChangeOf = (value: number | null, changePercent: number | null) =>
  value === null || changePercent === null || changePercent <= -100 ? null : value - value / (1 + changePercent / 100);

export const summarizeHolding = (asset: WalletAsset, lots: WalletLot[], price: MarketPrice | null): HoldingSummary => {
  const amount = lots.reduce((sum, lot) => sum + lot.amount, 0);
  const costed = lots.filter((lot) => lot.unitCost !== undefined);
  const costedAmount = costed.reduce((sum, lot) => sum + lot.amount, 0);
  const cost = costed.reduce((sum, lot) => sum + lot.amount * (lot.unitCost as number), 0);
  const value = price ? amount * price.buying : null;
  const profit = price && costed.length ? costedAmount * price.buying - cost : null;
  return {
    asset,
    amount,
    lots,
    price,
    value,
    cost,
    costedAmount,
    profit,
    profitPercent: profit !== null && cost > 0 ? (profit / cost) * 100 : null,
    dayChange: dayChangeOf(value, price?.change ?? null),
  };
};

export type WalletSummary = {
  holdings: HoldingSummary[];
  totalValue: number;
  /** Holdings without a current price (not in totalValue). */
  unpricedCount: number;
  totalCost: number;
  totalProfit: number | null;
  profitPercent: number | null;
  dayChange: number | null;
  valueByGroup: Record<WalletAssetGroup, number>;
};

export const summarizeWallet = (state: WalletState, rates: MarketRates | null): WalletSummary => {
  const byAsset = new Map<string, WalletLot[]>();
  state.lots.forEach((lot) => {
    const list = byAsset.get(lot.asset);
    if (list) list.push(lot);
    else byAsset.set(lot.asset, [lot]);
  });
  const holdings = Array.from(byAsset.entries()).map(([code, lots]) =>
    summarizeHolding(getWalletAsset(code), lots, rates?.rates[code] ?? null),
  );
  // Biggest value first; unpriced holdings keep the catalog order at the end.
  const order = (code: string) => {
    const index = WALLET_ASSETS.findIndex((asset) => asset.code === code);
    return index < 0 ? WALLET_ASSETS.length : index;
  };
  holdings.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || order(a.asset.code) - order(b.asset.code));

  const valueByGroup: Record<WalletAssetGroup, number> = { gold: 0, currency: 0, other: 0 };
  let totalValue = 0;
  let unpricedCount = 0;
  let totalCost = 0;
  let profitSum = 0;
  let profitCost = 0;
  let hasProfit = false;
  let dayChange = 0;
  let hasDayChange = false;
  holdings.forEach((holding) => {
    if (holding.value === null) {
      unpricedCount += 1;
    } else {
      totalValue += holding.value;
      valueByGroup[holding.asset.group] += holding.value;
    }
    totalCost += holding.cost;
    if (holding.profit !== null) {
      hasProfit = true;
      profitSum += holding.profit;
      profitCost += holding.cost;
    }
    if (holding.dayChange !== null) {
      hasDayChange = true;
      dayChange += holding.dayChange;
    }
  });
  return {
    holdings,
    totalValue,
    unpricedCount,
    totalCost,
    totalProfit: hasProfit ? profitSum : null,
    profitPercent: hasProfit && profitCost > 0 ? (profitSum / profitCost) * 100 : null,
    dayChange: hasDayChange ? dayChange : null,
    valueByGroup,
  };
};

/* ---------------- Converter ---------------- */

/** TL you get for `amount` of an asset (dealer buys at `buying`). */
export const assetToTry = (amount: number, price: MarketPrice) => amount * price.buying;

/** Units of an asset you can buy with `tl` (dealer sells at `selling`). */
export const tryToAsset = (tl: number, price: MarketPrice) => (price.selling > 0 ? tl / price.selling : 0);

/** Rounds an entered amount to the asset's precision (pieces are whole). */
export const roundAssetAmount = (asset: WalletAsset, amount: number) => {
  const factor = Math.pow(10, asset.decimals);
  return Math.round(amount * factor) / factor;
};

export const unitLabel = (asset: WalletAsset) => (asset.unit === 'gr' ? 'gr' : asset.unit === 'adet' ? 'adet' : asset.code);

/* ---------------- Formatting (no Intl: same output on web and mobile) ---------------- */

/** Turkish separators, trailing zeros dropped down to `minDecimals`: 1234.5 → "1.234,5". */
export const formatTrNumber = (value: number, maxDecimals = 2, minDecimals = 0) => {
  if (!Number.isFinite(value)) return '--';
  const factor = Math.pow(10, maxDecimals);
  const rounded = Math.round(Math.abs(value) * factor + 1e-7) / factor;
  let [intPart, fracPart = ''] = rounded.toFixed(maxDecimals).split('.');
  while (fracPart.length > minDecimals && fracPart.endsWith('0')) fracPart = fracPart.slice(0, -1);
  intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const negative = value < 0 && rounded !== 0;
  return `${negative ? '-' : ''}${intPart}${fracPart ? `,${fracPart}` : ''}`;
};

/** "3 adet", "12,5 gr", "$1.250". */
export const formatAssetAmount = (asset: WalletAsset, amount: number) =>
  asset.unit === 'currency'
    ? `${asset.symbol || `${asset.code} `}${formatTrNumber(amount, 2)}`
    : `${formatTrNumber(amount, asset.decimals)} ${asset.unit === 'gr' ? 'gr' : 'adet'}`;

/** Unit price in TL; small prices (ruble) keep 4 decimals. "₺10.574,88". */
export const formatUnitPrice = (value: number) => `₺${formatTrNumber(value, value < 10 ? 4 : 2, 2)}`;

/** "+%1,25" / "-%0,40" / "%0". */
export const formatChangePercent = (value: number) => `${value > 0 ? '+' : value < 0 ? '-' : ''}%${formatTrNumber(Math.abs(value), 2)}`;

/** Today as YYYY-MM-DD (device time). */
export const todayIso = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** "19.10.2026" from YYYY-MM-DD; '' when invalid. */
export const formatIsoDateShort = (iso?: string) => {
  if (!iso || !ISO_DATE.test(iso)) return '';
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
};

/** "19.10.2026 15:04" from the feed time; '' when unknown. */
export const formatFeedTime = (value: string | null) => {
  if (!value) return '';
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}` : '';
};
