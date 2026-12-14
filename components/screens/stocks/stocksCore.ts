/*
 * Borsa (BIST + ABD) — pure model shared by web and mobile. KEEP IDENTICAL:
 *   web:    ahmet-web/src/pages/stocks/stocksCore.ts
 *   mobile: recto/components/screens/stocks/stocksCore.ts
 *
 * Synced storage key '@Stocks:state':
 *   { watchlist: string[], lots: WalletLot[], sales: WalletSale[], history: WalletHistoryPoint[],
 *     names: Record<symbol, name>, ...unknown fields kept }.
 * Symbols are Yahoo symbols: BIST stocks end with ".IS" (THYAO.IS), US ones are plain (AAPL, BRK-B).
 * A lot / sale uses the wallet shapes: `asset` = symbol, `amount` = shares, `unitCost` / `unitPrice`
 * in the stock's own currency (TL for BIST, $ for US). Profit uses the moving average cost.
 * history = one snapshot per day of the whole portfolio in TL (US positions at that day's USD/TRY).
 * Prices come from the worker ('/stocks/quotes', '/stocks/chart', '/stocks/profile', '/stocks/search').
 */
import {
  applyWalletLedger,
  formatTrNumber,
  mergeWalletHistory,
  normalizeHistoryPoint,
  normalizeWalletLot,
  normalizeWalletSale,
  todayIso,
  WALLET_HISTORY_MAX,
  type WalletHistoryPoint,
  type WalletLot,
  type WalletSale,
} from '../wallet/walletCore';

export const STOCKS_KEY = '@Stocks:state';
export const USDTRY_SYMBOL = 'USDTRY=X';

export type StockMarket = 'TR' | 'US';

const SYMBOL_PATTERN = /^\^?[A-Z0-9][A-Z0-9.=-]{0,19}$/;
const WATCHLIST_MAX = 60;
const NAMES_MAX = 300;

/* ---------------- Symbols ---------------- */

/** Upper-cased, trimmed symbol; '' when not a valid symbol. A bare BIST code is not guessed here. */
export const normalizeSymbol = (raw: unknown): string => {
  const symbol = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return SYMBOL_PATTERN.test(symbol) ? symbol : '';
};

export const marketOf = (symbol: string): StockMarket => (symbol.endsWith('.IS') ? 'TR' : 'US');

export const currencyOf = (symbol: string): 'TRY' | 'USD' => (marketOf(symbol) === 'TR' ? 'TRY' : 'USD');

/** "THYAO.IS" → "THYAO", indices by their short name, US tickers unchanged. */
export const displaySymbol = (symbol: string) => {
  const index = MARKET_INDICES.find((item) => item.symbol === symbol);
  if (index) return index.short;
  return symbol.endsWith('.IS') ? symbol.slice(0, -3) : symbol;
};

/* ---------------- Catalog ---------------- */

export type MarketIndex = { symbol: string; name: string; short: string; description: string; kind: 'index' | 'fx' };

export const MARKET_INDICES: MarketIndex[] = [
  { symbol: 'XU100.IS', name: 'BIST 100', short: 'BIST 100', description: "Borsa İstanbul'un en büyük 100 şirketi; Türk borsasının genel gidişatı.", kind: 'index' },
  { symbol: 'XU030.IS', name: 'BIST 30', short: 'BIST 30', description: "Borsa İstanbul'un en büyük ve en çok işlem gören 30 şirketi.", kind: 'index' },
  { symbol: '^GSPC', name: 'S&P 500', short: 'S&P 500', description: "ABD'nin en büyük 500 şirketi; dünyada en çok takip edilen endeks.", kind: 'index' },
  { symbol: '^IXIC', name: 'Nasdaq Bileşik', short: 'Nasdaq', description: 'Ağırlıkla teknoloji şirketlerinin işlem gördüğü ABD borsası.', kind: 'index' },
  { symbol: '^DJI', name: 'Dow Jones', short: 'Dow Jones', description: "ABD'nin köklü 30 büyük şirketi; en eski borsa endekslerinden.", kind: 'index' },
  { symbol: USDTRY_SYMBOL, name: 'Dolar / TL', short: 'Dolar/TL', description: 'ABD hisselerinin TL karşılığı bu kurla hesaplanır.', kind: 'fx' },
];

export type CatalogStock = {
  symbol: string;
  name: string;
  sector: string;
  /** One-line plain-Turkish description. */
  description: string;
  /** Extra search words (Turkish names, brands). */
  keywords?: string;
  etf?: boolean;
};

export const BIST_CATALOG: CatalogStock[] = [
  { symbol: 'THYAO.IS', name: 'Türk Hava Yolları', sector: 'Ulaşım', description: 'Bayrak taşıyıcı havayolu; dünyada en çok ülkeye uçan şirketlerden.', keywords: 'thy turkish airlines ucak havayolu' },
  { symbol: 'PGSUS.IS', name: 'Pegasus', sector: 'Ulaşım', description: 'Düşük maliyetli havayolu şirketi.', keywords: 'pegasus hava yollari' },
  { symbol: 'ASELS.IS', name: 'Aselsan', sector: 'Savunma', description: 'Savunma elektroniği üreticisi; radar, haberleşme ve silah sistemleri.', keywords: 'aselsan savunma' },
  { symbol: 'BIMAS.IS', name: 'BİM', sector: 'Perakende', description: 'İndirim marketleri zinciri; Türkiye’nin en büyük perakendecilerinden.', keywords: 'bim market' },
  { symbol: 'MGROS.IS', name: 'Migros', sector: 'Perakende', description: 'Süpermarket zinciri (Migros, Macrocenter).', keywords: 'migros market macrocenter' },
  { symbol: 'KCHOL.IS', name: 'Koç Holding', sector: 'Holding', description: 'Otomotiv, enerji, beyaz eşya ve finansta şirketleri olan dev holding.', keywords: 'koc holding' },
  { symbol: 'SAHOL.IS', name: 'Sabancı Holding', sector: 'Holding', description: 'Banka, enerji, sanayi ve perakendede şirketleri olan holding.', keywords: 'sabanci holding' },
  { symbol: 'FROTO.IS', name: 'Ford Otosan', sector: 'Otomotiv', description: 'Koç–Ford ortaklığı; ticari araç üretimi ve ihracatı.', keywords: 'ford otosan otomotiv araba' },
  { symbol: 'TOASO.IS', name: 'Tofaş', sector: 'Otomotiv', description: 'Koç–Fiat (Stellantis) ortaklığı otomobil üreticisi.', keywords: 'tofas fiat otomotiv araba' },
  { symbol: 'ARCLK.IS', name: 'Arçelik', sector: 'Dayanıklı tüketim', description: 'Beyaz eşya üreticisi (Arçelik, Beko).', keywords: 'arcelik beko beyaz esya' },
  { symbol: 'TUPRS.IS', name: 'Tüpraş', sector: 'Enerji', description: 'Türkiye’nin en büyük petrol rafinerisi.', keywords: 'tupras petrol rafineri' },
  { symbol: 'EREGL.IS', name: 'Ereğli Demir Çelik', sector: 'Metal', description: 'Yassı çelik üreticisi (Erdemir).', keywords: 'eregli erdemir celik demir' },
  { symbol: 'KRDMD.IS', name: 'Kardemir', sector: 'Metal', description: 'Demir-çelik üreticisi.', keywords: 'kardemir celik demir' },
  { symbol: 'SISE.IS', name: 'Şişecam', sector: 'Sanayi', description: 'Cam ve kimyasal üreticisi; düz cam, cam ev eşyası, soda.', keywords: 'sisecam cam' },
  { symbol: 'TCELL.IS', name: 'Turkcell', sector: 'İletişim', description: 'Mobil operatör ve dijital hizmetler.', keywords: 'turkcell gsm operator' },
  { symbol: 'TTKOM.IS', name: 'Türk Telekom', sector: 'İletişim', description: 'Sabit hat, internet ve mobil operatör.', keywords: 'turk telekom internet' },
  { symbol: 'GARAN.IS', name: 'Garanti BBVA', sector: 'Banka', description: 'Türkiye’nin büyük özel bankalarından.', keywords: 'garanti bankasi bbva' },
  { symbol: 'AKBNK.IS', name: 'Akbank', sector: 'Banka', description: 'Sabancı grubunun bankası.', keywords: 'akbank banka' },
  { symbol: 'ISCTR.IS', name: 'İş Bankası', sector: 'Banka', description: 'Türkiye’nin en büyük özel bankası (C hissesi).', keywords: 'is bankasi isbank' },
  { symbol: 'YKBNK.IS', name: 'Yapı Kredi', sector: 'Banka', description: 'Koç grubunun bankası.', keywords: 'yapi kredi bankasi' },
  { symbol: 'ENKAI.IS', name: 'Enka İnşaat', sector: 'İnşaat', description: 'Yurt dışında büyük projeler yapan inşaat ve enerji şirketi.', keywords: 'enka insaat' },
  { symbol: 'EKGYO.IS', name: 'Emlak Konut GYO', sector: 'Gayrimenkul', description: 'Devlet destekli konut geliştirme şirketi.', keywords: 'emlak konut gyo ev' },
  { symbol: 'TAVHL.IS', name: 'TAV Havalimanları', sector: 'Ulaşım', description: 'Havalimanı işletmecisi.', keywords: 'tav havalimani' },
  { symbol: 'CCOLA.IS', name: 'Coca-Cola İçecek', sector: 'Gıda & içecek', description: 'Coca-Cola şişeleme ve dağıtımı (Türkiye ve çevre ülkeler).', keywords: 'coca cola icecek' },
  { symbol: 'AEFES.IS', name: 'Anadolu Efes', sector: 'Gıda & içecek', description: 'Bira ve meşrubat üreticisi.', keywords: 'anadolu efes bira' },
  { symbol: 'ULKER.IS', name: 'Ülker', sector: 'Gıda & içecek', description: 'Bisküvi, çikolata ve atıştırmalık üreticisi.', keywords: 'ulker biskuvi cikolata' },
  { symbol: 'PETKM.IS', name: 'Petkim', sector: 'Kimya', description: 'Petrokimya ürünleri üreticisi.', keywords: 'petkim petrokimya' },
  { symbol: 'SASA.IS', name: 'Sasa Polyester', sector: 'Kimya', description: 'Polyester elyaf ve kimyasal üreticisi.', keywords: 'sasa polyester' },
  { symbol: 'HEKTS.IS', name: 'Hektaş', sector: 'Kimya', description: 'Tarım ilacı ve gübre üreticisi.', keywords: 'hektas tarim' },
  { symbol: 'OYAKC.IS', name: 'Oyak Çimento', sector: 'İnşaat malzemesi', description: 'Türkiye’nin büyük çimento üreticilerinden.', keywords: 'oyak cimento' },
  { symbol: 'ASTOR.IS', name: 'Astor Enerji', sector: 'Enerji', description: 'Trafo ve enerji ekipmanı üreticisi.', keywords: 'astor enerji trafo' },
  { symbol: 'TRALT.IS', name: 'Türk Altın İşletmeleri', sector: 'Madencilik', description: 'Altın madenciliği (eski adıyla Koza Altın).', keywords: 'koza altin madencilik kozal' },
];

export const US_CATALOG: CatalogStock[] = [
  { symbol: 'AAPL', name: 'Apple', sector: 'Teknoloji', description: 'iPhone, Mac ve iPad üreticisi.', keywords: 'apple iphone' },
  { symbol: 'MSFT', name: 'Microsoft', sector: 'Teknoloji', description: 'Windows, Office, Azure bulut ve Xbox.', keywords: 'microsoft windows' },
  { symbol: 'NVDA', name: 'Nvidia', sector: 'Teknoloji', description: 'Ekran kartı ve yapay zekâ çipleri üreticisi.', keywords: 'nvidia ekran karti yapay zeka cip' },
  { symbol: 'GOOGL', name: 'Alphabet (Google)', sector: 'Teknoloji', description: 'Google arama, YouTube ve Android’in sahibi.', keywords: 'google alphabet youtube' },
  { symbol: 'AMZN', name: 'Amazon', sector: 'Perakende', description: 'İnternet alışverişi ve AWS bulut hizmetleri.', keywords: 'amazon aws' },
  { symbol: 'META', name: 'Meta', sector: 'Teknoloji', description: 'Facebook, Instagram ve WhatsApp’ın sahibi.', keywords: 'meta facebook instagram whatsapp' },
  { symbol: 'TSLA', name: 'Tesla', sector: 'Otomotiv', description: 'Elektrikli otomobil ve enerji depolama.', keywords: 'tesla elektrikli araba' },
  { symbol: 'AMD', name: 'AMD', sector: 'Teknoloji', description: 'İşlemci ve ekran kartı üreticisi.', keywords: 'amd islemci' },
  { symbol: 'NFLX', name: 'Netflix', sector: 'Medya', description: 'Dizi ve film yayın platformu.', keywords: 'netflix dizi film' },
  { symbol: 'BRK-B', name: 'Berkshire Hathaway', sector: 'Holding', description: 'Warren Buffett’ın yatırım şirketi.', keywords: 'berkshire buffett' },
  { symbol: 'JPM', name: 'JPMorgan Chase', sector: 'Banka', description: 'ABD’nin en büyük bankası.', keywords: 'jpmorgan banka' },
  { symbol: 'V', name: 'Visa', sector: 'Finans', description: 'Kartlı ödeme ağı.', keywords: 'visa kart odeme' },
  { symbol: 'MA', name: 'Mastercard', sector: 'Finans', description: 'Kartlı ödeme ağı.', keywords: 'mastercard kart odeme' },
  { symbol: 'KO', name: 'Coca-Cola', sector: 'Gıda & içecek', description: 'Meşrubat devi; düzenli temettüsüyle bilinir.', keywords: 'coca cola kola' },
  { symbol: 'PEP', name: 'PepsiCo', sector: 'Gıda & içecek', description: 'Pepsi, Lay’s, Doritos ve daha fazlası.', keywords: 'pepsi lays' },
  { symbol: 'MCD', name: "McDonald's", sector: 'Restoran', description: 'Dünyanın en büyük fast-food zinciri.', keywords: 'mcdonalds hamburger' },
  { symbol: 'NKE', name: 'Nike', sector: 'Giyim', description: 'Spor ayakkabı ve giyim markası.', keywords: 'nike ayakkabi' },
  { symbol: 'DIS', name: 'Disney', sector: 'Medya', description: 'Film stüdyoları, Disney+ ve eğlence parkları.', keywords: 'disney marvel' },
  { symbol: 'WMT', name: 'Walmart', sector: 'Perakende', description: 'ABD’nin en büyük süpermarket zinciri.', keywords: 'walmart market' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF', sector: 'Fon (ETF)', description: 'Tek hisseyle S&P 500’ün 500 şirketine birden yatırım.', keywords: 'sp500 etf fon endeks', etf: true },
  { symbol: 'QQQ', name: 'Invesco QQQ', sector: 'Fon (ETF)', description: 'Nasdaq’ın en büyük 100 şirketini (çoğu teknoloji) içeren fon.', keywords: 'nasdaq etf fon teknoloji', etf: true },
  { symbol: 'VT', name: 'Vanguard Total World', sector: 'Fon (ETF)', description: 'Dünyadaki binlerce şirkete birden yatırım yapan fon.', keywords: 'dunya etf fon vanguard', etf: true },
];

export const findCatalogStock = (symbol: string): CatalogStock | null =>
  BIST_CATALOG.find((item) => item.symbol === symbol) || US_CATALOG.find((item) => item.symbol === symbol) || null;

/** Lower-case, Turkish letters folded to ASCII ("Şişecam" → "sisecam"). */
export const foldSearchText = (text: string) =>
  text
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/[çğıöşü]/g, (ch) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[ch] || ch)
    .replace(/\s+/g, ' ')
    .trim();

export type StockSearchResult = { symbol: string; name: string; exchange: string | null; type: string | null };

/** Catalog matches for a query (code, name or keyword). */
export const searchCatalog = (query: string, limit = 8): StockSearchResult[] => {
  const q = foldSearchText(query);
  if (!q) return [];
  const scored: { item: CatalogStock; score: number }[] = [];
  [...BIST_CATALOG, ...US_CATALOG].forEach((item) => {
    const code = foldSearchText(displaySymbol(item.symbol));
    const name = foldSearchText(item.name);
    const words = foldSearchText(item.keywords || '');
    const score = code === q ? 0 : code.startsWith(q) ? 1 : name.startsWith(q) ? 2 : name.includes(q) ? 3 : words.includes(q) ? 4 : -1;
    if (score >= 0) scored.push({ item, score });
  });
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ item }) => ({ symbol: item.symbol, name: item.name, exchange: marketOf(item.symbol) === 'TR' ? 'Borsa İstanbul' : 'ABD', type: item.etf ? 'ETF' : 'EQUITY' }));
};

/** Catalog results first, then the server's (deduplicated). */
export const mergeSearchResults = (local: StockSearchResult[], remote: StockSearchResult[], limit = 12) => {
  const seen = new Set<string>();
  const out: StockSearchResult[] = [];
  [...local, ...remote].forEach((item) => {
    if (!seen.has(item.symbol) && out.length < limit) {
      seen.add(item.symbol);
      out.push(item);
    }
  });
  return out;
};

/* ---------------- Quotes ---------------- */

export type StockQuote = {
  symbol: string;
  name: string;
  currency: string | null;
  exchange: string | null;
  type: string | null;
  price: number;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  yearHigh: number | null;
  yearLow: number | null;
  volume: number | null;
  /** Epoch ms of the last trade (when known). */
  marketTime: number | null;
  marketState: 'open' | 'closed' | null;
  /** Today's intraday closes (for a sparkline), oldest first. */
  spark: number[];
  source: string;
};

export type StockQuotes = { quotes: Record<string, StockQuote>; missing: string[]; fetchedAt: string };

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown, max = 80): string | null => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

export const normalizeStockQuote = (raw: unknown): StockQuote | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const symbol = normalizeSymbol(item.symbol);
  const price = num(item.price);
  if (!symbol || price === null || price <= 0) return null;
  const previousClose = num(item.previousClose);
  const change = num(item.change) ?? (previousClose ? price - previousClose : null);
  const changePercent = num(item.changePercent) ?? (change !== null && previousClose ? (change / previousClose) * 100 : null);
  return {
    symbol,
    name: text(item.name) || symbol,
    currency: text(item.currency, 3),
    exchange: text(item.exchange),
    type: text(item.type, 20),
    price,
    previousClose: previousClose && previousClose > 0 ? previousClose : null,
    change,
    changePercent,
    dayHigh: num(item.dayHigh),
    dayLow: num(item.dayLow),
    yearHigh: num(item.yearHigh),
    yearLow: num(item.yearLow),
    volume: num(item.volume),
    marketTime: num(item.marketTime),
    marketState: item.marketState === 'open' || item.marketState === 'closed' ? item.marketState : null,
    spark: Array.isArray(item.spark) ? item.spark.map(num).filter((value): value is number => value !== null && value > 0).slice(-120) : [],
    source: text(item.source, 20) || 'yahoo',
  };
};

export const normalizeStockQuotes = (raw: unknown): StockQuotes | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const quotes: Record<string, StockQuote> = {};
  if (item.quotes && typeof item.quotes === 'object' && !Array.isArray(item.quotes)) {
    Object.values(item.quotes as Record<string, unknown>).forEach((value) => {
      const quote = normalizeStockQuote(value);
      if (quote) quotes[quote.symbol] = quote;
    });
  }
  const missing = Array.isArray(item.missing) ? item.missing.map(normalizeSymbol).filter(Boolean) : [];
  const fetchedAt = typeof item.fetchedAt === 'string' && Number.isFinite(Date.parse(item.fetchedAt)) ? item.fetchedAt : new Date(0).toISOString();
  return { quotes, missing, fetchedAt };
};

/** Newer quotes over older ones (symbols missing from `next` keep their previous quote). */
export const mergeStockQuotes = (previous: StockQuotes | null, next: StockQuotes): StockQuotes => ({
  quotes: { ...(previous?.quotes || {}), ...next.quotes },
  missing: next.missing.filter((symbol) => !previous?.quotes[symbol]),
  fetchedAt: next.fetchedAt,
});

export const QUOTES_MAX_AGE_MS = 60 * 1000;

export const usdTryOf = (quotes: StockQuotes | null): number | null => {
  const quote = quotes?.quotes[USDTRY_SYMBOL];
  return quote && quote.price > 0 ? quote.price : null;
};

/** Value in TL: TL prices as-is, $ prices at the USD/TRY rate (null without the rate). */
export const toTry = (amount: number, symbol: string, usdTry: number | null): number | null =>
  currencyOf(symbol) === 'TRY' ? amount : usdTry ? amount * usdTry : null;

/** 0–1 position of the price in a low–high range (null when unknown). */
export const rangePosition = (price: number, low: number | null, high: number | null): number | null => {
  if (low === null || high === null || !(high > low)) return null;
  return Math.min(1, Math.max(0, (price - low) / (high - low)));
};

/* ---------------- Charts ---------------- */

export type ChartRange = '1d' | '5d' | '1mo' | '3mo' | '1y' | '5y';

export const CHART_RANGES: { key: ChartRange; label: string }[] = [
  { key: '1d', label: '1G' },
  { key: '5d', label: '1H' },
  { key: '1mo', label: '1A' },
  { key: '3mo', label: '3A' },
  { key: '1y', label: '1Y' },
  { key: '5y', label: '5Y' },
];

export type StockDividend = { time: number; amount: number };

export type StockChart = {
  symbol: string;
  range: ChartRange;
  /** [epoch ms, close], oldest first. */
  points: [number, number][];
  /** Close before the first point (previous close for 1G); null when unknown. */
  basePrice: number | null;
  dividends: StockDividend[];
  quote: StockQuote | null;
  source: string;
  fetchedAt: string;
};

export const normalizeStockChart = (raw: unknown): StockChart | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const symbol = normalizeSymbol(item.symbol);
  const range = CHART_RANGES.find((entry) => entry.key === item.range)?.key;
  if (!symbol || !range || !Array.isArray(item.points)) return null;
  const points = item.points
    .map((point): [number, number] | null => {
      if (!Array.isArray(point)) return null;
      const time = num(point[0]);
      const close = num(point[1]);
      return time !== null && close !== null && close > 0 ? [time, close] : null;
    })
    .filter((point): point is [number, number] => point !== null);
  const dividends = Array.isArray(item.dividends)
    ? item.dividends
        .map((entry) => {
          const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
          const time = num(record.time);
          const amount = num(record.amount);
          return time !== null && amount !== null && amount > 0 ? { time, amount } : null;
        })
        .filter((entry): entry is StockDividend => entry !== null)
    : [];
  const basePrice = num(item.basePrice);
  return {
    symbol,
    range,
    points,
    basePrice: basePrice && basePrice > 0 ? basePrice : null,
    dividends,
    quote: normalizeStockQuote(item.quote),
    source: text(item.source, 20) || 'yahoo',
    fetchedAt: typeof item.fetchedAt === 'string' ? item.fetchedAt : new Date().toISOString(),
  };
};

/** Change over the chart: from the base price (or first point) to `lastPrice` (or the last point). */
export const chartChange = (chart: StockChart, lastPrice?: number | null) => {
  if (!chart.points.length) return null;
  const start = chart.range === '1d' && chart.basePrice ? chart.basePrice : chart.points[0][1];
  const end = lastPrice && lastPrice > 0 ? lastPrice : chart.points[chart.points.length - 1][1];
  const change = end - start;
  return { start, end, change, changePercent: start > 0 ? (change / start) * 100 : null };
};

/** Chart points as wallet history points (for historyChartGeometry). */
export const chartAsHistory = (points: [number, number][]): WalletHistoryPoint[] => points.map(([time, value]) => ({ date: String(time), value }));

/** Dividends paid in the last 12 months before `nowMs` (sum per share) and their count. */
export const trailingDividends = (dividends: StockDividend[], nowMs: number) => {
  const from = nowMs - 365 * 24 * 60 * 60 * 1000;
  const recent = dividends.filter((item) => item.time >= from && item.time <= nowMs);
  return { total: recent.reduce((sum, item) => sum + item.amount, 0), count: recent.length };
};

/* ---------------- Profile (US valuation figures) ---------------- */

export type StockProfile = {
  symbol: string;
  available: boolean;
  pe: number | null;
  eps: number | null;
  marketCap: string | null;
  dividendYield: number | null;
  beta: number | null;
};

export const normalizeStockProfile = (raw: unknown): StockProfile | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const symbol = normalizeSymbol(item.symbol);
  if (!symbol) return null;
  return {
    symbol,
    available: item.available === true,
    pe: num(item.pe),
    eps: num(item.eps),
    marketCap: text(item.marketCap, 20),
    dividendYield: num(item.dividendYield),
    beta: num(item.beta),
  };
};

/** "4.921T" → "4,92 trilyon $", "405.153B" → "405,15 milyar $". */
export const formatMarketCap = (value: string | null) => {
  if (!value) return '--';
  const match = value.match(/^([\d.]+)\s*([KMBT])?$/i);
  if (!match) return value;
  const amount = Number(match[1]);
  const unit = ({ K: 'bin', M: 'milyon', B: 'milyar', T: 'trilyon' } as Record<string, string>)[(match[2] || '').toUpperCase()] || '';
  return `${formatTrNumber(amount, 2)}${unit ? ` ${unit}` : ''} $`;
};

/* ---------------- Stored state ---------------- */

export type StocksState = {
  watchlist: string[];
  lots: WalletLot[];
  sales: WalletSale[];
  history: WalletHistoryPoint[];
  /** Display names learned from quotes / search, so lists read well offline. */
  names: Record<string, string>;
};

export const DEFAULT_WATCHLIST = ['THYAO.IS', 'ASELS.IS', 'BIMAS.IS', 'AAPL', 'NVDA', 'MSFT'];

const symbolList = (raw: unknown, max: number) => {
  const out: string[] = [];
  (Array.isArray(raw) ? raw : []).forEach((value) => {
    const symbol = normalizeSymbol(value);
    if (symbol && !out.includes(symbol) && out.length < max) out.push(symbol);
  });
  return out;
};

/** Defensive parse of '@Stocks:state'; unknown top-level fields are kept. */
export const normalizeStocks = (raw: unknown): StocksState => {
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const watchlist = Array.isArray(base.watchlist) ? symbolList(base.watchlist, WATCHLIST_MAX) : [...DEFAULT_WATCHLIST];
  const withSymbol = <T extends { asset: string }>(item: T | null): T | null => {
    if (!item) return null;
    const symbol = normalizeSymbol(item.asset);
    return symbol ? { ...item, asset: symbol } : null;
  };
  const lots = (Array.isArray(base.lots) ? base.lots : []).map((lot, index) => withSymbol(normalizeWalletLot(lot, index))).filter((lot): lot is WalletLot => lot !== null);
  const sales = (Array.isArray(base.sales) ? base.sales : []).map((sale, index) => withSymbol(normalizeWalletSale(sale, index))).filter((sale): sale is WalletSale => sale !== null);
  const points = (Array.isArray(base.history) ? base.history : []).map(normalizeHistoryPoint).filter((point): point is WalletHistoryPoint => point !== null);
  const names: Record<string, string> = {};
  if (base.names && typeof base.names === 'object' && !Array.isArray(base.names)) {
    Object.entries(base.names as Record<string, unknown>).slice(0, NAMES_MAX).forEach(([key, value]) => {
      const symbol = normalizeSymbol(key);
      const name = text(value);
      if (symbol && name) names[symbol] = name;
    });
  }
  return { ...base, watchlist, lots, sales, history: mergeWalletHistory([], points), names } as StocksState;
};

/** Best display name: catalog (Turkish) → learned name → symbol. */
export const stockName = (state: Pick<StocksState, 'names'> | null, symbol: string) =>
  MARKET_INDICES.find((item) => item.symbol === symbol)?.name || findCatalogStock(symbol)?.name || state?.names[symbol] || displaySymbol(symbol);

/** State with names learned from `entries` (same object when nothing new). */
export const rememberNames = (state: StocksState, entries: { symbol: string; name: string }[]): StocksState => {
  let names: Record<string, string> | null = null;
  entries.forEach(({ symbol, name }) => {
    if (!symbol || !name || name === symbol || findCatalogStock(symbol) || MARKET_INDICES.some((item) => item.symbol === symbol)) return;
    if (state.names[symbol] === name) return;
    if (!names) names = { ...state.names };
    names[symbol] = name.slice(0, 80);
  });
  return names ? { ...state, names } : state;
};

export const toggleWatch = (state: StocksState, symbol: string): StocksState => {
  if (state.watchlist.includes(symbol)) return { ...state, watchlist: state.watchlist.filter((item) => item !== symbol) };
  if (state.watchlist.length >= WATCHLIST_MAX) return state;
  return { ...state, watchlist: [...state.watchlist, symbol] };
};

/** Shares held of a symbol (bought − sold, never below 0). */
export const sharesHeld = (state: Pick<StocksState, 'lots' | 'sales'>, symbol: string) => {
  const bought = state.lots.filter((lot) => lot.asset === symbol).reduce((sum, lot) => sum + lot.amount, 0);
  const sold = state.sales.filter((sale) => sale.asset === symbol).reduce((sum, sale) => sum + sale.amount, 0);
  const held = bought - sold;
  return held > 1e-6 ? held : 0;
};

/** Every symbol that has a lot or a sale. */
export const portfolioSymbols = (state: Pick<StocksState, 'lots' | 'sales'>) => {
  const out: string[] = [];
  [...state.lots, ...state.sales].forEach((item) => {
    if (!out.includes(item.asset)) out.push(item.asset);
  });
  return out;
};

/** Symbols to ask quotes for: indices, watchlist and portfolio (deduplicated). */
export const symbolsToQuote = (state: StocksState) => {
  const out: string[] = [];
  [...MARKET_INDICES.map((item) => item.symbol), ...state.watchlist, ...portfolioSymbols(state)].forEach((symbol) => {
    if (!out.includes(symbol)) out.push(symbol);
  });
  return out;
};

/* ---------------- Portfolio ---------------- */

export type PositionSummary = {
  symbol: string;
  market: StockMarket;
  currency: 'TRY' | 'USD';
  shares: number;
  quote: StockQuote | null;
  /** Average cost per share (native currency) of the shares with a known cost. */
  avgCost: number | null;
  /** Cost of the costed shares still held (native). */
  cost: number;
  costedShares: number;
  /** shares × price (native); null without a price. */
  value: number | null;
  valueTry: number | null;
  /** Unrealized profit on the costed shares (native). */
  profit: number | null;
  profitPercent: number | null;
  /** Today's change of the position (native). */
  dayChange: number | null;
  /** Realized profit of the sales (native), null when none could be calculated. */
  realized: number | null;
};

export type PortfolioSummary = {
  positions: PositionSummary[];
  /** Positions with shares held, biggest value first. */
  held: PositionSummary[];
  totalValueTry: number;
  totalCostTry: number;
  profitTry: number | null;
  profitPercent: number | null;
  dayChangeTry: number | null;
  dayChangePercent: number | null;
  realizedTry: number | null;
  valueByMarket: Record<StockMarket, number>;
  /** Held positions without a price (or US ones without the dollar rate). */
  unpricedCount: number;
  usdTry: number | null;
};

export const summarizePosition = (state: Pick<StocksState, 'lots' | 'sales'>, symbol: string, quote: StockQuote | null, usdTry: number | null): PositionSummary => {
  const lots = state.lots.filter((lot) => lot.asset === symbol);
  const sales = state.sales.filter((sale) => sale.asset === symbol);
  const shares = sharesHeld(state, symbol);
  const ledger = applyWalletLedger(lots, sales);
  const costedShares = Math.min(ledger.costedQty, shares);
  const cost = costedShares > 0 && ledger.costedQty > 0 ? ledger.costedCost * (costedShares / ledger.costedQty) : 0;
  const avgCost = costedShares > 0 ? cost / costedShares : null;
  const price = quote ? quote.price : null;
  const value = price !== null ? shares * price : null;
  const profit = price !== null && costedShares > 0 ? costedShares * price - cost : null;
  const dayChange = quote && quote.change !== null && shares > 0 ? shares * quote.change : null;
  const realizedItems = ledger.results.filter((result) => result.profit !== null);
  return {
    symbol,
    market: marketOf(symbol),
    currency: currencyOf(symbol),
    shares,
    quote,
    avgCost,
    cost,
    costedShares,
    value,
    valueTry: value !== null ? toTry(value, symbol, usdTry) : null,
    profit,
    profitPercent: profit !== null && cost > 0 ? (profit / cost) * 100 : null,
    dayChange,
    realized: realizedItems.length ? realizedItems.reduce((sum, result) => sum + (result.profit || 0), 0) : null,
  };
};

export const summarizePortfolio = (state: StocksState, quotes: StockQuotes | null): PortfolioSummary => {
  const usdTry = usdTryOf(quotes);
  const positions = portfolioSymbols(state).map((symbol) => summarizePosition(state, symbol, quotes?.quotes[symbol] || null, usdTry));
  const held = positions.filter((position) => position.shares > 0).sort((a, b) => (b.valueTry ?? -1) - (a.valueTry ?? -1));
  let totalValueTry = 0;
  let totalCostTry = 0;
  let profitTry = 0;
  let profitKnown = false;
  let dayChangeTry = 0;
  let dayKnown = false;
  let unpricedCount = 0;
  let realizedTry = 0;
  let realizedKnown = false;
  const valueByMarket: Record<StockMarket, number> = { TR: 0, US: 0 };
  held.forEach((position) => {
    if (position.valueTry === null) {
      unpricedCount += 1;
      return;
    }
    totalValueTry += position.valueTry;
    valueByMarket[position.market] += position.valueTry;
    if (position.profit !== null) {
      const costTry = toTry(position.cost, position.symbol, usdTry);
      const profit = toTry(position.profit, position.symbol, usdTry);
      if (costTry !== null && profit !== null) {
        totalCostTry += costTry;
        profitTry += profit;
        profitKnown = true;
      }
    }
    if (position.dayChange !== null) {
      const day = toTry(position.dayChange, position.symbol, usdTry);
      if (day !== null) {
        dayChangeTry += day;
        dayKnown = true;
      }
    }
  });
  positions.forEach((position) => {
    if (position.realized === null) return;
    const realized = toTry(position.realized, position.symbol, usdTry);
    if (realized !== null) {
      realizedTry += realized;
      realizedKnown = true;
    }
  });
  const previousValue = totalValueTry - dayChangeTry;
  return {
    positions,
    held,
    totalValueTry,
    totalCostTry,
    profitTry: profitKnown ? profitTry : null,
    profitPercent: profitKnown && totalCostTry > 0 ? (profitTry / totalCostTry) * 100 : null,
    dayChangeTry: dayKnown ? dayChangeTry : null,
    dayChangePercent: dayKnown && previousValue > 0 ? (dayChangeTry / previousValue) * 100 : null,
    realizedTry: realizedKnown ? realizedTry : null,
    valueByMarket,
    unpricedCount,
    usdTry,
  };
};

/* ---------------- Value history ---------------- */

const SNAPSHOT_MAX_QUOTE_AGE_MS = 60 * 60 * 1000;

/**
 * Today's portfolio snapshot (TL), or null: already recorded today, quotes older than an hour,
 * nothing held, or some held position has no price (a partial total would show a false dip).
 */
export const stocksSnapshotForToday = (state: StocksState, quotes: StockQuotes | null, now: Date): WalletHistoryPoint | null => {
  if (!quotes) return null;
  const fetched = Date.parse(quotes.fetchedAt);
  const age = now.getTime() - fetched;
  if (!Number.isFinite(fetched) || age < -5 * 60 * 1000 || age >= SNAPSHOT_MAX_QUOTE_AGE_MS) return null;
  const date = todayIso(now);
  if (state.history.some((point) => point.date === date)) return null;
  const summary = summarizePortfolio(state, quotes);
  if (!summary.held.length || summary.unpricedCount > 0 || !(summary.totalValueTry > 0)) return null;
  const point: WalletHistoryPoint = { date, value: Math.round(summary.totalValueTry * 100) / 100 };
  if (summary.totalCostTry > 0) point.cost = Math.round(summary.totalCostTry * 100) / 100;
  return point;
};

/** State with today's snapshot merged in (same object when nothing is recorded). */
export const recordStocksSnapshot = (state: StocksState, quotes: StockQuotes | null, now: Date): StocksState => {
  const point = stocksSnapshotForToday(state, quotes, now);
  if (!point) return state;
  const history = mergeWalletHistory(state.history, [point]);
  return { ...state, history: history.length > WALLET_HISTORY_MAX ? history.slice(history.length - WALLET_HISTORY_MAX) : history };
};

/* ---------------- Formatting ---------------- */

const currencySign = (currency: string | null) => (currency === 'USD' ? '$' : currency === 'TRY' ? '₺' : '');

/** "₺334,25", "$1.234,50"; prices under 1 keep 4 decimals. */
export const formatPrice = (value: number | null, currency: string | null) => {
  if (value === null || !Number.isFinite(value)) return '--';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${currencySign(currency)}${formatTrNumber(abs, abs < 1 ? 4 : 2, 2)}`;
};

/** Index points / FX rate: "10.775,95". */
export const formatQuoteValue = (quote: Pick<StockQuote, 'symbol' | 'price' | 'currency'>) =>
  MARKET_INDICES.some((item) => item.symbol === quote.symbol && item.kind === 'index')
    ? formatTrNumber(quote.price, 2, 2)
    : formatPrice(quote.price, marketOf(quote.symbol) === 'TR' || quote.symbol === USDTRY_SYMBOL ? 'TRY' : quote.currency || currencyOf(quote.symbol));

/** "+₺12,50" / "-$3,20". */
export const formatSignedPrice = (value: number | null, currency: string | null) =>
  value === null || !Number.isFinite(value) ? '--' : `${value > 0 ? '+' : ''}${formatPrice(value, currency)}`;

/** "12,5 bin", "3,4 milyon", "1,2 milyar". */
export const formatVolume = (value: number | null) => {
  if (value === null || !Number.isFinite(value) || value <= 0) return '--';
  if (value >= 1e9) return `${formatTrNumber(value / 1e9, 2)} milyar`;
  if (value >= 1e6) return `${formatTrNumber(value / 1e6, 2)} milyon`;
  if (value >= 1e3) return `${formatTrNumber(value / 1e3, 1)} bin`;
  return formatTrNumber(value, 0);
};

/** Share counts: whole numbers, up to 4 decimals for fractional (ABD) shares. */
export const formatShares = (value: number) => `${formatTrNumber(value, 4)} adet`;

const TR_MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const pad2 = (value: number) => String(value).padStart(2, '0');

/** Chart time label by range (device time): "15:30", "12 Ara 15:30", "12 Ara 2026". */
export const formatChartTime = (ms: number, range: ChartRange) => {
  const date = new Date(ms);
  const day = `${date.getDate()} ${TR_MONTHS[date.getMonth()]}`;
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (range === '1d') return time;
  if (range === '5d') return `${day} ${time}`;
  return `${day} ${date.getFullYear()}`;
};

/** "12.12.2026" from epoch ms. */
export const formatDateFromMs = (ms: number) => {
  const date = new Date(ms);
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}`;
};

/** "Açık" / "Kapalı" / '' for a quote's market state. */
export const marketStateLabel = (quote: StockQuote | null) =>
  !quote || quote.symbol === USDTRY_SYMBOL ? '' : quote.marketState === 'open' ? 'Açık' : quote.marketState === 'closed' ? 'Kapalı' : '';

export const stockSourceName = (source: string) =>
  ({ yahoo: 'Yahoo Finance', cnbc: 'CNBC', isyatirim: 'İş Yatırım', nasdaq: 'Nasdaq' } as Record<string, string>)[source] || source;

/* ---------------- Glossary ---------------- */

export const STOCK_TERMS: { term: string; text: string }[] = [
  { term: 'Hisse (pay)', text: 'Bir şirketin küçük bir parçası. Hisse alan, şirketin kârına ve değerine ortak olur.' },
  { term: 'Endeks', text: 'Birçok hissenin ortalama gidişatı. BIST 100 yükseliyorsa Türk borsası genel olarak yükseliyor demektir.' },
  { term: 'Günlük değişim', text: 'Fiyatın bir önceki günün kapanışına göre ne kadar değiştiği.' },
  { term: 'Ortalama maliyet', text: 'Aldığın hisselere hisse başına ortalama ne ödediğin. Kâr/zarar buna göre hesaplanır.' },
  { term: '52 haftalık aralık', text: 'Son bir yılda görülen en düşük ve en yüksek fiyat.' },
  { term: 'Hacim', text: 'Bugün el değiştiren hisse sayısı (ya da tutarı). Yüksek hacim ilginin yüksek olduğunu gösterir.' },
  { term: 'Temettü', text: 'Şirketin kârından hissedarlarına dağıttığı nakit. Hisse başına tutar olarak ödenir.' },
  { term: 'F/K (fiyat/kazanç)', text: 'Hisse fiyatının, hisse başına yıllık kâra oranı. Kabaca "şirket bugünkü kârıyla kendini kaç yılda öder".' },
  { term: 'Piyasa değeri', text: 'Şirketin tüm hisselerinin toplam değeri: hisse fiyatı × hisse sayısı.' },
  { term: 'ETF (borsa yatırım fonu)', text: 'Tek seferde birçok hisseyi içeren, hisse gibi alınıp satılan fon. Riski tek şirkete bağlamaz.' },
  { term: 'Gerçekleşen kâr', text: 'Sattığın hisselerden elde ettiğin kâr ya da zarar.' },
];
