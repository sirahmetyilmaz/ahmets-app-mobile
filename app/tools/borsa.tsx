import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { formatIsoDateTr, parseUserDate } from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Disclosure, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { useStoredObjectUnreadable } from '@/components/screens/habits/storedObjectGuard';
import { homeColors } from '@/components/screens/home/homeTheme';
import { fetchStockChart, fetchStockProfile, searchStocks, stockErrorMessage, useStockQuotes } from '@/components/screens/stocks/stockApi';
import {
  BIST_CATALOG,
  CHART_RANGES,
  MARKET_INDICES,
  STOCKS_KEY,
  STOCK_TERMS,
  USDTRY_SYMBOL,
  US_CATALOG,
  chartChange,
  currencyOf,
  displaySymbol,
  findCatalogStock,
  formatChartTime,
  formatDateFromMs,
  formatMarketCap,
  formatPrice,
  formatQuoteValue,
  formatShares,
  formatSignedPrice,
  formatVolume,
  marketOf,
  mergeSearchResults,
  normalizeStocks,
  rangePosition,
  recordStocksSnapshot,
  rememberNames,
  searchCatalog,
  sharesHeld,
  stockName,
  stockSourceName,
  summarizePortfolio,
  summarizePosition,
  symbolsToQuote,
  toTry,
  toggleWatch,
  trailingDividends,
  usdTryOf,
  type CatalogStock,
  type ChartRange,
  type PortfolioSummary,
  type PositionSummary,
  type StockChart,
  type StockMarket,
  type StockProfile,
  type StockQuote,
  type StockQuotes,
  type StockSearchResult,
  type StocksState,
} from '@/components/screens/stocks/stocksCore';
import {
  HISTORY_RANGES,
  applyWalletLedger,
  createLotId,
  createSaleId,
  formatChangePercent,
  formatTrNumber,
  historyChartGeometry,
  historyInRange,
  historyStats,
  nearestPointIndex,
  todayIso,
  wouldOversell,
  type HistoryRange,
  type WalletHistoryPoint,
  type WalletLot,
  type WalletSale,
  type WalletState,
} from '@/components/screens/wallet/walletCore';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import { formatTry, parseLocaleNumber } from '@/utils/numberFormat';

// Synced with the web app ('/borsa'): '@Stocks:state' = { watchlist, lots, sales, history, names }.
// Model + formatting live in stocksCore.ts (identical on web and mobile); lots/sales use the wallet shapes.

type Tx = (tr: string, en: string) => string;
type Tab = 'portfoy' | 'takip' | 'kesfet' | 'terimler';
type Removed<T> = { item: T; index: number }[];

const DISCOVER_SYMBOLS = [...BIST_CATALOG, ...US_CATALOG].map((item) => item.symbol);

const isIndexSymbol = (symbol: string) => MARKET_INDICES.some((item) => item.symbol === symbol);

/** walletCore's sell check works on { lots, sales }; the stocks state has the same shapes. */
const asLedger = (state: StocksState) => state as unknown as WalletState;

const upsertLot = (state: StocksState, lot: WalletLot): StocksState => ({
  ...state,
  lots: state.lots.some((item) => item.id === lot.id) ? state.lots.map((item) => (item.id === lot.id ? lot : item)) : [...state.lots, lot],
});

const withoutEntries = (state: StocksState, lotIds: Set<string>, saleIds: Set<string>): StocksState => ({
  ...state,
  lots: state.lots.filter((lot) => !lotIds.has(lot.id)),
  sales: state.sales.filter((sale) => !saleIds.has(sale.id)),
});

/** Puts deleted lots/sales back at their old positions (skips ids that are already there). */
const restoreEntries = (state: StocksState, lots: Removed<WalletLot>, sales: Removed<WalletSale>): StocksState => {
  const lotIds = new Set(state.lots.map((lot) => lot.id));
  const saleIds = new Set(state.sales.map((sale) => sale.id));
  const nextLots = [...state.lots];
  lots.forEach(({ item, index }) => {
    if (!lotIds.has(item.id)) nextLots.splice(Math.min(index, nextLots.length), 0, item);
  });
  const nextSales = [...state.sales];
  sales.forEach(({ item, index }) => {
    if (!saleIds.has(item.id)) nextSales.splice(Math.min(index, nextSales.length), 0, item);
  });
  return { ...state, lots: nextLots, sales: nextSales };
};

const TR_COLOR = '#FF8589';
const TR_SOFT = 'rgba(229, 72, 77, 0.14)';
const TR_BORDER = 'rgba(229, 72, 77, 0.4)';
const US_COLOR = '#8DB4FF';
const US_SOFT = 'rgba(76, 141, 255, 0.14)';
const US_BORDER = 'rgba(76, 141, 255, 0.4)';

const signedTry = (value: number) => `${value > 0.004 ? '+' : value < -0.004 ? '−' : ''}${formatTry(Math.abs(value))}`;
const toneOf = (value: number | null | undefined): 'good' | 'bad' | undefined =>
  value === null || value === undefined || Math.abs(value) < 1e-9 ? undefined : value > 0 ? 'good' : 'bad';
const toneColor = (tone: 'good' | 'bad' | undefined) => (tone === 'good' ? homeColors.success : tone === 'bad' ? homeColors.danger : homeColors.textSecondary);

const pad2 = (value: number) => String(value).padStart(2, '0');
const formatClock = (ms: number) => {
  const date = new Date(ms);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

const marketLabel = (market: StockMarket, tx: Tx) => (market === 'TR' ? 'Borsa İstanbul' : tx('ABD', 'US'));
const sharesText = (value: number, tx: Tx) => tx(formatShares(value), `${formatTrNumber(value, 4)} sh`);
const stateText = (quote: StockQuote | null | undefined, tx: Tx) =>
  !quote || quote.symbol === USDTRY_SYMBOL ? '' : quote.marketState === 'open' ? tx('Açık', 'Open') : quote.marketState === 'closed' ? tx('Kapalı', 'Closed') : '';

/** Price text for a symbol: index points, the dollar rate in TL, otherwise the stock's currency. */
const priceFormatter = (symbol: string, currency: string | null) => {
  const index = MARKET_INDICES.find((item) => item.symbol === symbol);
  return (value: number) => (index?.kind === 'index' ? formatTrNumber(value, 2, 2) : formatPrice(value, symbol === USDTRY_SYMBOL ? 'TRY' : currency));
};

export default function BorsaScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const store = usePersistentJson(STOCKS_KEY, normalizeStocks);
  const guard = useStoredObjectUnreadable(STOCKS_KEY);
  const canEdit = store.hydrated && guard.checked && !guard.unreadable;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const stocks = store.value;
  const [tabChoice, setTab] = useState<Tab | null>(null);
  const tab: Tab = tabChoice ?? (stocks.lots.length ? 'portfoy' : 'takip');
  const [detail, setDetail] = useState<string | null>(null);
  const [lotDialog, setLotDialog] = useState<{ lot: WalletLot | null; symbol?: string } | null>(null);
  const [saleFor, setSaleFor] = useState<string | null>(null);
  const oversellMessage = tx('Bu değişiklikle satılan adet elindekini aşar. Önce ilgili satışı sil.', 'This would leave more sold than bought. Delete the related sale first.');

  // Nothing is asked before the stored list is read, so the first request already has the portfolio.
  const quoteSymbols = useMemo(() => {
    if (!store.hydrated) return [];
    const list = symbolsToQuote(stocks);
    [...(tab === 'kesfet' ? DISCOVER_SYMBOLS : []), detail, saleFor, lotDialog?.symbol, lotDialog?.lot?.asset].forEach((symbol) => {
      if (symbol && !list.includes(symbol)) list.push(symbol);
    });
    return list;
  }, [store.hydrated, stocks, tab, detail, saleFor, lotDialog]);
  const market = useStockQuotes(quoteSymbols);
  const quotes = market.quotes;
  const summary = useMemo(() => summarizePortfolio(stocks, quotes), [stocks, quotes]);

  /** Every change goes through here: nothing is written before the stored value was checked, or over unreadable data. */
  const update = (producer: (current: StocksState) => StocksState) => {
    if (!canEditRef.current) return false;
    store.update(producer);
    return true;
  };

  // The one automatic write: today's portfolio value for the chart, once a day, only from fresh
  // quotes (< 1 hour) while every held position has a price.
  const { update: updateStocks } = store;
  useEffect(() => {
    if (!canEdit || !quotes) return;
    updateStocks((current) => recordStocksSnapshot(current, quotes, new Date()));
  }, [canEdit, quotes, updateStocks, stocks]);

  const nameOf = (symbol: string) => {
    const name = stockName(stocks, symbol);
    return name === displaySymbol(symbol) && quotes?.quotes[symbol]?.name ? quotes.quotes[symbol].name : name;
  };

  const toggleWatchlist = (symbol: string, name?: string) => {
    let wasWatching = false;
    let full = false;
    const applied = update((current) => {
      wasWatching = current.watchlist.includes(symbol);
      const next = toggleWatch(current, symbol);
      if (next === current) {
        full = true;
        return current;
      }
      return name && !wasWatching ? rememberNames(next, [{ symbol, name }]) : next;
    });
    if (!applied) return;
    if (full) {
      showSnackbar({ message: tx('Takip listen dolu; önce birkaç hisseyi çıkar.', 'Your watchlist is full; remove a few first.'), tone: 'error' });
      return;
    }
    haptic('selection');
    const code = displaySymbol(symbol);
    showSnackbar({
      message: wasWatching ? tx(`${code} takip listesinden çıkarıldı.`, `${code} removed from your watchlist.`) : tx(`${code} takip listesine eklendi.`, `${code} added to your watchlist.`),
      tone: 'success',
    });
  };

  const saveLot = (lot: WalletLot, isNew: boolean, name?: string) => {
    let blocked = false;
    const applied = update((current) => {
      const next = upsertLot(current, lot);
      if (wouldOversell(asLedger(current), asLedger(next))) {
        blocked = true;
        return current;
      }
      return name ? rememberNames(next, [{ symbol: lot.asset, name }]) : next;
    });
    if (!applied) return;
    if (blocked) {
      showSnackbar({ message: oversellMessage, tone: 'error' });
      return;
    }
    setLotDialog(null);
    setTab('portfoy');
    haptic('success');
    const code = displaySymbol(lot.asset);
    showSnackbar({ message: isNew ? tx(`${formatShares(lot.amount)} ${code} eklendi.`, `${sharesText(lot.amount, tx)} ${code} added.`) : tx('Alım güncellendi.', 'Purchase updated.'), tone: 'success' });
  };

  const saveSale = (sale: WalletSale) => {
    let blocked = false;
    const applied = update((current) => {
      const next = { ...current, sales: [...current.sales, sale] };
      if (wouldOversell(asLedger(current), asLedger(next))) {
        blocked = true;
        return current;
      }
      return next;
    });
    if (!applied) return;
    if (blocked) {
      showSnackbar({ message: tx('Elindekinden fazlasını satamazsın.', 'You cannot sell more than you hold.'), tone: 'error' });
      return;
    }
    setSaleFor(null);
    haptic('success');
    const code = displaySymbol(sale.asset);
    showSnackbar({ message: tx(`${formatShares(sale.amount)} ${code} satışı kaydedildi.`, `Sale of ${sharesText(sale.amount, tx)} ${code} saved.`), tone: 'success' });
  };

  const deleteEntries = (lotIds: Set<string>, saleIds: Set<string>, message: string) => {
    let removedLots: Removed<WalletLot> = [];
    let removedSales: Removed<WalletSale> = [];
    let blocked = false;
    const applied = update((current) => {
      const next = withoutEntries(current, lotIds, saleIds);
      if (wouldOversell(asLedger(current), asLedger(next))) {
        blocked = true;
        return current;
      }
      removedLots = current.lots.map((item, index) => ({ item, index })).filter(({ item }) => lotIds.has(item.id));
      removedSales = current.sales.map((item, index) => ({ item, index })).filter(({ item }) => saleIds.has(item.id));
      return removedLots.length || removedSales.length ? next : current;
    });
    if (!applied) return;
    if (blocked) {
      showSnackbar({ message: oversellMessage, tone: 'error' });
      return;
    }
    if (!removedLots.length && !removedSales.length) return;
    const lotsToRestore = removedLots;
    const salesToRestore = removedSales;
    showSnackbar({
      message,
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          let undoBlocked = false;
          store.update((current) => {
            const restored = restoreEntries(current, lotsToRestore, salesToRestore);
            if (wouldOversell(asLedger(current), asLedger(restored))) {
              undoBlocked = true;
              return current;
            }
            return restored;
          });
          if (undoBlocked) showSnackbar({ message: tx('Geri alınamadı: alımlar değiştiği için satılan adet elindekini aşar.', 'Could not undo: purchases changed and the sale would exceed them.'), tone: 'error' });
        },
      },
    });
  };

  const deletePosition = (position: PositionSummary) => {
    const lotIds = new Set(stocks.lots.filter((lot) => lot.asset === position.symbol).map((lot) => lot.id));
    const saleIds = new Set(stocks.sales.filter((sale) => sale.asset === position.symbol).map((sale) => sale.id));
    const code = displaySymbol(position.symbol);
    const message = tx(`${code} portföyden silindi.`, `${code} removed from the portfolio.`);
    if (lotIds.size + saleIds.size < 2) {
      deleteEntries(lotIds, saleIds, message);
      return;
    }
    const name = nameOf(position.symbol);
    const held = position.shares > 0 ? tx(` (elde ${formatShares(position.shares)})`, ` (${sharesText(position.shares, tx)} held)`) : '';
    Alert.alert(
      tx('Hisse portföyden silinsin mi?', 'Remove stock from the portfolio?'),
      tx(
        `${name} için tüm alım ve satış kayıtları silinecek${held}. Hemen ardından “Geri al” ile geri alabilirsin.`,
        `All purchases and sales of ${name} will be deleted${held}. You can undo right after.`,
      ),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteEntries(lotIds, saleIds, message) },
      ],
    );
  };

  const salePosition = saleFor ? summarizePosition(stocks, saleFor, quotes?.quotes[saleFor] || null, usdTryOf(quotes)) : null;
  const tabs: { key: Tab; label: string }[] = [
    { key: 'portfoy', label: `${tx('Portföyüm', 'Portfolio')}${summary.held.length ? ` (${summary.held.length})` : ''}` },
    { key: 'takip', label: `${tx('Takip listem', 'Watchlist')}${stocks.watchlist.length ? ` (${stocks.watchlist.length})` : ''}` },
    { key: 'kesfet', label: tx('Keşfet', 'Discover') },
    { key: 'terimler', label: tx('Terimler', 'Terms') },
  ];

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Borsa', 'Stocks')} icon="stats-chart-outline" subtitle={tx('BIST ve ABD hisseleri: güncel fiyatlar, takip listen ve portföyün.', 'BIST and US stocks: prices, your watchlist and portfolio.')} />

        {guard.unreadable ? (
          <Note tone="bad">{tx('Kayıtlı borsa verisi okunamadı. Verini korumak için bu sayfadaki değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved stock data could not be read. To protect it nothing is saved here; wait for sync or restore from Backups.')}</Note>
        ) : null}

        <MarketStrip quotes={quotes} tx={tx} onOpen={setDetail} />
        <QuoteStatus quotes={quotes} loading={market.loading} error={market.error} tx={tx} onRefresh={() => void market.refresh()} />
        <SearchSection stocks={stocks} quotes={quotes} canEdit={canEdit} tx={tx} onOpen={setDetail} onToggleWatch={toggleWatchlist} />

        <ChipRow>
          {tabs.map((item) => (
            <Chip key={item.key} label={item.label} active={tab === item.key} onPress={() => setTab(item.key)} />
          ))}
        </ChipRow>

        {tab === 'portfoy' ? (
          <PortfolioView
            stocks={stocks}
            summary={summary}
            hydrated={store.hydrated}
            canEdit={canEdit}
            tx={tx}
            nameOf={nameOf}
            onAdd={(symbol) => setLotDialog({ lot: null, symbol })}
            onSell={setSaleFor}
            onOpen={setDetail}
            onEditLot={(lot) => setLotDialog({ lot })}
            onDeleteLot={(lot) => {
              const code = displaySymbol(lot.asset);
              deleteEntries(new Set([lot.id]), new Set(), tx(`${formatShares(lot.amount)} ${code} alımı silindi.`, `Purchase of ${sharesText(lot.amount, tx)} ${code} deleted.`));
            }}
            onDeleteSale={(sale) => {
              const code = displaySymbol(sale.asset);
              deleteEntries(new Set(), new Set([sale.id]), tx(`${formatShares(sale.amount)} ${code} satışı silindi.`, `Sale of ${sharesText(sale.amount, tx)} ${code} deleted.`));
            }}
            onDeletePosition={deletePosition}
          />
        ) : null}
        {tab === 'takip' ? <WatchlistView stocks={stocks} quotes={quotes} canEdit={canEdit} tx={tx} nameOf={nameOf} onOpen={setDetail} onRemove={(symbol) => toggleWatchlist(symbol)} /> : null}
        {tab === 'kesfet' ? <DiscoverView stocks={stocks} quotes={quotes} canEdit={canEdit} tx={tx} onOpen={setDetail} onToggleWatch={toggleWatchlist} /> : null}
        {tab === 'terimler' ? <TermsView tx={tx} /> : null}

        <FText style={fStyles.disclaimer}>
          {tx(
            'Fiyatlar Yahoo Finance’ten (yedek: CNBC, İş Yatırım, Nasdaq) alınır ve 15 dakikaya kadar gecikmeli olabilir. ABD hisselerinin TL karşılığı güncel dolar kuruyla hesaplanır; kâr/zarar dolar cinsinden alış fiyatına göredir (kur farkı ayrıca hesaplanmaz). Yatırım tavsiyesi değildir.',
            'Prices come from Yahoo Finance (backup: CNBC, İş Yatırım, Nasdaq) and may be delayed up to 15 minutes. US stocks are shown in TL at the current dollar rate; profit/loss is in dollars against the purchase price (currency gains are not included). Not investment advice.',
          )}
        </FText>
      </ScrollView>

      {detail ? (
        <StockDetailModal
          symbol={detail}
          stocks={stocks}
          quotes={quotes}
          canEdit={canEdit}
          name={nameOf(detail)}
          tx={tx}
          onClose={() => setDetail(null)}
          onToggleWatch={() => toggleWatchlist(detail, quotes?.quotes[detail]?.name)}
          onAdd={() => {
            setLotDialog({ lot: null, symbol: detail });
            setDetail(null);
          }}
          onSell={() => {
            setSaleFor(detail);
            setDetail(null);
          }}
        />
      ) : null}

      {salePosition ? <SaleFormModal position={salePosition} name={nameOf(salePosition.symbol)} tx={tx} onClose={() => setSaleFor(null)} onSave={saveSale} /> : null}

      {lotDialog ? (
        <LotFormModal
          initial={lotDialog.lot}
          initialSymbol={lotDialog.symbol}
          stocks={stocks}
          quotes={quotes}
          tx={tx}
          onClose={() => setLotDialog(null)}
          onSymbolChange={(symbol) => setLotDialog((current) => (current && !current.lot ? { ...current, symbol: symbol || undefined } : current))}
          onSave={(lot, name) => saveLot(lot, !lotDialog.lot, name)}
        />
      ) : null}
    </AppScreen>
  );
}

/* ---------------- Small pieces ---------------- */

function Sparkline({ values, base, width = 72, height = 26 }: { values: number[]; base?: number | null; width?: number; height?: number }) {
  if (values.length < 2) return <View style={{ width, height }} />;
  const all = base ? [...values, base] : values;
  let low = Math.min(...all);
  let high = Math.max(...all);
  if (high - low < 1e-9) {
    low -= 1;
    high += 1;
  }
  const y = (value: number) => 2 + (height - 4) - ((value - low) / (high - low)) * (height - 4);
  const path = values.map((value, index) => `${index ? 'L' : 'M'}${((index / (values.length - 1)) * width).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const up = values[values.length - 1] >= (base ?? values[0]);
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Svg width={width} height={height}>
        {base ? <Line x1={0} x2={width} y1={y(base)} y2={y(base)} stroke={homeColors.textMuted} strokeWidth={1} strokeDasharray="2 3" opacity={0.6} /> : null}
        <Path d={path} fill="none" stroke={up ? homeColors.success : homeColors.danger} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      </Svg>
    </View>
  );
}

function ChangePill({ percent }: { percent: number | null | undefined }) {
  const tone = toneOf(percent);
  return (
    <View style={[styles.changePill, tone === 'good' ? styles.changeGood : tone === 'bad' ? styles.changeBad : null]}>
      <FText style={[styles.changeText, { color: toneColor(tone) }]}>{percent !== null && percent !== undefined ? formatChangePercent(percent) : '—'}</FText>
    </View>
  );
}

function SymbolBadge({ symbol }: { symbol: string }) {
  const tr = marketOf(symbol) === 'TR';
  return (
    <View style={[styles.badge, { backgroundColor: tr ? TR_SOFT : US_SOFT, borderColor: tr ? TR_BORDER : US_BORDER }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <FText style={[styles.badgeText, { color: tr ? TR_COLOR : US_COLOR }]} numberOfLines={1}>{displaySymbol(symbol).slice(0, 5)}</FText>
    </View>
  );
}

/** One stock line: badge, name, optional sparkline, price + daily %, and an optional trailing action. */
function StockRow({ symbol, title, subtitle, quote, showSpark, onPress, action }: {
  symbol: string;
  title: React.ReactNode;
  subtitle: string;
  quote: StockQuote | null | undefined;
  showSpark?: boolean;
  onPress: () => void;
  action?: React.ReactNode;
}) {
  return (
    <View style={styles.row}>
      <Pressable style={({ pressed }) => [styles.rowMain, pressed ? fStyles.pressed : null]} onPress={onPress} accessibilityRole="button">
        <SymbolBadge symbol={symbol} />
        <View style={styles.rowInfo}>
          <FText style={styles.rowTitle} numberOfLines={1}>{title}</FText>
          <FText style={fStyles.mutedText} numberOfLines={2}>{subtitle}</FText>
        </View>
        {showSpark ? <Sparkline values={quote?.spark || []} base={quote?.previousClose} width={52} /> : null}
        <View style={styles.rowPrice}>
          <FText style={styles.rowPriceText} numberOfLines={1}>{quote ? formatQuoteValue(quote) : '—'}</FText>
          <ChangePill percent={quote?.changePercent} />
        </View>
      </Pressable>
      {action}
    </View>
  );
}

function WatchButton({ watching, short, disabled, label, tx, onPress }: { watching: boolean; short?: boolean; disabled: boolean; label: string; tx: Tx; onPress: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.watchButton, watching ? null : styles.watchButtonAdd, pressed ? fStyles.pressed : null, disabled ? fStyles.disabled : null]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: watching, disabled }}
      accessibilityLabel={watching ? tx(`${label} takipten çıkar`, `Unwatch ${label}`) : tx(`${label} takip et`, `Watch ${label}`)}
      hitSlop={6}
    >
      <FText style={[styles.watchButtonText, watching ? null : { color: homeColors.accent }]}>
        {watching ? tx('Takipte ✓', 'Watching ✓') : short ? tx('+ Takip', '+ Watch') : tx('+ Takip et', '+ Watch')}
      </FText>
    </Pressable>
  );
}

function MarketStrip({ quotes, tx, onOpen }: { quotes: StockQuotes | null; tx: Tx; onOpen: (symbol: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.indices} accessibilityLabel={tx('Piyasa özeti', 'Market overview')}>
      {MARKET_INDICES.map((index) => {
        const quote = quotes?.quotes[index.symbol];
        const state = stateText(quote, tx);
        const value = quote ? formatQuoteValue(quote) : '—';
        const change = quote && quote.changePercent !== null ? formatChangePercent(quote.changePercent) : '';
        return (
          <Pressable
            key={index.symbol}
            style={({ pressed }) => [styles.indexCard, pressed ? fStyles.pressed : null]}
            onPress={() => onOpen(index.symbol)}
            accessibilityRole="button"
            accessibilityLabel={`${index.short}: ${value}${change ? `, ${change}` : ''}${state ? `, ${state}` : ''}`}
            accessibilityHint={index.description}
          >
            <View style={styles.indexHead}>
              <FText style={styles.indexName} numberOfLines={1}>{index.short}</FText>
              {state ? <FText style={[styles.stateText, quote?.marketState === 'open' ? { color: homeColors.success } : null]}>{state}</FText> : null}
            </View>
            <FText style={styles.indexValue} numberOfLines={1}>{value}</FText>
            <View style={styles.indexFoot}>
              <ChangePill percent={quote?.changePercent} />
              <Sparkline values={quote?.spark || []} base={quote?.previousClose} width={60} height={24} />
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function QuoteStatus({ quotes, loading, error, tx, onRefresh }: { quotes: StockQuotes | null; loading: boolean; error: string; tx: Tx; onRefresh: () => void }) {
  const fetched = quotes ? Date.parse(quotes.fetchedAt) : NaN;
  const sources = quotes ? Array.from(new Set(Object.values(quotes.quotes).map((quote) => quote.source))) : [];
  const known = Number.isFinite(fetched) && fetched > 0;
  const time = known ? `${formatDateFromMs(fetched) === formatDateFromMs(Date.now()) ? '' : `${formatDateFromMs(fetched)} `}${formatClock(fetched)}` : '';
  const message = error
    || (time
      ? tx(`Son güncelleme ${time} · dakikada bir yenilenir`, `Updated ${time} · refreshes every minute`)
      : loading ? tx('Fiyatlar alınıyor...', 'Fetching prices...') : tx('Henüz fiyat alınmadı.', 'No prices yet.'));
  return (
    <View style={fStyles.panel}>
      <ChipRow>
        <SmallButton label={loading ? tx('Alınıyor...', 'Loading...') : tx('Yenile', 'Refresh')} icon="refresh" onPress={onRefresh} disabled={loading} />
        {sources.length ? (
          <Chip label={`${tx('Kaynak', 'Source')}: ${sources.map(stockSourceName).join(', ')}`} tone={sources.length === 1 && sources[0] === 'yahoo' ? 'ok' : 'warn'} />
        ) : null}
      </ChipRow>
      <FText style={fStyles.mutedText} accessibilityLiveRegion="polite">{message}</FText>
    </View>
  );
}

/* ---------------- Search ---------------- */

function useStockSearch(query: string) {
  const [remote, setRemote] = useState<{ query: string; results: StockSearchResult[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const trimmed = query.trim();
  const local = useMemo(() => searchCatalog(trimmed), [trimmed]);

  useEffect(() => {
    if (trimmed.length < 2) {
      setSearching(false);
      setError('');
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      searchStocks(trimmed)
        .then((results) => {
          if (cancelled) return;
          setRemote({ query: trimmed, results });
          setError('');
        })
        .catch((caught) => {
          if (!cancelled) setError(stockErrorMessage(caught));
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed]);

  const results = mergeSearchResults(local, remote && remote.query === trimmed ? remote.results : []);
  return { results, searching, error };
}

function SearchInput({ value, onChange, placeholder, tx }: { value: string; onChange: (value: string) => void; placeholder: string; tx: Tx }) {
  return (
    <View style={styles.searchBox}>
      <AppInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        accessibilityLabel={tx('Hisse ara', 'Search stocks')}
        maxLength={60}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        style={styles.searchInput}
      />
      {value ? (
        <Pressable style={styles.searchClear} onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={tx('Aramayı temizle', 'Clear search')} hitSlop={8}>
          <Ionicons name="close-circle" size={20} color={homeColors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function SearchSection({ stocks, quotes, canEdit, tx, onOpen, onToggleWatch }: {
  stocks: StocksState;
  quotes: StockQuotes | null;
  canEdit: boolean;
  tx: Tx;
  onOpen: (symbol: string) => void;
  onToggleWatch: (symbol: string, name?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const search = useStockSearch(query);
  const trimmed = query.trim();
  return (
    <FinanceSection title={tx('Hisse ara', 'Search stocks')} icon="search-outline">
      <SearchInput value={query} onChange={setQuery} placeholder={tx('Şirket adı ya da kod: türk hava, THYAO, apple...', 'Company or code: airlines, THYAO, apple...')} tx={tx} />
      {trimmed ? (
        search.results.length ? (
          <View>
            {search.results.map((result) => {
              const catalog = findCatalogStock(result.symbol);
              const name = catalog?.name || result.name;
              const where = marketOf(result.symbol) === 'TR' ? 'Borsa İstanbul' : result.exchange && result.exchange !== 'ABD' ? result.exchange : tx('ABD', 'US');
              const kind = result.type === 'ETF' ? ' · ETF' : result.type === 'INDEX' ? tx(' · endeks', ' · index') : '';
              return (
                <StockRow
                  key={result.symbol}
                  symbol={result.symbol}
                  title={name}
                  subtitle={`${displaySymbol(result.symbol)} · ${where}${kind}`}
                  quote={quotes?.quotes[result.symbol]}
                  onPress={() => onOpen(result.symbol)}
                  action={!isIndexSymbol(result.symbol) ? (
                    <WatchButton watching={stocks.watchlist.includes(result.symbol)} disabled={!canEdit} label={displaySymbol(result.symbol)} tx={tx} onPress={() => onToggleWatch(result.symbol, result.name)} />
                  ) : null}
                />
              );
            })}
          </View>
        ) : (
          <FText style={fStyles.mutedText}>
            {search.searching ? tx('Aranıyor...', 'Searching...') : search.error || tx('Sonuç yok. Şirketin kodunu ya da İngilizce adını dene.', 'No results. Try the ticker or the English name.')}
          </FText>
        )
      ) : (
        <FText style={fStyles.mutedText}>{tx('Bir hisseye dokununca grafiğini, günlük ve yıllık aralığını, temettülerini ve senin pozisyonunu görürsün.', 'Tap a stock to see its chart, daily and yearly range, dividends and your position.')}</FText>
      )}
      {trimmed && search.searching && search.results.length ? <FText style={fStyles.mutedText}>{tx('Daha fazla sonuç aranıyor...', 'Looking for more results...')}</FText> : null}
    </FinanceSection>
  );
}

/* ---------------- Watchlist ---------------- */

function WatchlistView({ stocks, quotes, canEdit, tx, nameOf, onOpen, onRemove }: {
  stocks: StocksState;
  quotes: StockQuotes | null;
  canEdit: boolean;
  tx: Tx;
  nameOf: (symbol: string) => string;
  onOpen: (symbol: string) => void;
  onRemove: (symbol: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | StockMarket>('all');
  const [sort, setSort] = useState<'list' | 'up' | 'down'>('list');
  const { width } = useWindowDimensions();
  const rows = useMemo(() => {
    const list = stocks.watchlist.filter((symbol) => filter === 'all' || marketOf(symbol) === filter);
    if (sort === 'list') return list;
    const change = (symbol: string) => quotes?.quotes[symbol]?.changePercent ?? (sort === 'up' ? -Infinity : Infinity);
    return [...list].sort((a, b) => (sort === 'up' ? change(b) - change(a) : change(a) - change(b)));
  }, [stocks.watchlist, filter, sort, quotes]);
  return (
    <FinanceSection title={tx('Takip listem', 'Watchlist')} icon="eye-outline">
      <ChipRow>
        {(['all', 'TR', 'US'] as const).map((key) => (
          <Chip key={key} label={key === 'all' ? tx('Tümü', 'All') : key === 'TR' ? 'BIST' : tx('ABD', 'US')} active={filter === key} onPress={() => setFilter(key)} />
        ))}
      </ChipRow>
      <ChipRow>
        <Chip label={tx('Eklenme sırası', 'List order')} active={sort === 'list'} onPress={() => setSort('list')} />
        <Chip label={tx('En çok yükselen', 'Top gainers')} active={sort === 'up'} onPress={() => setSort('up')} />
        <Chip label={tx('En çok düşen', 'Top losers')} active={sort === 'down'} onPress={() => setSort('down')} />
      </ChipRow>
      {rows.length === 0 ? (
        <View style={styles.empty}>
          <FText style={styles.emptyTitle}>{stocks.watchlist.length ? tx('Bu piyasada takip ettiğin hisse yok', 'No watched stocks in this market') : tx('Takip listen boş', 'Your watchlist is empty')}</FText>
          <FText style={fStyles.emptyText}>{tx('Yukarıdan arayarak ya da Keşfet sekmesinden hisse ekle; fiyatı ve günlük değişimi burada görünür.', 'Add stocks by searching above or from Discover; their price and daily change show here.')}</FText>
        </View>
      ) : (
        <View>
          {rows.map((symbol) => {
            const held = sharesHeld(stocks, symbol);
            return (
              <StockRow
                key={symbol}
                symbol={symbol}
                title={nameOf(symbol)}
                subtitle={`${displaySymbol(symbol)} · ${marketLabel(marketOf(symbol), tx)}${held > 0 ? tx(` · elinde ${formatShares(held)}`, ` · ${sharesText(held, tx)} held`) : ''}`}
                quote={quotes?.quotes[symbol]}
                showSpark={width >= 380}
                onPress={() => onOpen(symbol)}
                action={<SmallButton icon="close" danger onPress={() => onRemove(symbol)} disabled={!canEdit} accessibilityLabel={tx(`${displaySymbol(symbol)} takipten çıkar`, `Remove ${displaySymbol(symbol)} from the watchlist`)} />}
              />
            );
          })}
        </View>
      )}
    </FinanceSection>
  );
}

/* ---------------- Discover ---------------- */

function DiscoverView({ stocks, quotes, canEdit, tx, onOpen, onToggleWatch }: {
  stocks: StocksState;
  quotes: StockQuotes | null;
  canEdit: boolean;
  tx: Tx;
  onOpen: (symbol: string) => void;
  onToggleWatch: (symbol: string, name?: string) => void;
}) {
  const [market, setMarket] = useState<StockMarket>('TR');
  const groups = useMemo(() => {
    const map = new Map<string, CatalogStock[]>();
    (market === 'TR' ? BIST_CATALOG : US_CATALOG).forEach((item) => map.set(item.sector, [...(map.get(item.sector) || []), item]));
    return Array.from(map.entries());
  }, [market]);
  return (
    <FinanceSection title={tx('Keşfet', 'Discover')} icon="compass-outline">
      <ChipRow>
        <Chip label={tx('BIST’in büyükleri', 'BIST leaders')} active={market === 'TR'} onPress={() => setMarket('TR')} />
        <Chip label={tx('ABD’nin büyükleri ve fonlar', 'US leaders and funds')} active={market === 'US'} onPress={() => setMarket('US')} />
      </ChipRow>
      <FText style={fStyles.mutedText}>
        {market === 'TR'
          ? tx('Borsa İstanbul’da en çok bilinen ve en çok işlem gören şirketlerden bir seçki. Fiyatlar TL.', 'A selection of the best-known, most traded Borsa İstanbul companies. Prices in TL.')
          : tx('Dünyanın en büyük şirketleri ve tek alımla yüzlerce şirkete yatırım yapan fonlar (ETF). Fiyatlar dolar.', 'The world’s largest companies and funds (ETFs) that hold hundreds of companies at once. Prices in dollars.')}
      </FText>
      {groups.map(([sector, items]) => (
        <View key={sector} style={styles.group}>
          <FText style={styles.groupTitle} accessibilityRole="header">{sector}</FText>
          {items.map((item) => (
            <StockRow
              key={item.symbol}
              symbol={item.symbol}
              title={<>{item.name} <FText style={fStyles.mutedText}>{displaySymbol(item.symbol)}</FText></>}
              subtitle={item.description}
              quote={quotes?.quotes[item.symbol]}
              onPress={() => onOpen(item.symbol)}
              action={<WatchButton watching={stocks.watchlist.includes(item.symbol)} short disabled={!canEdit} label={displaySymbol(item.symbol)} tx={tx} onPress={() => onToggleWatch(item.symbol)} />}
            />
          ))}
        </View>
      ))}
    </FinanceSection>
  );
}

function TermsView({ tx }: { tx: Tx }) {
  return (
    <FinanceSection title={tx('Kısaca borsa terimleri', 'Stock market terms')} icon="book-outline">
      {STOCK_TERMS.map((item) => (
        <View key={item.term} style={styles.term}>
          <FText style={styles.termTitle}>{item.term}</FText>
          <FText style={styles.termText}>{item.text}</FText>
        </View>
      ))}
      <Note>
        {tx(
          'Hisse fiyatları kısa vadede çok oynak olabilir. Tek bir şirkete değil birkaç şirkete ya da fonlara yaymak (çeşitlendirme) riski azaltır. Bu sayfa bilgi amaçlıdır; yatırım tavsiyesi değildir.',
          'Stock prices can swing a lot in the short term. Spreading money over several companies or funds (diversification) lowers the risk. This page is for information only; it is not investment advice.',
        )}
      </Note>
    </FinanceSection>
  );
}

/* ---------------- Portfolio ---------------- */

function PortfolioView({ stocks, summary, hydrated, canEdit, tx, nameOf, onAdd, onSell, onOpen, onEditLot, onDeleteLot, onDeleteSale, onDeletePosition }: {
  stocks: StocksState;
  summary: PortfolioSummary;
  hydrated: boolean;
  canEdit: boolean;
  tx: Tx;
  nameOf: (symbol: string) => string;
  onAdd: (symbol?: string) => void;
  onSell: (symbol: string) => void;
  onOpen: (symbol: string) => void;
  onEditLot: (lot: WalletLot) => void;
  onDeleteLot: (lot: WalletLot) => void;
  onDeleteSale: (sale: WalletSale) => void;
  onDeletePosition: (position: PositionSummary) => void;
}) {
  const sold = summary.positions.filter((position) => position.shares <= 0);
  const trShare = summary.totalValueTry > 0 ? (summary.valueByMarket.TR / summary.totalValueTry) * 100 : 0;
  const usShare = summary.totalValueTry > 0 ? (summary.valueByMarket.US / summary.totalValueTry) * 100 : 0;
  return (
    <>
      {stocks.lots.length ? (
        <KpiRow>
          <Kpi
            label={tx('Portföy değeri', 'Portfolio value')}
            value={formatTry(summary.totalValueTry)}
            tone="accent"
            sub={tx(
              `${summary.held.length} hisse${summary.usdTry && summary.valueByMarket.US > 0 ? ` · dolar ${formatTrNumber(summary.usdTry, 4)} TL` : ''}${summary.unpricedCount ? ` · ${summary.unpricedCount} hissenin fiyatı yok` : ''}`,
              `${summary.held.length} stocks${summary.usdTry && summary.valueByMarket.US > 0 ? ` · $1 = ${formatTrNumber(summary.usdTry, 4)} TL` : ''}${summary.unpricedCount ? ` · ${summary.unpricedCount} without a price` : ''}`,
            )}
          />
          <Kpi
            label={tx('Bugünkü değişim', 'Today')}
            value={summary.dayChangeTry !== null ? signedTry(summary.dayChangeTry) : '--'}
            tone={toneOf(summary.dayChangeTry)}
            sub={summary.dayChangePercent !== null
              ? `${formatChangePercent(summary.dayChangePercent)} · ${tx('önceki kapanışa göre', 'since previous close')}`
              : tx('Önceki kapanışa göre', 'Since previous close')}
          />
          <Kpi
            label={tx('Kâr / zarar', 'Profit / loss')}
            value={summary.profitTry !== null ? signedTry(summary.profitTry) : '--'}
            tone={toneOf(summary.profitTry)}
            sub={summary.profitTry !== null && summary.profitPercent !== null
              ? `${formatChangePercent(summary.profitPercent)} · ${tx('maliyet', 'cost')} ${formatTry(summary.totalCostTry)}`
              : tx('Alış fiyatını girdiğin alımlar için hesaplanır', 'Calculated for purchases with a price')}
          />
          {summary.realizedTry !== null ? (
            <Kpi
              label={tx('Gerçekleşen kâr / zarar', 'Realized P/L')}
              value={signedTry(summary.realizedTry)}
              tone={toneOf(summary.realizedTry)}
              sub={tx(`${stocks.sales.length} satış · ortalama maliyete göre`, `${stocks.sales.length} sales · average cost`)}
            />
          ) : null}
          <Kpi
            label={tx('Dağılım', 'Mix')}
            value={summary.totalValueTry > 0 ? `%${formatTrNumber(trShare, 0)} BIST` : '--'}
            sub={summary.totalValueTry > 0 ? `%${formatTrNumber(usShare, 0)} ${tx('ABD', 'US')}` : tx('BIST / ABD payı', 'BIST / US share')}
          />
        </KpiRow>
      ) : null}

      <FinanceSection
        title={tx('Hisselerim', 'My stocks')}
        icon="wallet-outline"
        actions={<SmallButton label={tx('Alım ekle', 'Add')} icon="add" onPress={() => onAdd()} disabled={!canEdit} />}
      >
        {summary.totalValueTry > 0 && trShare > 0.05 && usShare > 0.05 ? (
          <View style={styles.shareBar} accessible accessibilityLabel={tx(`BIST %${formatTrNumber(trShare, 1)}, ABD %${formatTrNumber(usShare, 1)}`, `BIST ${formatTrNumber(trShare, 1)}%, US ${formatTrNumber(usShare, 1)}%`)}>
            <View style={{ flex: trShare, backgroundColor: TR_COLOR }} />
            <View style={{ flex: usShare, backgroundColor: US_COLOR }} />
          </View>
        ) : null}
        {hydrated && stocks.lots.length === 0 ? (
          <View style={styles.empty}>
            <FText style={styles.emptyTitle}>{tx('Portföyün boş', 'Your portfolio is empty')}</FText>
            <FText style={fStyles.emptyText}>
              {tx(
                'Aldığın hisseleri adet ve alış fiyatıyla ekle; güncel değerini, günlük değişimini ve kâr/zararını gösteririm. BIST ve ABD hisseleri birlikte, TL karşılığıyla görünür.',
                'Add the stocks you bought with shares and price to see their value, daily change and profit. BIST and US stocks show together, in TL.',
              )}
            </FText>
            <AppButton title={tx('İlk hisseni ekle', 'Add your first stock')} onPress={() => onAdd()} disabled={!canEdit} leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />} />
          </View>
        ) : null}
        {[...summary.held, ...sold].map((position) => (
          <PositionCard
            key={position.symbol}
            position={position}
            name={nameOf(position.symbol)}
            lots={stocks.lots.filter((lot) => lot.asset === position.symbol)}
            sales={stocks.sales.filter((sale) => sale.asset === position.symbol)}
            totalValueTry={summary.totalValueTry}
            usdTry={summary.usdTry}
            canEdit={canEdit}
            tx={tx}
            onOpen={() => onOpen(position.symbol)}
            onAdd={() => onAdd(position.symbol)}
            onSell={() => onSell(position.symbol)}
            onEditLot={onEditLot}
            onDeleteLot={onDeleteLot}
            onDeleteSale={onDeleteSale}
            onDeleteAll={() => onDeletePosition(position)}
          />
        ))}
      </FinanceSection>

      {stocks.history.length || summary.held.length ? <HistorySection history={stocks.history} tx={tx} /> : null}
    </>
  );
}

function PositionCard({ position, name, lots, sales, totalValueTry, usdTry, canEdit, tx, onOpen, onAdd, onSell, onEditLot, onDeleteLot, onDeleteSale, onDeleteAll }: {
  position: PositionSummary;
  name: string;
  lots: WalletLot[];
  sales: WalletSale[];
  totalValueTry: number;
  usdTry: number | null;
  canEdit: boolean;
  tx: Tx;
  onOpen: () => void;
  onAdd: () => void;
  onSell: () => void;
  onEditLot: (lot: WalletLot) => void;
  onDeleteLot: (lot: WalletLot) => void;
  onDeleteSale: (sale: WalletSale) => void;
  onDeleteAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { symbol, quote, currency } = position;
  const sortedLots = useMemo(() => [...lots].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt), [lots]);
  const saleResults = useMemo(() => [...applyWalletLedger(lots, sales).results].reverse(), [lots, sales]);
  const share = position.valueTry !== null && totalValueTry > 0 ? (position.valueTry / totalValueTry) * 100 : null;
  const inTry = (value: number | null) => (value !== null && currency === 'USD' && usdTry ? ` (${formatTry(value * usdTry)})` : '');
  const extras = [
    currency === 'USD' && position.value !== null ? formatPrice(position.value, 'USD') : '',
    share !== null ? tx(`portföyün %${formatTrNumber(share, 1)}’i`, `${formatTrNumber(share, 1)}% of the portfolio`) : '',
    position.dayChange !== null ? `${tx('bugün', 'today')} ${formatSignedPrice(position.dayChange, currency)}` : '',
  ].filter(Boolean);
  return (
    <View style={styles.holding}>
      <View style={styles.holdingMain}>
        <SymbolBadge symbol={symbol} />
        <Pressable style={({ pressed }) => [styles.holdingInfo, pressed ? fStyles.pressed : null]} onPress={onOpen} accessibilityRole="button" accessibilityHint={tx('Hisse detayını açar', 'Opens the stock details')}>
          <FText style={styles.holdingTitle} numberOfLines={1}>{name}</FText>
          <FText style={fStyles.mutedText}>
            {position.shares > 0 ? sharesText(position.shares, tx) : tx('Tamamı satıldı', 'All sold')}
            {position.avgCost !== null ? ` · ${tx('ort. maliyet', 'avg cost')} ${formatPrice(position.avgCost, currency)}` : ''}
            {' · '}{quote ? `${tx('fiyat', 'price')} ${formatPrice(quote.price, currency)}` : tx('güncel fiyat yok', 'no price')}
          </FText>
        </Pressable>
        <View style={styles.holdingValue}>
          <FText style={styles.holdingValueText} selectable>
            {position.valueTry !== null ? formatTry(position.valueTry) : position.value !== null ? formatPrice(position.value, currency) : '—'}
          </FText>
          {position.shares > 0 ? <ChangePill percent={quote?.changePercent} /> : null}
        </View>
      </View>
      {position.shares > 0 && extras.length ? <FText style={fStyles.mutedText}>{extras.join(' · ')}</FText> : null}
      {position.profit !== null ? (
        <FText style={fStyles.mutedText}>
          {tx('Kâr/zarar', 'P/L')}: <FText style={[styles.strong, { color: toneColor(toneOf(position.profit)) }]}>{formatSignedPrice(position.profit, currency)}</FText>
          {position.profitPercent !== null ? ` (${formatChangePercent(position.profitPercent)})` : ''}
          {inTry(position.profit)}
          {` · ${tx('maliyet', 'cost')} ${formatPrice(position.cost, currency)}`}
          {position.costedShares < position.shares - 1e-6 ? ` · ${tx(`${formatShares(position.costedShares)} için`, `covers ${sharesText(position.costedShares, tx)}`)}` : ''}
        </FText>
      ) : null}
      {position.realized !== null ? (
        <FText style={fStyles.mutedText}>
          {tx('Gerçekleşen', 'Realized')}: <FText style={[styles.strong, { color: toneColor(toneOf(position.realized)) }]}>{formatSignedPrice(position.realized, currency)}</FText>
          {inTry(position.realized)}
          {` · ${sales.length} ${tx('satış', 'sales')}`}
        </FText>
      ) : null}
      <View style={styles.holdingActions}>
        <SmallButton
          label={open ? tx('İşlemleri gizle', 'Hide records') : `${tx('İşlemler', 'Records')} (${lots.length + sales.length})`}
          icon={open ? 'chevron-up' : 'chevron-down'}
          onPress={() => setOpen((value) => !value)}
        />
        <SmallButton label={tx('Detay', 'Details')} icon="stats-chart-outline" onPress={onOpen} />
        <SmallButton label={tx('Alım', 'Buy')} icon="add" onPress={onAdd} disabled={!canEdit} />
        <SmallButton label={tx('Sat', 'Sell')} icon="cash-outline" onPress={onSell} disabled={!canEdit || position.shares <= 0} />
        <SmallButton icon="trash-outline" danger onPress={onDeleteAll} disabled={!canEdit} accessibilityLabel={tx(`${displaySymbol(symbol)} portföyden sil`, `Remove ${displaySymbol(symbol)} from the portfolio`)} />
      </View>
      {open ? (
        <View style={styles.lots}>
          {saleResults.map((result) => {
            const { sale, profit } = result;
            return (
              <View key={sale.id} style={styles.lotRow}>
                <View style={styles.lotInfo}>
                  <FText style={styles.lotTitle}>
                    {`${tx('Satış', 'Sale')} ${sharesText(sale.amount, tx)} · ${sale.date ? formatIsoDateTr(sale.date) : tx('Tarihsiz', 'No date')}`}
                  </FText>
                  <FText style={fStyles.mutedText}>
                    {sale.unitPrice !== undefined ? `${tx('Fiyat', 'Price')} ${formatPrice(sale.unitPrice, currency)}` : tx('Fiyat yok', 'No price')}
                    {result.proceeds !== null ? ` · ${formatPrice(result.proceeds, currency)}` : ''}
                  </FText>
                  {profit !== null ? (
                    <FText style={[styles.lotProfit, { color: toneColor(toneOf(profit)) }]}>
                      {formatSignedPrice(profit, currency)}
                      <FText style={fStyles.mutedText}>
                        {result.avgCost !== null ? ` · ${tx('ort. maliyet', 'avg cost')} ${formatPrice(result.avgCost, currency)}` : ''}
                        {result.partial ? ` · ${tx('kısmi', 'partial')}` : ''}
                      </FText>
                    </FText>
                  ) : null}
                  {sale.note ? <FText style={fStyles.mutedText} numberOfLines={2}>{sale.note}</FText> : null}
                </View>
                <View style={styles.lotButtons}>
                  <SmallButton icon="trash-outline" danger onPress={() => onDeleteSale(sale)} disabled={!canEdit} accessibilityLabel={tx('Satışı sil', 'Delete sale')} />
                </View>
              </View>
            );
          })}
          {sortedLots.map((lot) => {
            const lotProfit = quote && lot.unitCost !== undefined ? lot.amount * (quote.price - lot.unitCost) : null;
            return (
              <View key={lot.id} style={styles.lotRow}>
                <View style={styles.lotInfo}>
                  <FText style={styles.lotTitle}>
                    {`${tx('Alış', 'Buy')} ${sharesText(lot.amount, tx)} · ${lot.date ? formatIsoDateTr(lot.date) : tx('Tarihsiz', 'No date')}`}
                  </FText>
                  <FText style={fStyles.mutedText}>
                    {lot.unitCost !== undefined ? `${tx('Fiyat', 'Price')} ${formatPrice(lot.unitCost, currency)}` : tx('Alış fiyatı yok', 'No price')}
                  </FText>
                  {lotProfit !== null ? <FText style={[styles.lotProfit, { color: toneColor(toneOf(lotProfit)) }]}>{formatSignedPrice(lotProfit, currency)}</FText> : null}
                  {lot.note ? <FText style={fStyles.mutedText} numberOfLines={2}>{lot.note}</FText> : null}
                </View>
                <View style={styles.lotButtons}>
                  <SmallButton icon="create-outline" onPress={() => onEditLot(lot)} disabled={!canEdit} accessibilityLabel={tx('Alımı düzenle', 'Edit purchase')} />
                  <SmallButton icon="trash-outline" danger onPress={() => onDeleteLot(lot)} disabled={!canEdit} accessibilityLabel={tx('Alımı sil', 'Delete purchase')} />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/* ---------------- Charts ---------------- */

const CHART_HEIGHT = 160;

/**
 * Line chart with touch scrubbing (the parent owns the picked index). With `base` the y-scale also
 * covers that value and a dashed line marks it (previous close on the 1G chart).
 */
function LineChart({ values, base, active, onPick, gradientId, accessibilityLabel }: {
  values: number[];
  base?: number | null;
  active: number | null;
  onPick: (index: number) => void;
  gradientId: string;
  accessibilityLabel: string;
}) {
  const [width, setWidth] = useState(0);
  const geometry = useMemo(() => {
    const series: WalletHistoryPoint[] = values.map((value, index) => ({ date: String(index), value }));
    const full = historyChartGeometry(base ? [...series, { date: 'base', value: base }] : series, width, CHART_HEIGHT, 10);
    if (!base || !full.ys.length) return { ...full, baseY: null };
    // The last geometry point is the base value: only its y is used.
    const xs = values.map((_, index) => (values.length === 1 ? width / 2 : (index / (values.length - 1)) * width));
    const ys = full.ys.slice(0, values.length);
    const line = xs.map((x, index) => `${index ? 'L' : 'M'}${x.toFixed(2)},${ys[index].toFixed(2)}`).join(' ');
    const area = `${line} L${xs[xs.length - 1].toFixed(2)},${CHART_HEIGHT} L${xs[0].toFixed(2)},${CHART_HEIGHT} Z`;
    return { line, area, xs, ys, baseY: full.ys[full.ys.length - 1] ?? null };
  }, [values, base, width]);
  const up = values.length ? values[values.length - 1] >= (base ?? values[0]) : true;
  const color = up ? homeColors.success : homeColors.danger;
  const activeIndex = active !== null && active < values.length ? active : null;
  const markerIndex = activeIndex ?? values.length - 1;
  const pick = (x: number) => {
    if (geometry.xs.length) onPick(nearestPointIndex(geometry.xs, x));
  };
  return (
    <View
      style={styles.chart}
      onLayout={(event) => setWidth(Math.max(0, Math.floor(event.nativeEvent.layout.width)))}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => pick(event.nativeEvent.locationX)}
      onResponderMove={(event) => pick(event.nativeEvent.locationX)}
      onResponderTerminationRequest={() => true}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {width > 0 ? (
        <Svg width={width} height={CHART_HEIGHT}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.28} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {geometry.baseY !== null ? <Line x1={0} x2={width} y1={geometry.baseY} y2={geometry.baseY} stroke={homeColors.textMuted} strokeWidth={1} strokeDasharray="4 4" /> : null}
          <Path d={geometry.area} fill={`url(#${gradientId})`} />
          <Path d={geometry.line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {activeIndex !== null ? (
            <Line x1={geometry.xs[activeIndex]} x2={geometry.xs[activeIndex]} y1={0} y2={CHART_HEIGHT} stroke={homeColors.textSecondary} strokeWidth={1} strokeDasharray="3 3" />
          ) : null}
        </Svg>
      ) : null}
      {width > 0 && geometry.xs.length ? (
        <View pointerEvents="none" style={[styles.chartDot, { backgroundColor: color, left: geometry.xs[markerIndex] - 5, top: geometry.ys[markerIndex] - 5 }]} />
      ) : null}
    </View>
  );
}

function HistorySection({ history, tx }: { history: WalletHistoryPoint[]; tx: Tx }) {
  const [range, setRange] = useState<HistoryRange>('3M');
  const [active, setActive] = useState<number | null>(null);
  const today = todayIso();
  const points = useMemo(() => historyInRange(history, range, today), [history, range, today]);
  const values = useMemo(() => points.map((point) => point.value), [points]);
  const stats = historyStats(points);
  const activeIndex = active !== null && active < points.length ? active : null;
  const shown = activeIndex !== null ? points[activeIndex] : stats?.last;
  const shownChange = shown && stats ? shown.value - stats.first.value : null;
  const shownPercent = shownChange !== null && stats && stats.first.value > 0 ? (shownChange / stats.first.value) * 100 : null;

  return (
    <FinanceSection title={tx('Portföy değeri geçmişi', 'Portfolio value history')} icon="trending-up-outline">
      <ChipRow>
        {HISTORY_RANGES.map((item) => (
          <Chip
            key={item.key}
            label={item.key === 'ALL' ? tx('Tümü', 'All') : tx(item.label, item.label.replace('A', 'M'))}
            active={range === item.key}
            onPress={() => {
              setRange(item.key);
              setActive(null);
            }}
          />
        ))}
      </ChipRow>
      {points.length < 2 || !stats || !shown ? (
        <FText style={fStyles.mutedText}>
          {history.length
            ? tx('Bu aralıkta grafik için yeterli gün yok. Portföy değeri her gün güncel fiyatlarla bir kez kaydedilir.', 'Not enough days in this range yet. The portfolio value is saved once a day with current prices.')
            : tx('Portföy değerin her gün güncel fiyatlarla bir kez kaydedilir; birkaç gün sonra grafik burada görünür.', 'Your portfolio value is saved once a day; the chart appears after a few days.')}
        </FText>
      ) : (
        <>
          <View style={styles.chartReadout} accessibilityLiveRegion="polite">
            <FText style={styles.chartValue} selectable>{formatTry(shown.value)}</FText>
            <FText style={fStyles.mutedText}>{formatIsoDateTr(shown.date)}{activeIndex === null ? ` · ${tx('son kayıt', 'latest')}` : ''}</FText>
            {shownChange !== null ? (
              <FText style={[styles.changeText, { color: toneColor(toneOf(shownChange)) }]}>
                {signedTry(shownChange)}{shownPercent !== null ? ` (${formatChangePercent(shownPercent)})` : ''}
              </FText>
            ) : null}
          </View>
          <LineChart
            values={values}
            active={activeIndex}
            onPick={setActive}
            gradientId="stocksHistoryFill"
            accessibilityLabel={tx(
              `Portföy değeri ${formatIsoDateTr(stats.first.date)} tarihinde ${formatTry(stats.first.value)}, ${formatIsoDateTr(stats.last.date)} tarihinde ${formatTry(stats.last.value)}.`,
              `Portfolio value ${formatTry(stats.first.value)} on ${formatIsoDateTr(stats.first.date)}, ${formatTry(stats.last.value)} on ${formatIsoDateTr(stats.last.date)}.`,
            )}
          />
          <View style={styles.chartLegend}>
            <FText style={fStyles.mutedText}>
              {tx('En düşük', 'Low')} <FText style={styles.chartLegendValue}>{formatTry(stats.min.value)}</FText> · {formatIsoDateTr(stats.min.date)}
            </FText>
            <FText style={fStyles.mutedText}>
              {tx('En yüksek', 'High')} <FText style={styles.chartLegendValue}>{formatTry(stats.max.value)}</FText> · {formatIsoDateTr(stats.max.date)}
            </FText>
            <FText style={fStyles.mutedText}>
              {tx('Aralık başına göre', 'Since range start')}{' '}
              <FText style={[styles.chartLegendValue, { color: toneColor(toneOf(stats.change)) }]}>
                {signedTry(stats.change)}{stats.changePercent !== null ? ` (${formatChangePercent(stats.changePercent)})` : ''}
              </FText>
            </FText>
          </View>
          <FText style={fStyles.mutedText}>{tx('Günlük kayıtlar portföyün TL değeridir; alım ve satışlar da değeri değiştirir.', 'Daily records are the portfolio value in TL; purchases and sales also change it.')}</FText>
        </>
      )}
    </FinanceSection>
  );
}

/* ---------------- Detail ---------------- */

function useStockChart(symbol: string, range: ChartRange, enabled = true) {
  const [charts, setCharts] = useState<Record<string, StockChart>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const key = `${symbol}:${range}`;
  const loaded = Boolean(charts[key]);
  useEffect(() => {
    if (!enabled || loaded) return;
    let cancelled = false;
    fetchStockChart(symbol, range)
      .then((chart) => {
        if (cancelled) return;
        setCharts((current) => ({ ...current, [key]: chart }));
        setErrors((current) => {
          if (!current[key]) return current;
          const next = { ...current };
          delete next[key];
          return next;
        });
      })
      .catch((caught) => {
        if (!cancelled) setErrors((current) => ({ ...current, [key]: stockErrorMessage(caught) }));
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, key, loaded, range, symbol]);
  return { chart: charts[key] || null, error: errors[key] || '' };
}

function StockDetailModal({ symbol, stocks, quotes, canEdit, name, tx, onClose, onToggleWatch, onAdd, onSell }: {
  symbol: string;
  stocks: StocksState;
  quotes: StockQuotes | null;
  canEdit: boolean;
  name: string;
  tx: Tx;
  onClose: () => void;
  onToggleWatch: () => void;
  onAdd: () => void;
  onSell: () => void;
}) {
  const [range, setRange] = useState<ChartRange>('1d');
  const [active, setActive] = useState<number | null>(null);
  const [profile, setProfile] = useState<StockProfile | null>(null);
  const index = MARKET_INDICES.find((item) => item.symbol === symbol) || null;
  // The 5Y chart carries the dividends; when 5Y is also the picked range it is fetched once.
  const longChart = useStockChart(symbol, '5y', !index);
  const reuseLong = range === '5y' && !index;
  const rangeChart = useStockChart(symbol, range, !reuseLong);
  const chart = reuseLong ? longChart.chart : rangeChart.chart;
  const chartError = reuseLong ? longChart.error : rangeChart.error;
  const catalog = findCatalogStock(symbol);
  const quote = quotes?.quotes[symbol] || chart?.quote || longChart.chart?.quote || null;
  const currency = quote?.currency || currencyOf(symbol);
  const market = marketOf(symbol);
  const isUs = market === 'US' && !index;
  const usdTry = usdTryOf(quotes);
  const position = summarizePosition(stocks, symbol, quote, usdTry);
  const watching = stocks.watchlist.includes(symbol);
  const priceText = priceFormatter(symbol, currency);

  useEffect(() => {
    if (!isUs) return;
    let cancelled = false;
    fetchStockProfile(symbol)
      .then((result) => {
        if (!cancelled) setProfile(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [symbol, isUs]);

  const values = useMemo(() => (chart ? chart.points.map(([, value]) => value) : []), [chart]);
  const change = chart ? chartChange(chart, range === '1d' ? quote?.price : null) : null;
  const activeIndex = chart && active !== null && active < chart.points.length ? active : null;
  const shownPoint = chart && activeIndex !== null ? chart.points[activeIndex] : null;
  const shownChange = shownPoint && change ? shownPoint[1] - change.start : null;
  const dividends = longChart.chart?.dividends || [];
  const trailing = trailingDividends(dividends, Date.now());
  const dividendYield = quote && trailing.total > 0 ? (trailing.total / quote.price) * 100 : null;
  const yearPos = quote ? rangePosition(quote.price, quote.yearLow, quote.yearHigh) : null;
  const dayPos = quote ? rangePosition(quote.price, quote.dayLow, quote.dayHigh) : null;
  const state = stateText(quote, tx);
  const sources = Array.from(new Set([quote?.source, chart?.source].filter((item): item is string => Boolean(item)))).map(stockSourceName);
  const rangeLabel = CHART_RANGES.find((item) => item.key === range)?.label || '';
  const kindText = index ? (index.kind === 'fx' ? tx('Döviz kuru', 'Exchange rate') : tx('Endeks', 'Index')) : quote?.exchange || marketLabel(market, tx);
  const todayChange = quote
    ? index?.kind === 'index'
      ? quote.change !== null ? `${quote.change > 0 ? '+' : ''}${formatTrNumber(quote.change, 2)}` : '--'
      : formatSignedPrice(quote.change, symbol === USDTRY_SYMBOL ? 'TRY' : currency)
    : '';

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
        <View style={styles.sheetHeader}>
          <AppIconButton onPress={onClose} accessibilityLabel={tx('Kapat', 'Close')} icon={<Ionicons name="close" size={24} color={uiColors.textPrimary} />} />
          <FText style={styles.sheetTitle} numberOfLines={1} accessibilityRole="header">{name}</FText>
        </View>
        <ScrollView contentContainerStyle={styles.sheetContent}>
          <View style={styles.detailHead}>
            <FText style={fStyles.mutedText}>
              {displaySymbol(symbol)} · {kindText}
              {state ? <FText style={quote?.marketState === 'open' ? { color: homeColors.success } : null}>{` · ${tx('Piyasa', 'Market')} ${state.toLocaleLowerCase('tr-TR')}`}</FText> : null}
            </FText>
            <FText style={styles.detailPrice} selectable accessibilityLiveRegion="polite">
              {shownPoint ? priceText(shownPoint[1]) : quote ? priceText(quote.price) : '—'}
            </FText>
            {shownPoint ? (
              <FText style={fStyles.mutedText}>
                {formatChartTime(shownPoint[0], range)}
                {shownChange !== null && change && change.start > 0 ? (
                  <FText style={[styles.strong, { color: toneColor(toneOf(shownChange)) }]}>{`  ${formatChangePercent((shownChange / change.start) * 100)}`}</FText>
                ) : null}
              </FText>
            ) : quote ? (
              <FText style={[styles.strong, { color: toneColor(toneOf(quote.change)) }]}>
                {todayChange}
                {quote.changePercent !== null ? ` (${formatChangePercent(quote.changePercent)})` : ''} · {tx('bugün', 'today')}
              </FText>
            ) : null}
          </View>

          {!index ? (
            <View style={fStyles.buttonRow}>
              <AppButton size="sm" title={watching ? tx('Takipten çıkar', 'Unwatch') : tx('+ Takip et', '+ Watch')} variant={watching ? 'secondary' : 'primary'} onPress={onToggleWatch} disabled={!canEdit} style={fStyles.buttonFlex} />
              <AppButton size="sm" title={tx('Alım ekle', 'Add purchase')} variant="secondary" onPress={onAdd} disabled={!canEdit} style={fStyles.buttonFlex} />
              {position.shares > 0 ? <AppButton size="sm" title={tx('Sat', 'Sell')} variant="secondary" onPress={onSell} disabled={!canEdit} style={fStyles.buttonFlex} /> : null}
            </View>
          ) : null}

          {catalog || index ? <FText style={fStyles.mutedText}>{catalog?.description || index?.description}</FText> : null}

          <ChipRow>
            {CHART_RANGES.map((item) => (
              <Chip
                key={item.key}
                label={tx(item.label, item.label.replace('G', 'D').replace('H', 'W').replace('A', 'M'))}
                active={range === item.key}
                onPress={() => {
                  setRange(item.key);
                  setActive(null);
                }}
              />
            ))}
          </ChipRow>
          {change && change.changePercent !== null ? (
            <FText style={[styles.strong, { color: toneColor(toneOf(change.change)) }]}>
              {`${formatChangePercent(change.changePercent)} ${tx('bu aralıkta', 'in this range')}`}
            </FText>
          ) : null}
          {chart && values.length >= 2 ? (
            <LineChart
              key={`${symbol}-${range}`}
              values={values}
              base={range === '1d' ? chart.basePrice : null}
              active={activeIndex}
              onPick={setActive}
              gradientId={`stockDetailFill-${range}`}
              accessibilityLabel={tx(`${name} fiyat grafiği, ${rangeLabel}.`, `${name} price chart, ${rangeLabel}.`)}
            />
          ) : (
            <View style={styles.chartPlaceholder}>
              {!chart && !chartError ? <ActivityIndicator color={homeColors.accent} /> : null}
              <FText style={fStyles.mutedText}>
                {chartError || (chart ? tx('Bu aralıkta grafik verisi yok (piyasa henüz açılmamış olabilir).', 'No chart data in this range (the market may not have opened yet).') : tx('Grafik yükleniyor...', 'Loading chart...'))}
              </FText>
            </View>
          )}

          {quote ? (
            <View style={styles.stats}>
              <Stat label={tx('Önceki kapanış', 'Previous close')} value={quote.previousClose !== null ? priceText(quote.previousClose) : '--'} />
              <Stat label={tx('Gün aralığı', 'Day range')} value={quote.dayLow !== null && quote.dayHigh !== null ? `${priceText(quote.dayLow)} – ${priceText(quote.dayHigh)}` : '--'} bar={dayPos} />
              <Stat
                label={tx('52 haftalık aralık', '52-week range')}
                value={quote.yearLow !== null && quote.yearHigh !== null ? `${priceText(quote.yearLow)} – ${priceText(quote.yearHigh)}` : '--'}
                bar={yearPos}
                hint={yearPos !== null ? tx(`Fiyat bu aralığın %${formatTrNumber(yearPos * 100, 0)} noktasında`, `Price is at ${formatTrNumber(yearPos * 100, 0)}% of this range`) : undefined}
              />
              {!index || index.kind === 'index' ? <Stat label={tx('Hacim (bugün)', 'Volume (today)')} value={formatVolume(quote.volume)} /> : null}
              {!index ? (
                <Stat
                  label={tx('Temettü (son 12 ay)', 'Dividends (12 months)')}
                  value={trailing.total > 0 ? `${formatPrice(trailing.total, currency)} / ${tx('hisse', 'share')}` : longChart.chart ? tx('Ödeme yok', 'None') : '...'}
                  hint={dividendYield !== null ? tx(`Verim ≈ %${formatTrNumber(dividendYield, 2)} · ${trailing.count} ödeme`, `Yield ≈ ${formatTrNumber(dividendYield, 2)}% · ${trailing.count} payments`) : undefined}
                />
              ) : null}
              {isUs && profile?.available ? (
                <>
                  <Stat label={tx('F/K oranı', 'P/E ratio')} value={profile.pe !== null ? formatTrNumber(profile.pe, 1) : '--'} hint={tx('Fiyatın yıllık hisse başı kâra oranı', 'Price over yearly earnings per share')} />
                  <Stat label={tx('Piyasa değeri', 'Market cap')} value={formatMarketCap(profile.marketCap)} />
                  <Stat label={tx('Hisse başı kâr', 'Earnings per share')} value={profile.eps !== null ? formatPrice(profile.eps, 'USD') : '--'} hint={tx('Son 12 ay', 'Last 12 months')} />
                  <Stat label={tx('Beta (oynaklık)', 'Beta (volatility)')} value={profile.beta !== null ? formatTrNumber(profile.beta, 2) : '--'} hint={tx('1’den büyükse piyasadan daha oynak', 'Above 1: more volatile than the market')} />
                </>
              ) : null}
              {currency === 'USD' && usdTry && !index ? (
                <Stat label={tx('TL karşılığı', 'In TL')} value={formatTry(quote.price * usdTry)} hint={tx(`Dolar ${formatTrNumber(usdTry, 4)} TL`, `$1 = ${formatTrNumber(usdTry, 4)} TL`)} />
              ) : null}
            </View>
          ) : null}

          {dividends.length && !index ? (
            <Disclosure title={`${tx('Son temettüler', 'Recent dividends')} (${Math.min(dividends.length, 8)})`}>
              {[...dividends].reverse().slice(0, 8).map((item) => (
                <View key={item.time} style={styles.dividendRow}>
                  <FText style={fStyles.mutedText}>{formatDateFromMs(item.time)}</FText>
                  <FText style={styles.strongText}>{formatPrice(item.amount, currency)}</FText>
                </View>
              ))}
            </Disclosure>
          ) : null}

          {position.shares > 0 ? (
            <View style={fStyles.panel}>
              <FText style={fStyles.subtitle}>{tx('Senin pozisyonun', 'Your position')}</FText>
              <FText style={fStyles.mutedText}>
                {sharesText(position.shares, tx)}
                {position.avgCost !== null ? ` · ${tx('ort. maliyet', 'avg cost')} ${formatPrice(position.avgCost, currency)}` : ''}
              </FText>
              <FText style={fStyles.mutedText}>
                {tx('Değer', 'Value')} {position.value !== null ? formatPrice(position.value, currency) : '--'}
                {currency === 'USD' && position.valueTry !== null ? ` (${formatTry(position.valueTry)})` : ''}
                {position.profit !== null ? (
                  <FText style={[styles.strong, { color: toneColor(toneOf(position.profit)) }]}>
                    {` · ${formatSignedPrice(position.profit, currency)}${position.profitPercent !== null ? ` (${formatChangePercent(position.profitPercent)})` : ''}`}
                  </FText>
                ) : null}
              </FText>
            </View>
          ) : null}

          <FText style={fStyles.mutedText}>
            {sources.length ? `${tx('Kaynak', 'Source')}: ${sources.join(', ')}. ` : ''}
            {tx('Fiyatlar 15 dakikaya kadar gecikmeli olabilir.', 'Prices may be delayed up to 15 minutes.')}
            {quote?.marketTime ? ` ${tx('Son işlem', 'Last trade')}: ${formatDateFromMs(quote.marketTime)} ${formatClock(quote.marketTime)}.` : ''}
          </FText>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function Stat({ label, value, hint, bar }: { label: string; value: string; hint?: string; bar?: number | null }) {
  return (
    <View style={styles.stat}>
      <FText style={styles.statLabel}>{label}</FText>
      <FText style={styles.statValue} selectable>{value}</FText>
      {bar !== undefined && bar !== null ? <RangeBar position={bar} /> : null}
      {hint ? <FText style={fStyles.mutedText}>{hint}</FText> : null}
    </View>
  );
}

function RangeBar({ position }: { position: number }) {
  const [width, setWidth] = useState(0);
  return (
    <View style={styles.rangeBar} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {width > 0 ? (
        <>
          <Svg width={width} height={4}>
            <Defs>
              <LinearGradient id="stockRangeFill" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={homeColors.danger} />
                <Stop offset="0.5" stopColor={homeColors.textMuted} />
                <Stop offset="1" stopColor={homeColors.success} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={width} height={4} rx={2} fill="url(#stockRangeFill)" opacity={0.85} />
          </Svg>
          <View style={[styles.rangeDot, { left: position * width - 5 }]} />
        </>
      ) : null}
    </View>
  );
}

/* ---------------- Dialogs ---------------- */

type Picked = { symbol: string; name: string };

function SymbolPicker({ value, tx, onChange }: { value: Picked | null; tx: Tx; onChange: (value: Picked | null) => void }) {
  const [query, setQuery] = useState('');
  const search = useStockSearch(query);
  if (value) {
    return (
      <View style={styles.picked}>
        <SymbolBadge symbol={value.symbol} />
        <View style={styles.rowInfo}>
          <FText style={styles.rowTitle} numberOfLines={1}>{value.name}</FText>
          <FText style={fStyles.mutedText}>
            {`${displaySymbol(value.symbol)} · ${marketLabel(marketOf(value.symbol), tx)} · ${tx('fiyatlar', 'prices in')} ${currencyOf(value.symbol) === 'USD' ? tx('dolar', 'dollars') : 'TL'}`}
          </FText>
        </View>
        <SmallButton label={tx('Değiştir', 'Change')} onPress={() => onChange(null)} />
      </View>
    );
  }
  const results = search.results.filter((item) => !isIndexSymbol(item.symbol) && item.type !== 'INDEX').slice(0, 8);
  return (
    <View style={fStyles.field}>
      <SearchInput value={query} onChange={setQuery} placeholder={tx('Hisse ara: aselsan, THYAO, apple...', 'Search: aselsan, THYAO, apple...')} tx={tx} />
      {query.trim() ? (
        results.length ? (
          <View style={styles.pickerList}>
            {results.map((item) => {
              const name = findCatalogStock(item.symbol)?.name || item.name;
              return (
                <Pressable
                  key={item.symbol}
                  style={({ pressed }) => [styles.pickerRow, pressed ? fStyles.pressed : null]}
                  onPress={() => onChange({ symbol: item.symbol, name })}
                  accessibilityRole="button"
                >
                  <SymbolBadge symbol={item.symbol} />
                  <View style={styles.rowInfo}>
                    <FText style={styles.rowTitle} numberOfLines={1}>{name}</FText>
                    <FText style={fStyles.mutedText}>{`${displaySymbol(item.symbol)} · ${marketLabel(marketOf(item.symbol), tx)}`}</FText>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <FText style={fStyles.fieldHint}>{search.searching ? tx('Aranıyor...', 'Searching...') : search.error || tx('Sonuç yok.', 'No results.')}</FText>
        )
      ) : null}
    </View>
  );
}

const priceInputText = (value: number | undefined) => (value === undefined ? '' : formatTrNumber(value, 4));

function LotFormModal({ initial, initialSymbol, stocks, quotes, tx, onClose, onSymbolChange, onSave }: {
  initial: WalletLot | null;
  initialSymbol?: string;
  stocks: StocksState;
  quotes: StockQuotes | null;
  tx: Tx;
  onClose: () => void;
  onSymbolChange: (symbol: string | null) => void;
  onSave: (lot: WalletLot, name?: string) => void;
}) {
  const startSymbol = initial?.asset || initialSymbol || '';
  const [picked, setPicked] = useState<Picked | null>(() => {
    if (!startSymbol) return null;
    const known = stockName(stocks, startSymbol);
    return { symbol: startSymbol, name: known === displaySymbol(startSymbol) ? quotes?.quotes[startSymbol]?.name || known : known };
  });
  const [amount, setAmount] = useState(initial ? formatTrNumber(initial.amount, 4) : '');
  const [costMode, setCostMode] = useState<'unit' | 'total'>('unit');
  const [cost, setCost] = useState(priceInputText(initial?.unitCost));
  const [dateText, setDateText] = useState(initial?.date ? formatIsoDateTr(initial.date) : initial ? '' : formatIsoDateTr(todayIso()));
  const [note, setNote] = useState(initial?.note || '');
  const [submitted, setSubmitted] = useState(false);
  const symbol = picked?.symbol || '';
  const isTr = symbol ? marketOf(symbol) === 'TR' : false;
  const currency = symbol ? currencyOf(symbol) : 'TRY';
  const sign = currency === 'USD' ? '$' : 'TL';
  const quote = symbol ? quotes?.quotes[symbol] || null : null;
  const usdTry = usdTryOf(quotes);

  const pick = (next: Picked | null) => {
    setPicked(next);
    onSymbolChange(next?.symbol || null);
    // BIST shares are whole: drop a fractional amount typed for a US stock.
    if (next && marketOf(next.symbol) === 'TR' && !Number.isInteger(parseLocaleNumber(amount))) setAmount('');
  };

  const amountValue = parseLocaleNumber(amount);
  const amountError = !amount.trim()
    ? tx('Adet gerekli.', 'Shares are required.')
    : !Number.isFinite(amountValue) || amountValue <= 0 || amountValue > 1e9
      ? tx('Geçerli bir adet gir (örn. 10).', 'Enter a valid number of shares.')
      : isTr && !Number.isInteger(amountValue)
        ? tx('BIST hisseleri tam adet alınır.', 'BIST shares are bought in whole numbers.')
        : undefined;
  const costValue = cost.trim() ? parseLocaleNumber(cost) : null;
  const costError = costValue !== null && (!Number.isFinite(costValue) || costValue <= 0 || costValue > 1e10) ? tx('Geçerli bir tutar gir.', 'Enter a valid amount.') : undefined;
  const unitCost = costValue !== null && !costError ? (costMode === 'total' ? (!amountError ? costValue / amountValue : null) : costValue) : null;
  const isoDate = dateText.trim() ? parseUserDate(dateText) : null;
  const dateError = dateText.trim() && !isoDate ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.') : isoDate && isoDate > todayIso() ? tx('Gelecek bir tarih olamaz.', 'Cannot be in the future.') : undefined;
  const nowValue = quote && !amountError ? amountValue * quote.price : null;
  const nowValueTry = nowValue !== null ? toTry(nowValue, symbol, usdTry) : null;

  const submit = () => {
    setSubmitted(true);
    if (!picked || amountError || costError || dateError) return;
    const lot: WalletLot & Record<string, unknown> = {
      ...(initial || {}),
      id: initial?.id || createLotId(),
      asset: picked.symbol,
      amount: Math.round(amountValue * 10000) / 10000,
      createdAt: initial?.createdAt || Date.now(),
    };
    if (unitCost !== null && unitCost > 0) lot.unitCost = Math.round(unitCost * 10000) / 10000;
    else delete lot.unitCost;
    if (isoDate) lot.date = isoDate;
    else delete lot.date;
    const trimmedNote = note.trim().slice(0, 200);
    if (trimmedNote) lot.note = trimmedNote;
    else delete lot.note;
    onSave(lot, picked.name);
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{initial ? tx('Alımı düzenle', 'Edit purchase') : tx('Hisse alımı ekle', 'Add a purchase')}</FText>
            <View style={fStyles.field}>
              <FText style={fStyles.fieldLabel}>{tx('Hisse', 'Stock')}</FText>
              {initial ? (
                <View style={styles.picked}>
                  <SymbolBadge symbol={initial.asset} />
                  <View style={styles.rowInfo}>
                    <FText style={styles.rowTitle} numberOfLines={1}>{picked?.name}</FText>
                    <FText style={fStyles.mutedText}>{displaySymbol(initial.asset)}</FText>
                  </View>
                </View>
              ) : (
                <SymbolPicker value={picked} tx={tx} onChange={pick} />
              )}
              {submitted && !picked ? <FText style={fStyles.fieldError} accessibilityLiveRegion="polite">{tx('Hisse seç.', 'Pick a stock.')}</FText> : null}
            </View>
            {picked ? (
              <>
                <Field
                  label={tx('Adet', 'Shares')}
                  error={submitted || amount ? amountError : undefined}
                  hint={nowValue !== null
                    ? `${tx('Şu an', 'Now')} ≈ ${formatPrice(nowValue, currency)}${currency === 'USD' && nowValueTry !== null ? ` (${formatTry(nowValueTry)})` : ''}`
                    : !isTr ? tx('ABD hisselerinde küsuratlı adet olabilir.', 'US stocks can have fractional shares.') : undefined}
                  value={amount}
                  onChangeText={setAmount}
                  amountDecimals={isTr ? 0 : 4}
                  keyboardType={isTr ? 'number-pad' : 'decimal-pad'}
                  placeholder={tx('Örn: 10', 'Ex: 10')}
                />
                <View style={fStyles.field}>
                  <FText style={fStyles.fieldLabel}>{tx(`Ne kadara aldın? (opsiyonel, ${currency === 'USD' ? 'dolar' : 'TL'})`, `What did you pay? (optional, ${currency === 'USD' ? 'dollars' : 'TL'})`)}</FText>
                  <ChipRow>
                    <Chip label={tx('Hisse başı fiyat', 'Per share')} active={costMode === 'unit'} onPress={() => setCostMode('unit')} />
                    <Chip label={tx('Toplam ödediğim', 'Total paid')} active={costMode === 'total'} onPress={() => setCostMode('total')} />
                    {quote ? (
                      <Chip
                        label={tx('Güncel fiyat', 'Current price')}
                        onPress={() => {
                          setCostMode('unit');
                          setCost(formatTrNumber(quote.price, 4));
                        }}
                      />
                    ) : null}
                  </ChipRow>
                  <Field
                    label={costMode === 'total' ? tx(`Toplam ödenen (${sign})`, `Total paid (${sign})`) : tx(`Hisse başı fiyat (${sign})`, `Price per share (${sign})`)}
                    error={costError}
                    hint={unitCost !== null && costMode === 'total'
                      ? `${tx('Hisse başı', 'Per share')} ≈ ${formatPrice(unitCost, currency)}`
                      : tx('Komisyonu dahil etmek istersen toplam ödediğini yaz. Boş bırakırsan kâr/zarar hesaplanmaz.', 'To include fees, enter the total you paid. Leave empty to skip profit/loss.')}
                    value={cost}
                    onChangeText={setCost}
                    amountDecimals={4}
                    keyboardType="decimal-pad"
                    placeholder={costMode === 'total' ? tx(`Örn: 3.350 (${sign})`, `Ex: 3350 (${sign})`) : tx(`Örn: 335 (${sign})`, `Ex: 335 (${sign})`)}
                  />
                </View>
                <View style={fStyles.field}>
                  <Field
                    label={tx('Alış tarihi (opsiyonel)', 'Purchase date (optional)')}
                    error={dateError}
                    value={dateText}
                    onChangeText={setDateText}
                    keyboardType="numbers-and-punctuation"
                    placeholder="GG.AA.YYYY"
                  />
                  <ChipRow>
                    <Chip label={tx('Bugün', 'Today')} onPress={() => setDateText(formatIsoDateTr(todayIso()))} />
                    {dateText ? <Chip label={tx('Tarihi kaldır', 'Clear date')} onPress={() => setDateText('')} /> : null}
                  </ChipRow>
                </View>
                <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={200} placeholder={tx('Örn: Halka arzdan, temettü için', 'Ex: From the IPO, for dividends')} />
              </>
            ) : null}
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SaleFormModal({ position, name, tx, onClose, onSave }: { position: PositionSummary; name: string; tx: Tx; onClose: () => void; onSave: (sale: WalletSale) => void }) {
  const { symbol, quote, currency } = position;
  const isTr = marketOf(symbol) === 'TR';
  const [amount, setAmount] = useState('');
  const [unitPrice, setUnitPrice] = useState(quote ? formatTrNumber(quote.price, 4) : '');
  const [dateText, setDateText] = useState(formatIsoDateTr(todayIso()));
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const amountValue = parseLocaleNumber(amount);
  const amountError = !amount.trim()
    ? tx('Adet gerekli.', 'Shares are required.')
    : !Number.isFinite(amountValue) || amountValue <= 0
      ? tx('Geçerli bir adet gir.', 'Enter a valid number of shares.')
      : isTr && !Number.isInteger(amountValue)
        ? tx('BIST hisseleri tam adet satılır.', 'BIST shares are sold in whole numbers.')
        : amountValue > position.shares + 1e-9
          ? tx(`Elinde ${formatShares(position.shares)} var; daha fazlasını satamazsın.`, `You hold ${sharesText(position.shares, tx)}; you cannot sell more.`)
          : undefined;
  const priceValue = parseLocaleNumber(unitPrice);
  const priceError = !unitPrice.trim()
    ? tx('Satış fiyatı gerekli.', 'Sale price is required.')
    : !Number.isFinite(priceValue) || priceValue <= 0 || priceValue > 1e9
      ? tx('Geçerli bir fiyat gir.', 'Enter a valid price.')
      : undefined;
  const isoDate = dateText.trim() ? parseUserDate(dateText) : null;
  const dateError = !isoDate
    ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.')
    : isoDate > todayIso()
      ? tx('Gelecek bir tarih olamaz.', 'Cannot be in the future.')
      : undefined;
  const preview = !amountError && !priceError && position.avgCost !== null ? amountValue * (priceValue - position.avgCost) : null;

  const submit = () => {
    setSubmitted(true);
    if (amountError || priceError || dateError || !isoDate) return;
    const sale: WalletSale = {
      id: createSaleId(),
      asset: symbol,
      amount: Math.round(amountValue * 10000) / 10000,
      unitPrice: Math.round(priceValue * 10000) / 10000,
      date: isoDate,
      createdAt: Date.now(),
    };
    const trimmedNote = note.trim().slice(0, 200);
    if (trimmedNote) sale.note = trimmedNote;
    onSave(sale);
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{tx(`${name} sat`, `Sell ${name}`)}</FText>
            <View style={fStyles.field}>
              <Field
                label={tx('Adet', 'Shares')}
                error={submitted || amount ? amountError : undefined}
                hint={`${tx('Elinde', 'You hold')} ${sharesText(position.shares, tx)}`}
                value={amount}
                onChangeText={setAmount}
                amountDecimals={isTr ? 0 : 4}
                keyboardType={isTr ? 'number-pad' : 'decimal-pad'}
                placeholder={tx('Örn: 5', 'Ex: 5')}
              />
              <ChipRow>
                <Chip label={tx('Tümü', 'All')} onPress={() => setAmount(formatTrNumber(position.shares, 4))} />
              </ChipRow>
            </View>
            <Field
              label={tx(`Hisse başı satış fiyatı (${currency === 'USD' ? '$' : 'TL'})`, `Sale price per share (${currency === 'USD' ? '$' : 'TL'})`)}
              error={submitted || unitPrice ? priceError : undefined}
              hint={quote ? `${tx('Güncel fiyat', 'Current price')} ${formatPrice(quote.price, currency)}` : tx('Güncel fiyat yok; sattığın fiyatı yaz.', 'No current price; enter what you got.')}
              value={unitPrice}
              onChangeText={setUnitPrice}
              amountDecimals={4}
              keyboardType="decimal-pad"
              placeholder={tx('Örn: 340', 'Ex: 340')}
            />
            <View style={fStyles.field}>
              <Field
                label={tx('Satış tarihi', 'Sale date')}
                error={submitted || dateText ? dateError : undefined}
                value={dateText}
                onChangeText={setDateText}
                keyboardType="numbers-and-punctuation"
                placeholder="GG.AA.YYYY"
              />
              <ChipRow>
                <Chip label={tx('Bugün', 'Today')} onPress={() => setDateText(formatIsoDateTr(todayIso()))} />
              </ChipRow>
            </View>
            {!amountError && !priceError ? (
              <View style={styles.convertResult} accessibilityLiveRegion="polite">
                <FText style={styles.convertMain} selectable>{formatPrice(amountValue * priceValue, currency)}</FText>
                <FText style={fStyles.mutedText}>
                  {preview !== null && position.avgCost !== null
                    ? tx(
                      `Gerçekleşen kâr/zarar ≈ ${formatSignedPrice(preview, currency)} (ortalama maliyet ${formatPrice(position.avgCost, currency)})`,
                      `Realized P/L ≈ ${formatSignedPrice(preview, currency)} (average cost ${formatPrice(position.avgCost, currency)})`,
                    )
                    : tx('Alış fiyatı girilmediği için kâr/zarar hesaplanmaz.', 'No purchase price, so no profit/loss.')}
                </FText>
              </View>
            ) : null}
            <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={200} placeholder={tx('Örn: Kâr aldım', 'Ex: Took profit')} />
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={tx('Satışı kaydet', 'Save sale')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  indices: { gap: 10, paddingRight: 4 },
  indexCard: { width: 156, gap: 6, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  indexHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  indexName: { flexShrink: 1, color: homeColors.textPrimary, fontSize: 13, fontFamily: uiFonts.extrabold },
  stateText: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.bold },
  indexValue: { color: homeColors.textPrimary, fontSize: 17, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  indexFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  changePill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: homeColors.border },
  changeGood: { backgroundColor: homeColors.successSoft, borderColor: '#1F7A3D' },
  changeBad: { backgroundColor: homeColors.dangerSoft, borderColor: homeColors.overdueBorder },
  changeText: { fontSize: 11, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  badge: { width: 44, height: 34, borderRadius: uiRadius.sm, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10, fontFamily: uiFonts.extrabold },
  searchBox: { justifyContent: 'center' },
  searchInput: { paddingRight: 40 },
  searchClear: { position: 'absolute', right: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowInfo: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  rowPrice: { alignItems: 'flex-end', gap: 4 },
  rowPriceText: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  watchButton: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: homeColors.chipBorder, backgroundColor: homeColors.chip },
  watchButtonAdd: { borderColor: homeColors.chipActiveBorder, backgroundColor: homeColors.chipActive },
  watchButtonText: { color: homeColors.textSecondary, fontSize: 12, fontFamily: uiFonts.bold },
  group: { gap: 2 },
  groupTitle: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.6, textTransform: 'uppercase', paddingTop: 6 },
  term: { gap: 2, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  termTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  termText: { color: homeColors.textSecondary, fontSize: 13, lineHeight: 19 },
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  shareBar: { flexDirection: 'row', height: 8, borderRadius: 999, overflow: 'hidden', backgroundColor: homeColors.surfaceSecondary },
  holding: { gap: 8, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  holdingMain: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  holdingInfo: { flex: 1, minWidth: 0, gap: 2 },
  holdingTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  holdingValue: { alignItems: 'flex-end', gap: 4 },
  holdingValueText: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  holdingActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  strong: { fontFamily: uiFonts.extrabold },
  strongText: { color: homeColors.textPrimary, fontSize: 13, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  lots: { gap: 8 },
  lotRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: homeColors.border },
  lotInfo: { flex: 1, minWidth: 0, gap: 2 },
  lotTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  lotProfit: { fontSize: 13, fontFamily: uiFonts.extrabold },
  lotButtons: { flexDirection: 'row', gap: 6 },
  chartReadout: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, rowGap: 2 },
  chartValue: { color: homeColors.textPrimary, fontSize: 22, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  chart: { height: CHART_HEIGHT, width: '100%' },
  chartDot: { position: 'absolute', width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: homeColors.surface },
  chartLegend: { gap: 2 },
  chartLegendValue: { color: homeColors.textPrimary, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  chartPlaceholder: { height: CHART_HEIGHT, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  sheet: { flex: 1, backgroundColor: uiColors.background },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  sheetTitle: { flex: 1, color: homeColors.textPrimary, fontSize: 18, fontFamily: uiFonts.bold },
  sheetContent: { gap: 14, padding: 16, paddingBottom: 40 },
  detailHead: { gap: 4 },
  detailPrice: { color: homeColors.textPrimary, fontSize: 30, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: { flexGrow: 1, flexBasis: '45%', gap: 3, padding: 10, borderRadius: uiRadius.md, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  statLabel: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.4, textTransform: 'uppercase' },
  statValue: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  rangeBar: { height: 10, justifyContent: 'center', marginVertical: 2 },
  rangeDot: { position: 'absolute', top: 0, width: 10, height: 10, borderRadius: 5, backgroundColor: homeColors.textPrimary, borderWidth: 2, borderColor: homeColors.surfaceSecondary },
  dividendRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 4 },
  picked: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: uiRadius.md, backgroundColor: homeColors.panel, borderWidth: 1, borderColor: homeColors.panelBorder },
  pickerList: { borderRadius: uiRadius.md, backgroundColor: homeColors.panel, borderWidth: 1, borderColor: homeColors.panelBorder, overflow: 'hidden' },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  convertResult: { gap: 4, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.chipActive, borderWidth: 1, borderColor: homeColors.chipActiveBorder },
  convertMain: { color: homeColors.textPrimary, fontSize: 24, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
