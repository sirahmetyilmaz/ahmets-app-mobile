/*
 * Altın & Döviz cüzdanı — pure model shared by web and mobile. KEEP IDENTICAL:
 *   web:    ahmet-web/src/pages/wallet/walletCore.ts
 *   mobile: recto/components/screens/wallet/walletCore.ts
 *
 * Synced storage key '@Wallet:holdings':
 *   { lots: WalletLot[], sales?: WalletSale[], history?: WalletHistoryPoint[], ...unknown fields kept }.
 * A lot is one purchase: { id, asset, amount, unitCost?, date?, note?, createdAt, ...unknown kept }.
 * A sale (bozdurma) is { id, asset, amount, unitPrice?, date?, note?, createdAt, ...unknown kept };
 * the amount held = bought lots − sales. Profit uses the moving average cost (see summarizeHolding).
 * history = one compact snapshot per day { date, value, cost? } for the value chart (max 730).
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
  source: 'altinkaynak' | 'harem' | 'truncgil' | 'tcmb';
  /** When this device received it (ISO). */
  fetchedAt: string;
  /** The worker could not reach the feed and served its last copy. */
  stale?: boolean;
};

/** Name of the feed the prices came from, shown on the page. */
export const marketSourceName = (source: MarketRates['source']): string => {
  if (source === 'altinkaynak') return 'Altınkaynak';
  if (source === 'harem') return 'Harem Altın';
  return source === 'tcmb' ? 'TCMB' : 'Truncgil';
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
    source: value.source === 'tcmb' || value.source === 'altinkaynak' || value.source === 'harem' ? value.source : 'truncgil',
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

/** One sale (bozdurma) of part of a holding. */
export type WalletSale = {
  id: string;
  asset: string;
  amount: number;
  /** TL received per unit; without it the realized profit is not calculated. */
  unitPrice?: number;
  /** Sale date, YYYY-MM-DD. */
  date?: string;
  note?: string;
  createdAt: number;
};

/** Daily value snapshot for the chart. */
export type WalletHistoryPoint = {
  date: string;
  /** Total value (TL, buy-back prices) that day. */
  value: number;
  /** Remaining cost basis that day (when known). */
  cost?: number;
};

export type WalletState = { lots: WalletLot[]; sales: WalletSale[]; history: WalletHistoryPoint[] };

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

export const createSaleId = () => `sale-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** One stored sale, unknown fields kept; null when it has no asset or no positive amount. */
export const normalizeWalletSale = (raw: unknown, index: number): WalletSale | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const asset = typeof item.asset === 'string' ? item.asset.trim() : '';
  const amount = positive(item.amount);
  if (!asset || amount === null || amount > MAX_AMOUNT) return null;
  const sale: WalletSale & Record<string, unknown> = {
    ...item,
    id: typeof item.id === 'string' && item.id ? item.id : `sale-legacy-${index}-${asset}`,
    asset,
    amount,
    createdAt: positive(item.createdAt) ?? 0,
  };
  const unitPrice = positive(item.unitPrice);
  if (unitPrice !== null && unitPrice <= MAX_UNIT_COST) sale.unitPrice = unitPrice;
  else delete sale.unitPrice;
  if (typeof item.date === 'string' && ISO_DATE.test(item.date)) sale.date = item.date;
  else delete sale.date;
  const note = typeof item.note === 'string' ? item.note.trim().slice(0, 200) : '';
  if (note) sale.note = note;
  else delete sale.note;
  return sale;
};

/** Max snapshots kept in '@Wallet:holdings'.history (about two years). */
export const WALLET_HISTORY_MAX = 730;

const finiteNonNegative = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/** One snapshot, unknown fields kept; null without a valid date and value. */
export const normalizeHistoryPoint = (raw: unknown): WalletHistoryPoint | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const value = finiteNonNegative(item.value);
  if (typeof item.date !== 'string' || !ISO_DATE.test(item.date) || value === null) return null;
  const point: WalletHistoryPoint & Record<string, unknown> = { ...item, date: item.date, value };
  const cost = finiteNonNegative(item.cost);
  if (cost !== null) point.cost = cost;
  else delete point.cost;
  return point;
};

/** Union by date, oldest first; on the same date the `incoming` point wins. */
export const mergeWalletHistory = (base: WalletHistoryPoint[], incoming: WalletHistoryPoint[]): WalletHistoryPoint[] => {
  const byDate = new Map<string, WalletHistoryPoint>();
  base.forEach((point) => byDate.set(point.date, point));
  incoming.forEach((point) => byDate.set(point.date, point));
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
};

/** Defensive parse of '@Wallet:holdings'; unknown top-level fields are kept. */
export const normalizeWallet = (raw: unknown): WalletState => {
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawLots = Array.isArray(base.lots) ? base.lots : [];
  const lots = rawLots.map((lot, index) => normalizeWalletLot(lot, index)).filter((lot): lot is WalletLot => lot !== null);
  const rawSales = Array.isArray(base.sales) ? base.sales : [];
  const sales = rawSales.map((sale, index) => normalizeWalletSale(sale, index)).filter((sale): sale is WalletSale => sale !== null);
  const rawHistory = Array.isArray(base.history) ? base.history : [];
  const points = rawHistory.map(normalizeHistoryPoint).filter((point): point is WalletHistoryPoint => point !== null);
  return { ...base, lots, sales, history: mergeWalletHistory([], points) } as WalletState;
};

/* ---------------- Balances / sales validation ---------------- */

/** Tolerance for float sums of amounts (amounts have at most 3 decimals). */
const AMOUNT_EPSILON = 1e-6;

/** Bought − sold per asset (may be negative only for inconsistent synced data). */
export const assetBalances = (state: WalletState): Map<string, number> => {
  const balances = new Map<string, number>();
  state.lots.forEach((lot) => balances.set(lot.asset, (balances.get(lot.asset) || 0) + lot.amount));
  state.sales.forEach((sale) => balances.set(sale.asset, (balances.get(sale.asset) || 0) - sale.amount));
  return balances;
};

/** Amount of an asset currently held (never below 0). */
export const heldAmount = (state: WalletState, asset: string) => Math.max(0, assetBalances(state).get(asset) || 0);

/** Assets whose sales exceed their purchases. */
export const oversoldAssets = (state: WalletState): string[] =>
  Array.from(assetBalances(state).entries()).filter(([, balance]) => balance < -AMOUNT_EPSILON).map(([asset]) => asset);

/**
 * True when `next` sells more of some asset than it holds while `current` did not (a change that
 * would make an amount negative). Pre-existing inconsistencies never block unrelated edits.
 */
export const wouldOversell = (current: WalletState, next: WalletState) => {
  const before = assetBalances(current);
  return Array.from(assetBalances(next).entries()).some(
    ([asset, balance]) => balance < -AMOUNT_EPSILON && balance < (before.get(asset) || 0) - AMOUNT_EPSILON,
  );
};

/* ---------------- Summaries ---------------- */

/** A sale with its realized result (moving average cost at the time of the sale). */
export type SaleResult = {
  sale: WalletSale;
  /** amount × unitPrice; null without a unit price. */
  proceeds: number | null;
  /** Average unit cost of the costed amount held right before the sale; null when nothing was costed. */
  avgCost: number | null;
  /** Cost basis removed by this sale (costed part only). */
  costBasis: number;
  /** Realized profit of the costed part; null without a unit price or without any cost. */
  profit: number | null;
  profitPercent: number | null;
  /** Part of the sale had no purchase cost (or no matching purchase): profit covers only the rest. */
  partial: boolean;
};

export type HoldingSummary = {
  asset: WalletAsset;
  /** Amount held now: bought − sold (never below 0). */
  amount: number;
  boughtAmount: number;
  soldAmount: number;
  lots: WalletLot[];
  sales: WalletSale[];
  /** Same order as the sales were applied (oldest first). */
  saleResults: SaleResult[];
  price: MarketPrice | null;
  /** amount × buying price; null without a price. */
  value: number | null;
  /** Remaining cost basis of the amount held (costed part). */
  cost: number;
  /** Held amount covered by a purchase cost. */
  costedAmount: number;
  /** Average unit cost of the costed amount held; null when none. */
  avgCost: number | null;
  /** Unrealized profit of the costed amount held. */
  profit: number | null;
  profitPercent: number | null;
  /** Sum of the realized sale profits; null when no sale has one. */
  realizedProfit: number | null;
  /** Value change since the previous close (from the feed's daily %). */
  dayChange: number | null;
};

const dayChangeOf = (value: number | null, changePercent: number | null) =>
  value === null || changePercent === null || changePercent <= -100 ? null : value - value / (1 + changePercent / 100);

const clampTiny = (value: number) => (Math.abs(value) < AMOUNT_EPSILON ? 0 : value);

type CostPool = { costedQty: number; costedCost: number; uncostedQty: number };

/**
 * Moving average cost. Purchases are applied in date order (undated first); a sale is applied after
 * every purchase dated on or before it (undated sales last). When a (back-dated) sale needs more
 * than is held at that point, the next purchases are pulled in first. A sale takes the costed and
 * uncosted amounts proportionally and removes `amount × average cost` from the cost basis.
 */
export const applyWalletLedger = (lots: WalletLot[], sales: WalletSale[]) => {
  const buys = [...lots].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.createdAt - b.createdAt);
  const sells = [...sales].sort((a, b) => (a.date || '￿').localeCompare(b.date || '￿') || a.createdAt - b.createdAt);
  const pool: CostPool = { costedQty: 0, costedCost: 0, uncostedQty: 0 };
  let next = 0;
  const addBuy = (lot: WalletLot) => {
    if (lot.unitCost !== undefined) {
      pool.costedQty += lot.amount;
      pool.costedCost += lot.amount * lot.unitCost;
    } else {
      pool.uncostedQty += lot.amount;
    }
  };
  const results: SaleResult[] = sells.map((sale) => {
    const saleDate = sale.date || '￿';
    while (next < buys.length && (buys[next].date || '') <= saleDate) addBuy(buys[next++]);
    while (next < buys.length && pool.costedQty + pool.uncostedQty < sale.amount - AMOUNT_EPSILON) addBuy(buys[next++]);
    const available = pool.costedQty + pool.uncostedQty;
    const matched = Math.min(sale.amount, Math.max(0, available));
    const fromCosted = available > 0 ? matched * (pool.costedQty / available) : 0;
    const avgCost = pool.costedQty > AMOUNT_EPSILON ? pool.costedCost / pool.costedQty : null;
    const costBasis = avgCost !== null ? fromCosted * avgCost : 0;
    const profit = sale.unitPrice !== undefined && avgCost !== null && fromCosted > AMOUNT_EPSILON ? fromCosted * sale.unitPrice - costBasis : null;
    pool.costedQty = clampTiny(pool.costedQty - fromCosted);
    pool.costedCost = pool.costedQty === 0 ? 0 : Math.max(0, pool.costedCost - costBasis);
    pool.uncostedQty = clampTiny(pool.uncostedQty - (matched - fromCosted));
    return {
      sale,
      proceeds: sale.unitPrice !== undefined ? sale.amount * sale.unitPrice : null,
      avgCost,
      costBasis,
      profit,
      profitPercent: profit !== null && costBasis > 0 ? (profit / costBasis) * 100 : null,
      partial: profit !== null && fromCosted < sale.amount - AMOUNT_EPSILON,
    };
  });
  while (next < buys.length) addBuy(buys[next++]);
  return { results, costedQty: pool.costedQty, costedCost: pool.costedCost, uncostedQty: pool.uncostedQty };
};

export const summarizeHolding = (asset: WalletAsset, lots: WalletLot[], price: MarketPrice | null, sales: WalletSale[] = []): HoldingSummary => {
  const boughtAmount = lots.reduce((sum, lot) => sum + lot.amount, 0);
  const soldAmount = sales.reduce((sum, sale) => sum + sale.amount, 0);
  const amount = Math.max(0, clampTiny(boughtAmount - soldAmount));
  const ledger = applyWalletLedger(lots, sales);
  const costedAmount = Math.min(ledger.costedQty, amount);
  const cost = costedAmount > 0 ? ledger.costedCost * (costedAmount / ledger.costedQty) : 0;
  const value = price ? amount * price.buying : null;
  const profit = price && costedAmount > 0 ? costedAmount * price.buying - cost : null;
  const realized = ledger.results.filter((result) => result.profit !== null);
  return {
    asset,
    amount,
    boughtAmount,
    soldAmount,
    lots,
    sales,
    saleResults: ledger.results,
    price,
    value,
    cost,
    costedAmount,
    avgCost: costedAmount > 0 ? cost / costedAmount : null,
    profit,
    profitPercent: profit !== null && cost > 0 ? (profit / cost) * 100 : null,
    realizedProfit: realized.length ? realized.reduce((sum, result) => sum + (result.profit as number), 0) : null,
    dayChange: dayChangeOf(value, price?.change ?? null),
  };
};

/**
 * Expected realized profit of selling `amount` now at `unitPrice` (current average cost, costed
 * share only); null when the holding has no cost.
 */
export const previewSaleProfit = (holding: HoldingSummary, amount: number, unitPrice: number) => {
  if (holding.avgCost === null || holding.amount <= 0 || !(amount > 0) || !(unitPrice > 0)) return null;
  const costedPart = Math.min(amount, holding.amount) * (holding.costedAmount / holding.amount);
  return costedPart * (unitPrice - holding.avgCost);
};

export type WalletSummary = {
  holdings: HoldingSummary[];
  totalValue: number;
  /** Holdings with an amount but without a current price (not in totalValue). */
  unpricedCount: number;
  /** Holdings with an amount left. */
  heldCount: number;
  totalCost: number;
  /** Unrealized profit (amounts held). */
  totalProfit: number | null;
  profitPercent: number | null;
  /** Realized profit of all sales with a price and a cost. */
  realizedProfit: number | null;
  salesCount: number;
  dayChange: number | null;
  valueByGroup: Record<WalletAssetGroup, number>;
};

export const summarizeWallet = (state: WalletState, rates: MarketRates | null): WalletSummary => {
  const byAsset = new Map<string, { lots: WalletLot[]; sales: WalletSale[] }>();
  const entry = (code: string) => {
    let found = byAsset.get(code);
    if (!found) {
      found = { lots: [], sales: [] };
      byAsset.set(code, found);
    }
    return found;
  };
  state.lots.forEach((lot) => entry(lot.asset).lots.push(lot));
  (state.sales || []).forEach((sale) => entry(sale.asset).sales.push(sale));
  const holdings = Array.from(byAsset.entries()).map(([code, group]) =>
    summarizeHolding(getWalletAsset(code), group.lots, rates?.rates[code] ?? null, group.sales),
  );
  // Biggest value first; unpriced holdings keep the catalog order at the end.
  const order = (code: string) => {
    const index = WALLET_ASSETS.findIndex((asset) => asset.code === code);
    return index < 0 ? WALLET_ASSETS.length : index;
  };
  // Sold-out holdings (kept for their sales list) go last.
  holdings.sort((a, b) =>
    Number(b.amount > 0) - Number(a.amount > 0) || (b.value ?? -1) - (a.value ?? -1) || order(a.asset.code) - order(b.asset.code));

  const valueByGroup: Record<WalletAssetGroup, number> = { gold: 0, currency: 0, other: 0 };
  let totalValue = 0;
  let unpricedCount = 0;
  let heldCount = 0;
  let totalCost = 0;
  let profitSum = 0;
  let profitCost = 0;
  let hasProfit = false;
  let realizedSum = 0;
  let hasRealized = false;
  let salesCount = 0;
  let dayChange = 0;
  let hasDayChange = false;
  holdings.forEach((holding) => {
    salesCount += holding.sales.length;
    if (holding.realizedProfit !== null) {
      hasRealized = true;
      realizedSum += holding.realizedProfit;
    }
    if (holding.amount <= 0) return;
    heldCount += 1;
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
    heldCount,
    totalCost,
    totalProfit: hasProfit ? profitSum : null,
    profitPercent: hasProfit && profitCost > 0 ? (profitSum / profitCost) * 100 : null,
    realizedProfit: hasRealized ? realizedSum : null,
    salesCount,
    dayChange: hasDayChange ? dayChange : null,
    valueByGroup,
  };
};

/* ---------------- Value history (chart) ---------------- */

/** A snapshot is recorded only from prices fetched within this window (and not served stale). */
export const SNAPSHOT_MAX_RATE_AGE_MS = 60 * 60 * 1000;

/**
 * The snapshot to record today, or null when none should be written: already recorded today,
 * prices missing / stale / older than an hour, nothing held, or some holding has no price (a
 * partial total would show a false dip).
 */
export const snapshotForToday = (state: WalletState, rates: MarketRates | null, now: Date): WalletHistoryPoint | null => {
  if (!rates || rates.stale) return null;
  const fetched = Date.parse(rates.fetchedAt);
  const age = now.getTime() - fetched;
  if (!Number.isFinite(fetched) || age < -5 * 60 * 1000 || age >= SNAPSHOT_MAX_RATE_AGE_MS) return null;
  const date = todayIso(now);
  if ((state.history || []).some((point) => point.date === date)) return null;
  const summary = summarizeWallet(state, rates);
  if (summary.heldCount === 0 || summary.unpricedCount > 0 || !(summary.totalValue > 0)) return null;
  const point: WalletHistoryPoint = { date, value: Math.round(summary.totalValue * 100) / 100 };
  if (summary.totalCost > 0) point.cost = Math.round(summary.totalCost * 100) / 100;
  return point;
};

/** State with today's snapshot merged in (same object when nothing is recorded). Keeps the newest 730. */
export const recordWalletSnapshot = (state: WalletState, rates: MarketRates | null, now: Date): WalletState => {
  const point = snapshotForToday(state, rates, now);
  if (!point) return state;
  const history = mergeWalletHistory(state.history || [], [point]);
  return { ...state, history: history.length > WALLET_HISTORY_MAX ? history.slice(history.length - WALLET_HISTORY_MAX) : history };
};

export type HistoryRange = '1M' | '3M' | '1Y' | 'ALL';

export const HISTORY_RANGES: { key: HistoryRange; label: string; months: number | null }[] = [
  { key: '1M', label: '1A', months: 1 },
  { key: '3M', label: '3A', months: 3 },
  { key: '1Y', label: '1Y', months: 12 },
  { key: 'ALL', label: 'Tümü', months: null },
];

/** YYYY-MM-DD `months` before `iso` (day clamped to the month's length). */
export const shiftIsoMonths = (iso: string, months: number) => {
  const [year, month, day] = iso.split('-').map(Number);
  const total = year * 12 + (month - 1) - months;
  const y = Math.floor(total / 12);
  const m = total - y * 12 + 1;
  const lastDay = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
};

/** Points of the range ending `today`, oldest first. */
export const historyInRange = (history: WalletHistoryPoint[], range: HistoryRange, today: string) => {
  const def = HISTORY_RANGES.find((item) => item.key === range);
  const from = def && def.months !== null ? shiftIsoMonths(today, def.months) : '';
  return history.filter((point) => point.date >= from && point.date <= today);
};

export type HistoryStats = { first: WalletHistoryPoint; last: WalletHistoryPoint; min: WalletHistoryPoint; max: WalletHistoryPoint; change: number; changePercent: number | null };

export const historyStats = (points: WalletHistoryPoint[]): HistoryStats | null => {
  if (!points.length) return null;
  let min = points[0];
  let max = points[0];
  points.forEach((point) => {
    if (point.value < min.value) min = point;
    if (point.value > max.value) max = point;
  });
  const first = points[0];
  const last = points[points.length - 1];
  const change = last.value - first.value;
  return { first, last, min, max, change, changePercent: first.value > 0 ? (change / first.value) * 100 : null };
};

export type ChartGeometry = { line: string; area: string; xs: number[]; ys: number[] };

/** SVG paths for a value line/area chart in a `width × height` box (`pad` keeps the stroke inside). */
export const historyChartGeometry = (points: WalletHistoryPoint[], width: number, height: number, pad = 4): ChartGeometry => {
  if (!points.length || width <= 0 || height <= 0) return { line: '', area: '', xs: [], ys: [] };
  const values = points.map((point) => point.value);
  let low = Math.min(...values);
  let high = Math.max(...values);
  if (high - low < 1e-9) {
    // Flat line in the middle.
    low -= 1;
    high += 1;
  }
  const innerH = height - pad * 2;
  const xs = points.map((_, index) => (points.length === 1 ? width / 2 : (index / (points.length - 1)) * width));
  const ys = values.map((value) => pad + innerH - ((value - low) / (high - low)) * innerH);
  const r = (value: number) => Math.round(value * 100) / 100;
  const line = xs.map((x, index) => `${index ? 'L' : 'M'}${r(x)},${r(ys[index])}`).join(' ');
  const area = `${line} L${r(xs[xs.length - 1])},${height} L${r(xs[0])},${height} Z`;
  return { line, area, xs, ys };
};

/** Index of the point closest to `x` (chart coordinates). */
export const nearestPointIndex = (xs: number[], x: number) => {
  let best = 0;
  xs.forEach((value, index) => {
    if (Math.abs(value - x) < Math.abs(xs[best] - x)) best = index;
  });
  return best;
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
