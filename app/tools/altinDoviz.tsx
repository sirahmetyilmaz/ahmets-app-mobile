import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { formatIsoDateTr, parseUserDate } from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import { useMarketRates, type MarketRatesError } from '@/components/screens/wallet/useMarketRates';
import {
  HISTORY_RANGES,
  MARKET_WATCH_CODES,
  WALLET_ASSETS,
  WALLET_KEY,
  assetToTry,
  createLotId,
  createSaleId,
  formatAssetAmount,
  formatChangePercent,
  formatFeedTime,
  formatTrNumber,
  formatUnitPrice,
  getWalletAsset,
  historyChartGeometry,
  historyInRange,
  historyStats,
  marketSourceName,
  nearestPointIndex,
  normalizeWallet,
  previewSaleProfit,
  recordWalletSnapshot,
  roundAssetAmount,
  summarizeWallet,
  todayIso,
  tryToAsset,
  unitLabel,
  wouldOversell,
  type HistoryRange,
  type HoldingSummary,
  type MarketPrice,
  type MarketRates,
  type WalletAsset,
  type WalletAssetGroup,
  type WalletHistoryPoint,
  type WalletLot,
  type WalletSale,
  type WalletState,
} from '@/components/screens/wallet/walletCore';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import { formatTry, parseLocaleNumber } from '@/utils/numberFormat';

// Synced with the web app ('/altin-doviz'): '@Wallet:holdings' = { lots: [...], sales: [...], history: [{ date, value, cost? }] }.
// Model + formatting live in walletCore.ts (identical on web and mobile).

type Tx = (tr: string, en: string) => string;

const upsertLot = (state: WalletState, lot: WalletLot): WalletState => ({
  ...state,
  lots: state.lots.some((item) => item.id === lot.id) ? state.lots.map((item) => (item.id === lot.id ? lot : item)) : [...state.lots, lot],
});

const withoutEntries = (state: WalletState, lotIds: Set<string>, saleIds: Set<string>): WalletState => ({
  ...state,
  lots: state.lots.filter((lot) => !lotIds.has(lot.id)),
  sales: state.sales.filter((sale) => !saleIds.has(sale.id)),
});

type Removed<T> = { item: T; index: number }[];

/** Puts deleted lots/sales back at their old positions (skips ids that are already there). */
const restoreEntries = (state: WalletState, lots: Removed<WalletLot>, sales: Removed<WalletSale>): WalletState => {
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

const GOLD = '#F5C451';
const GOLD_SOFT = 'rgba(245, 196, 81, 0.14)';
const GREEN = '#7DD3A8';
const GREEN_SOFT = 'rgba(52, 211, 153, 0.12)';
const SILVER = '#CBD5E1';
const SILVER_SOFT = 'rgba(203, 213, 225, 0.12)';

const signedTry = (value: number) => `${value > 0.004 ? '+' : value < -0.004 ? '−' : ''}${formatTry(Math.abs(value))}`;
const toneOf = (value: number | null | undefined): 'good' | 'bad' | undefined =>
  value === null || value === undefined || Math.abs(value) < 0.005 ? undefined : value > 0 ? 'good' : 'bad';
const toneColor = (tone: 'good' | 'bad' | undefined) => (tone === 'good' ? homeColors.success : tone === 'bad' ? homeColors.danger : homeColors.textSecondary);

const groupLabel = (group: WalletAssetGroup, tx: Tx) =>
  group === 'gold' ? tx('altın', 'gold') : group === 'currency' ? tx('döviz', 'currency') : tx('gümüş ve diğer', 'silver & other');

const badgeText = (asset: WalletAsset) => {
  if (asset.group === 'currency') return (asset.symbol || asset.code).trim().slice(0, 3);
  if (asset.code === 'GUMUS') return 'Ag';
  if (asset.group === 'gold') return 'Au';
  return asset.code.slice(0, 2);
};

const badgeColors = (asset: WalletAsset) =>
  asset.group === 'gold' && asset.code !== 'GUMUS'
    ? { color: GOLD, backgroundColor: GOLD_SOFT, borderColor: 'rgba(245, 196, 81, 0.4)' }
    : asset.group === 'currency'
      ? { color: GREEN, backgroundColor: GREEN_SOFT, borderColor: 'rgba(52, 211, 153, 0.36)' }
      : { color: SILVER, backgroundColor: SILVER_SOFT, borderColor: 'rgba(203, 213, 225, 0.34)' };

const errorText = (error: MarketRatesError, tx: Tx) => {
  switch (error) {
    case 'config':
      return tx('Kur servisi ayarlı değil.', 'The rates service is not configured.');
    case 'notDeployed':
      return tx('Kur servisi henüz yayında değil (worker güncellenmeli).', 'The rates service is not deployed yet.');
    case 'auth':
      return tx('Güncel fiyatlar için hesabınla giriş yapmalısın.', 'Sign in to fetch current prices.');
    case 'stale':
      return tx('Kaynak şu an yanıt vermiyor; son alınan fiyatlar gösteriliyor.', 'The source is not responding; showing the last prices.');
    case 'failed':
      return tx('Fiyatlar alınamadı; son kaydedilen değerler gösteriliyor.', 'Prices could not be fetched; showing saved values.');
    default:
      return '';
  }
};

export default function AltinDovizScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const wallet = usePersistentJson(WALLET_KEY, normalizeWallet);
  const market = useMarketRates();
  const [dialog, setDialog] = useState<{ lot: WalletLot | null; asset?: string } | null>(null);
  const [saleFor, setSaleFor] = useState<string | null>(null);
  const rates = market.rates;
  const summary = useMemo(() => summarizeWallet(wallet.value, rates), [wallet.value, rates]);
  const lots = wallet.value.lots;
  const saleHolding = saleFor ? summary.holdings.find((holding) => holding.asset.code === saleFor) || null : null;
  const oversellMessage = tx('Bu değişiklikle satılan miktar elindekini aşar. Önce ilgili satışı sil.', 'This would leave more sold than bought. Delete the related sale first.');

  // The one automatic write: today's value snapshot for the chart, at most once a day, only from
  // fresh prices (< 1 hour, not stale) while something is held. update() is a no-op until hydrated
  // and when the producer returns the same state.
  const { hydrated, update: updateWallet } = wallet;
  useEffect(() => {
    if (!hydrated || !rates) return;
    updateWallet((current) => recordWalletSnapshot(current, rates, new Date()));
  }, [hydrated, rates, updateWallet, wallet.value]);

  const saveLot = (lot: WalletLot, isNew: boolean) => {
    let blocked = false;
    wallet.update((current) => {
      const next = upsertLot(current, lot);
      if (wouldOversell(current, next)) {
        blocked = true;
        return current;
      }
      return next;
    });
    if (blocked) {
      showSnackbar({ message: oversellMessage, tone: 'error' });
      return;
    }
    setDialog(null);
    haptic('success');
    const asset = getWalletAsset(lot.asset);
    showSnackbar({ message: isNew ? tx(`${formatAssetAmount(asset, lot.amount)} ${asset.short} eklendi.`, `${formatAssetAmount(asset, lot.amount)} ${asset.short} added.`) : tx('Alım güncellendi.', 'Purchase updated.'), tone: 'success' });
  };

  const saveSale = (sale: WalletSale) => {
    let blocked = false;
    wallet.update((current) => {
      const next = { ...current, sales: [...current.sales, sale] };
      if (wouldOversell(current, next)) {
        blocked = true;
        return current;
      }
      return next;
    });
    if (blocked) {
      showSnackbar({ message: tx('Elindekinden fazlasını satamazsın.', 'You cannot sell more than you hold.'), tone: 'error' });
      return;
    }
    setSaleFor(null);
    haptic('success');
    const asset = getWalletAsset(sale.asset);
    showSnackbar({ message: tx(`${formatAssetAmount(asset, sale.amount)} ${asset.short} satışı kaydedildi.`, `Sale of ${formatAssetAmount(asset, sale.amount)} ${asset.short} saved.`), tone: 'success' });
  };

  const deleteEntries = (lotIds: Set<string>, saleIds: Set<string>, message: string) => {
    let removedLots: Removed<WalletLot> = [];
    let removedSales: Removed<WalletSale> = [];
    let blocked = false;
    wallet.update((current) => {
      const next = withoutEntries(current, lotIds, saleIds);
      if (wouldOversell(current, next)) {
        blocked = true;
        return current;
      }
      removedLots = current.lots.map((item, index) => ({ item, index })).filter(({ item }) => lotIds.has(item.id));
      removedSales = current.sales.map((item, index) => ({ item, index })).filter(({ item }) => saleIds.has(item.id));
      return removedLots.length || removedSales.length ? next : current;
    });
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
          wallet.update((current) => {
            const restored = restoreEntries(current, lotsToRestore, salesToRestore);
            if (wouldOversell(current, restored)) {
              undoBlocked = true;
              return current;
            }
            return restored;
          });
          if (undoBlocked) showSnackbar({ message: tx('Geri alınamadı: alımlar değiştiği için satılan miktar elindekini aşar.', 'Could not undo: purchases changed and the sale would exceed them.'), tone: 'error' });
        },
      },
    });
  };

  const deleteLots = (ids: Set<string>, message: string) => deleteEntries(ids, new Set(), message);

  const confirmDeleteHolding = (holding: HoldingSummary) => {
    const lotIds = new Set(holding.lots.map((lot) => lot.id));
    const saleIds = new Set(holding.sales.map((sale) => sale.id));
    const message = tx(`${holding.asset.label} silindi.`, `${holding.asset.label} deleted.`);
    if (holding.lots.length + holding.sales.length < 2) {
      deleteEntries(lotIds, saleIds, message);
      return;
    }
    const salesText = holding.sales.length ? tx(` ve ${holding.sales.length} satış`, ` and ${holding.sales.length} sales`) : '';
    Alert.alert(
      tx('Varlık silinsin mi?', 'Delete holding?'),
      tx(`${holding.asset.label} için ${holding.lots.length} alım${salesText} silinecek.`, `${holding.lots.length} purchases${salesText} of ${holding.asset.label} will be deleted.`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteEntries(lotIds, saleIds, message) },
      ],
    );
  };

  const dayBase = summary.dayChange !== null ? summary.totalValue - summary.dayChange : 0;
  const shares = (['gold', 'currency', 'other'] as WalletAssetGroup[])
    .map((group) => ({ group, percent: summary.totalValue > 0 ? (summary.valueByGroup[group] / summary.totalValue) * 100 : 0 }))
    .filter((share) => share.percent > 0.05)
    .sort((a, b) => b.percent - a.percent);

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Altın & Döviz', 'Gold & FX')} icon="trending-up-outline" subtitle={tx('Altınların ve dövizlerin güncel kurla kaç TL ediyor.', 'What your gold and currencies are worth today.')} />

        <KpiRow>
          <Kpi
            label={tx('Toplam değer', 'Total value')}
            value={formatTry(summary.totalValue)}
            tone="accent"
            sub={lots.length
              ? tx(`${summary.heldCount} varlık · bozdurma fiyatıyla${summary.unpricedCount ? ` · ${summary.unpricedCount} fiyatsız` : ''}`, `${summary.heldCount} holdings · at sell-back price`)
              : tx('Henüz varlık eklenmedi', 'Nothing added yet')}
          />
          <Kpi
            label={tx('Bugün', 'Today')}
            value={summary.dayChange !== null ? signedTry(summary.dayChange) : '--'}
            tone={toneOf(summary.dayChange)}
            sub={summary.dayChange !== null && dayBase > 0 ? formatChangePercent((summary.dayChange / dayBase) * 100) : tx('Önceki kapanışa göre', 'Since previous close')}
          />
          <Kpi
            label={summary.salesCount ? tx('Kâr / zarar (eldeki)', 'Unrealized P/L') : tx('Kâr / zarar', 'Profit / loss')}
            value={summary.totalProfit !== null ? signedTry(summary.totalProfit) : '--'}
            tone={toneOf(summary.totalProfit)}
            sub={summary.totalProfit !== null && summary.profitPercent !== null
              ? `${formatChangePercent(summary.profitPercent)} · ${tx('maliyet', 'cost')} ${formatTry(summary.totalCost)}`
              : tx('Alış fiyatı girilen alımlar', 'Purchases with a cost')}
          />
          {summary.salesCount ? (
            <Kpi
              label={tx('Gerçekleşen K/Z', 'Realized P/L')}
              value={summary.realizedProfit !== null ? signedTry(summary.realizedProfit) : '--'}
              tone={toneOf(summary.realizedProfit)}
              sub={summary.realizedProfit !== null
                ? tx(`${summary.salesCount} satış · ortalama maliyetle`, `${summary.salesCount} sales · average cost`)
                : tx(`${summary.salesCount} satış · alış fiyatı yok`, `${summary.salesCount} sales · no cost`)}
            />
          ) : null}
          <Kpi
            label={tx('Dağılım', 'Mix')}
            value={shares.length ? `%${formatTrNumber(shares[0].percent, 0)} ${groupLabel(shares[0].group, tx)}` : '--'}
            sub={shares.length > 1 ? shares.slice(1).map((share) => `%${formatTrNumber(share.percent, 0)} ${groupLabel(share.group, tx)}`).join(' · ') : undefined}
          />
        </KpiRow>

        <FinanceSection
          title={tx('Varlıklarım', 'My holdings')}
          icon="wallet-outline"
          actions={<SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => setDialog({ lot: null })} disabled={!wallet.hydrated} />}
        >
          <RateStatus rates={rates} loading={market.loading} error={market.error} onRefresh={() => void market.refresh(true)} tx={tx} />
          {shares.length > 1 ? (
            <View style={styles.shareBar}>
              {shares.map((share) => (
                <View key={share.group} style={{ flex: share.percent, backgroundColor: share.group === 'gold' ? GOLD : share.group === 'currency' ? GREEN : SILVER }} />
              ))}
            </View>
          ) : null}
          {wallet.hydrated && lots.length === 0 ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Cüzdanın boş', 'Your wallet is empty')}</FText>
              <FText style={fStyles.emptyText}>{tx('Elindeki altınları ve dövizleri ekle; güncel fiyatla kaç TL ettiğini, alış fiyatını girersen kâr/zararını gösteririm.', 'Add your gold and currencies to see their value and, with a cost, your profit.')}</FText>
              <AppButton title={tx('İlk varlığı ekle', 'Add the first one')} onPress={() => setDialog({ lot: null })} leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />} />
            </View>
          ) : null}
          {summary.holdings.map((holding) => (
            <HoldingCard
              key={holding.asset.code}
              holding={holding}
              tx={tx}
              onAdd={() => setDialog({ lot: null, asset: holding.asset.code })}
              onSell={() => setSaleFor(holding.asset.code)}
              onEditLot={(lot) => setDialog({ lot })}
              onDeleteLot={(lot) => deleteLots(new Set([lot.id]), tx(`${formatAssetAmount(holding.asset, lot.amount)} ${holding.asset.short} silindi.`, 'Purchase deleted.'))}
              onDeleteSale={(sale) => deleteEntries(new Set(), new Set([sale.id]), tx(`${formatAssetAmount(holding.asset, sale.amount)} ${holding.asset.short} satışı silindi.`, 'Sale deleted.'))}
              onDeleteAll={() => confirmDeleteHolding(holding)}
            />
          ))}
        </FinanceSection>

        {wallet.value.history.length || summary.heldCount ? <HistorySection history={wallet.value.history} tx={tx} /> : null}

        <MarketSection rates={rates} tx={tx} onAdd={(code) => setDialog({ lot: null, asset: code })} />
        <ConverterSection rates={rates} tx={tx} />

        <FText style={fStyles.disclaimer}>
          {tx('Fiyatlar serbest piyasa verisidir ve birkaç dakika gecikebilir; kuyumcu ve banka fiyatları farklı olabilir. Değer, bozdurma (alış) fiyatıyla hesaplanır. Yatırım tavsiyesi değildir.', 'Prices are free-market data and may be delayed; jeweller and bank prices differ. Values use the buy-back price. Not investment advice.')}
        </FText>
      </ScrollView>

      {saleHolding ? <SaleFormModal holding={saleHolding} tx={tx} onClose={() => setSaleFor(null)} onSave={saveSale} /> : null}

      {dialog ? (
        <LotFormModal
          initial={dialog.lot}
          initialAsset={dialog.asset}
          rates={rates}
          tx={tx}
          onClose={() => setDialog(null)}
          onSave={(lot) => saveLot(lot, !dialog.lot)}
        />
      ) : null}
    </AppScreen>
  );
}

function RateStatus({ rates, loading, error, onRefresh, tx }: { rates: MarketRates | null; loading: boolean; error: MarketRatesError; onRefresh: () => void; tx: Tx }) {
  const feedTime = rates ? formatFeedTime(rates.updatedAt) : '';
  const message = errorText(error, tx)
    || (rates ? `${tx('Fiyat zamanı', 'Price time')}: ${feedTime || tx('bilinmiyor', 'unknown')}` : loading ? tx('Güncel fiyatlar alınıyor...', 'Fetching prices...') : tx('Henüz fiyat alınmadı.', 'No prices yet.'));
  return (
    <View style={fStyles.panel}>
      <ChipRow>
        <SmallButton label={loading ? tx('Alınıyor...', 'Loading...') : tx('Fiyatları yenile', 'Refresh prices')} icon="refresh" onPress={onRefresh} disabled={loading} />
        {rates ? <Chip label={`${tx('Kaynak', 'Source')}: ${marketSourceName(rates.source)}${rates.source === 'tcmb' ? tx(' (altın yok)', ' (no gold)') : ''}${rates.stale ? tx(' · son alınan', ' · last known') : ''}`} tone={rates.source === 'tcmb' || rates.stale ? 'warn' : 'ok'} /> : null}
      </ChipRow>
      <FText style={fStyles.mutedText} accessibilityLiveRegion="polite">{message}</FText>
    </View>
  );
}

function HoldingCard({ holding, tx, onAdd, onSell, onEditLot, onDeleteLot, onDeleteSale, onDeleteAll }: {
  holding: HoldingSummary;
  tx: Tx;
  onAdd: () => void;
  onSell: () => void;
  onEditLot: (lot: WalletLot) => void;
  onDeleteLot: (lot: WalletLot) => void;
  onDeleteSale: (sale: WalletSale) => void;
  onDeleteAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);
  const { asset, price } = holding;
  const badge = badgeColors(asset);
  const changeTone = toneOf(price?.change ?? null);
  const sortedLots = useMemo(
    () => [...holding.lots].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt),
    [holding.lots],
  );
  const sortedSales = useMemo(() => [...holding.saleResults].reverse(), [holding.saleResults]);
  return (
    <View style={styles.holding}>
      <View style={styles.holdingMain}>
        <View style={[styles.badge, { backgroundColor: badge.backgroundColor, borderColor: badge.borderColor }]}>
          <FText style={[styles.badgeText, { color: badge.color }]}>{badgeText(asset)}</FText>
        </View>
        <View style={styles.holdingInfo}>
          <FText style={styles.holdingTitle} numberOfLines={1}>{asset.label}</FText>
          <FText style={fStyles.mutedText}>
            {holding.amount > 0 ? formatAssetAmount(asset, holding.amount) : tx('Tamamı satıldı', 'All sold')}
            {holding.soldAmount > 0 && holding.amount > 0 ? ` (${formatAssetAmount(asset, holding.soldAmount)} ${tx('satıldı', 'sold')})` : ''}
            {' · '}{price ? `${tx('alış', 'buy')} ${formatUnitPrice(price.buying)}` : tx('güncel fiyat yok', 'no price')}
          </FText>
        </View>
        <View style={styles.holdingValue}>
          <FText style={styles.holdingValueText} selectable>{holding.value !== null ? formatTry(holding.value) : '—'}</FText>
          {price && price.change !== null ? (
            <View style={[styles.changePill, changeTone === 'good' ? styles.changeGood : changeTone === 'bad' ? styles.changeBad : null]}>
              <FText style={[styles.changeText, { color: toneColor(changeTone) }]}>{formatChangePercent(price.change)}</FText>
            </View>
          ) : null}
        </View>
      </View>
      {holding.profit !== null ? (
        <FText style={fStyles.mutedText}>
          {tx('Kâr/zarar', 'P/L')}: <FText style={{ color: toneColor(toneOf(holding.profit)), fontFamily: uiFonts.extrabold }}>{signedTry(holding.profit)}</FText>
          {holding.profitPercent !== null ? ` (${formatChangePercent(holding.profitPercent)})` : ''}
          {` · ${tx('maliyet', 'cost')} ${formatTry(holding.cost)}`}
          {holding.avgCost !== null ? ` (${tx('ort.', 'avg')} ${formatUnitPrice(holding.avgCost)})` : ''}
          {holding.costedAmount < holding.amount - 1e-6 ? ` · ${formatAssetAmount(asset, holding.costedAmount)} ${tx('için', 'covered')}` : ''}
        </FText>
      ) : null}
      {holding.realizedProfit !== null ? (
        <FText style={fStyles.mutedText}>
          {tx('Gerçekleşen', 'Realized')}: <FText style={{ color: toneColor(toneOf(holding.realizedProfit)), fontFamily: uiFonts.extrabold }}>{signedTry(holding.realizedProfit)}</FText>
          {` · ${holding.sales.length} ${tx('satış', 'sales')}`}
        </FText>
      ) : null}
      <View style={styles.holdingActions}>
        <SmallButton label={open ? tx('Alımları gizle', 'Hide purchases') : `${tx('Alımlar', 'Purchases')} (${holding.lots.length})`} icon={open ? 'chevron-up' : 'chevron-down'} onPress={() => setOpen((value) => !value)} />
        {holding.sales.length ? (
          <SmallButton label={salesOpen ? tx('Satışları gizle', 'Hide sales') : `${tx('Satışlar', 'Sales')} (${holding.sales.length})`} icon={salesOpen ? 'chevron-up' : 'chevron-down'} onPress={() => setSalesOpen((value) => !value)} />
        ) : null}
        <SmallButton label={tx('Alım ekle', 'Add')} icon="add" onPress={onAdd} />
        <SmallButton label={tx('Sat', 'Sell')} icon="cash-outline" onPress={onSell} disabled={holding.amount <= 0} />
        <SmallButton icon="trash-outline" danger onPress={onDeleteAll} accessibilityLabel={tx(`${asset.label} sil`, `Delete ${asset.label}`)} />
      </View>
      {salesOpen && sortedSales.length ? (
        <View style={styles.lots}>
          {sortedSales.map((result) => {
            const { sale, profit } = result;
            return (
              <View key={sale.id} style={styles.lotRow}>
                <View style={styles.lotInfo}>
                  <FText style={styles.lotTitle}>
                    {`${tx('Satış', 'Sale')} ${formatAssetAmount(asset, sale.amount)} · ${sale.date ? formatIsoDateTr(sale.date) : tx('Tarihsiz', 'No date')}`}
                  </FText>
                  <FText style={fStyles.mutedText}>
                    {sale.unitPrice !== undefined ? `${tx('Fiyat', 'Price')} ${formatUnitPrice(sale.unitPrice)}` : tx('Fiyat yok', 'No price')}
                    {result.proceeds !== null ? ` · ${formatTry(result.proceeds)}` : ''}
                  </FText>
                  {profit !== null ? (
                    <FText style={[styles.lotProfit, { color: toneColor(toneOf(profit)) }]}>
                      {signedTry(profit)}
                      <FText style={fStyles.mutedText}>
                        {result.avgCost !== null ? ` · ${tx('ort. maliyet', 'avg cost')} ${formatUnitPrice(result.avgCost)}` : ''}
                        {result.partial ? ` · ${tx('kısmi', 'partial')}` : ''}
                      </FText>
                    </FText>
                  ) : null}
                  {sale.note ? <FText style={fStyles.mutedText} numberOfLines={2}>{sale.note}</FText> : null}
                </View>
                <View style={styles.lotButtons}>
                  <SmallButton icon="trash-outline" danger onPress={() => onDeleteSale(sale)} accessibilityLabel={tx('Satışı sil', 'Delete sale')} />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      {open ? (
        <View style={styles.lots}>
          {sortedLots.map((lot) => {
            const lotValue = price ? assetToTry(lot.amount, price) : null;
            const lotProfit = lotValue !== null && lot.unitCost !== undefined ? lotValue - lot.amount * lot.unitCost : null;
            return (
              <View key={lot.id} style={styles.lotRow}>
                <View style={styles.lotInfo}>
                  <FText style={styles.lotTitle}>
                    {formatAssetAmount(asset, lot.amount)} · {lot.date ? formatIsoDateTr(lot.date) : tx('Tarihsiz', 'No date')}
                  </FText>
                  <FText style={fStyles.mutedText}>
                    {lot.unitCost !== undefined ? `${tx('Alış', 'Cost')} ${formatUnitPrice(lot.unitCost)}` : tx('Alış fiyatı yok', 'No cost')}
                    {lotValue !== null ? ` · ${tx('şimdi', 'now')} ${formatTry(lotValue)}` : ''}
                  </FText>
                  {lotProfit !== null ? <FText style={[styles.lotProfit, { color: toneColor(toneOf(lotProfit)) }]}>{signedTry(lotProfit)}</FText> : null}
                  {lot.note ? <FText style={fStyles.mutedText} numberOfLines={2}>{lot.note}</FText> : null}
                </View>
                <View style={styles.lotButtons}>
                  <SmallButton icon="create-outline" onPress={() => onEditLot(lot)} accessibilityLabel={tx('Düzenle', 'Edit')} />
                  <SmallButton icon="trash-outline" danger onPress={() => onDeleteLot(lot)} accessibilityLabel={tx('Sil', 'Delete')} />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const CHART_HEIGHT = 160;

function HistorySection({ history, tx }: { history: WalletHistoryPoint[]; tx: Tx }) {
  const [range, setRange] = useState<HistoryRange>('3M');
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const today = todayIso();
  const points = useMemo(() => historyInRange(history, range, today), [history, range, today]);
  const stats = historyStats(points);
  const geometry = useMemo(() => historyChartGeometry(points, width, CHART_HEIGHT, 10), [points, width]);
  const activeIndex = active !== null && active < points.length ? active : null;
  const shown = activeIndex !== null ? points[activeIndex] : stats?.last;
  const shownChange = shown && stats ? shown.value - stats.first.value : null;
  const shownPercent = shownChange !== null && stats && stats.first.value > 0 ? (shownChange / stats.first.value) * 100 : null;
  const markerIndex = activeIndex ?? points.length - 1;
  const pick = (x: number) => {
    if (geometry.xs.length) setActive(nearestPointIndex(geometry.xs, x));
  };

  return (
    <FinanceSection title={tx('Değer geçmişi', 'Value history')} icon="trending-up-outline">
      <ChipRow>
        {HISTORY_RANGES.map((item) => (
          <Chip
            key={item.key}
            label={item.key === 'ALL' ? tx('Tümü', 'All') : item.key === '1Y' ? tx('1Y', '1Y') : tx(item.label, item.label.replace('A', 'M'))}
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
            ? tx('Bu aralıkta grafik için yeterli gün yok. Değer her gün güncel fiyatlarla bir kez kaydedilir.', 'Not enough days in this range yet. The value is saved once a day with current prices.')
            : tx('Toplam değerin her gün güncel fiyatlarla bir kez kaydedilir; birkaç gün sonra grafik burada görünür.', 'Your total value is saved once a day; the chart appears after a few days.')}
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
          <View
            style={styles.chart}
            onLayout={(event) => setWidth(Math.max(0, Math.floor(event.nativeEvent.layout.width)))}
            onStartShouldSetResponder={() => true}
            onResponderGrant={(event) => pick(event.nativeEvent.locationX)}
            onResponderMove={(event) => pick(event.nativeEvent.locationX)}
            onResponderTerminationRequest={() => true}
            accessible
            accessibilityRole="image"
            accessibilityLabel={tx(
              `Toplam değer ${formatIsoDateTr(stats.first.date)} tarihinde ${formatTry(stats.first.value)}, ${formatIsoDateTr(stats.last.date)} tarihinde ${formatTry(stats.last.value)}.`,
              `Total value ${formatTry(stats.first.value)} on ${formatIsoDateTr(stats.first.date)}, ${formatTry(stats.last.value)} on ${formatIsoDateTr(stats.last.date)}.`,
            )}
          >
            {width > 0 ? (
              <Svg width={width} height={CHART_HEIGHT}>
                <Defs>
                  <LinearGradient id="walletChartFill" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={GOLD} stopOpacity={0.32} />
                    <Stop offset="1" stopColor={GOLD} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Path d={geometry.area} fill="url(#walletChartFill)" />
                <Path d={geometry.line} fill="none" stroke={GOLD} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {activeIndex !== null ? (
                  <Line x1={geometry.xs[activeIndex]} x2={geometry.xs[activeIndex]} y1={0} y2={CHART_HEIGHT} stroke={homeColors.textSecondary} strokeWidth={1} strokeDasharray="3 3" />
                ) : null}
              </Svg>
            ) : null}
            {width > 0 && geometry.xs.length ? (
              <View pointerEvents="none" style={[styles.chartDot, { left: geometry.xs[markerIndex] - 5, top: geometry.ys[markerIndex] - 5 }]} />
            ) : null}
          </View>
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
          <FText style={fStyles.mutedText}>{tx('Günlük kayıtlar bozdurma fiyatıyla toplam değerdir; alım ve satışlar da değeri değiştirir.', 'Daily totals at buy-back prices; purchases and sales also change the value.')}</FText>
        </>
      )}
    </FinanceSection>
  );
}

function SaleFormModal({ holding, tx, onClose, onSave }: { holding: HoldingSummary; tx: Tx; onClose: () => void; onSave: (sale: WalletSale) => void }) {
  const { asset, price } = holding;
  const [amount, setAmount] = useState('');
  const [unitPrice, setUnitPrice] = useState(price ? formatTrNumber(price.buying, price.buying < 10 ? 4 : 2) : '');
  const [dateText, setDateText] = useState(formatIsoDateTr(todayIso()));
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const amountValue = parseLocaleNumber(amount);
  const amountError = !amount.trim()
    ? tx('Miktar gerekli.', 'Amount is required.')
    : !Number.isFinite(amountValue) || amountValue <= 0
      ? tx('Geçerli bir miktar gir.', 'Enter a valid amount.')
      : asset.decimals === 0 && !Number.isInteger(amountValue)
        ? tx('Adet tam sayı olmalı.', 'Pieces must be a whole number.')
        : roundAssetAmount(asset, amountValue) > holding.amount + 1e-9
          ? tx(`Elinde ${formatAssetAmount(asset, holding.amount)} var; daha fazlasını satamazsın.`, `You hold ${formatAssetAmount(asset, holding.amount)}; you cannot sell more.`)
          : undefined;
  const priceValue = parseLocaleNumber(unitPrice);
  const priceError = !unitPrice.trim()
    ? tx('Satış fiyatı gerekli.', 'Sale price is required.')
    : !Number.isFinite(priceValue) || priceValue <= 0 || priceValue > 1e9
      ? tx('Geçerli bir fiyat gir (örn. 10.500).', 'Enter a valid price.')
      : undefined;
  const isoDate = dateText.trim() ? parseUserDate(dateText) : null;
  const dateError = !isoDate
    ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.')
    : isoDate > todayIso()
      ? tx('Gelecek bir tarih olamaz.', 'Cannot be in the future.')
      : undefined;
  const preview = !amountError && !priceError ? previewSaleProfit(holding, roundAssetAmount(asset, amountValue), priceValue) : null;

  const submit = () => {
    setSubmitted(true);
    if (amountError || priceError || dateError || !isoDate) return;
    const sale: WalletSale = {
      id: createSaleId(),
      asset: asset.code,
      amount: roundAssetAmount(asset, amountValue),
      unitPrice: Math.round(priceValue * 10000) / 10000,
      date: isoDate,
      createdAt: Date.now(),
    };
    const trimmedNote = note.trim().slice(0, 200);
    if (trimmedNote) sale.note = trimmedNote;
    onSave(sale);
  };

  const amountLabel = asset.unit === 'currency' ? `${tx('Tutar', 'Amount')} (${asset.code})` : asset.unit === 'gr' ? tx('Miktar (gram)', 'Amount (grams)') : tx('Adet', 'Pieces');

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{tx(`${asset.short} sat (bozdur)`, `Sell ${asset.short}`)}</FText>
            <View style={fStyles.field}>
              <Field
                label={amountLabel}
                error={submitted || amount ? amountError : undefined}
                hint={`${tx('Elinde', 'You hold')} ${formatAssetAmount(asset, holding.amount)}`}
                value={amount}
                onChangeText={setAmount}
                amountDecimals={asset.decimals} keyboardType="decimal-pad"
                placeholder={asset.unit === 'adet' ? tx('Örn: 1', 'Ex: 1') : tx('Örn: 5', 'Ex: 5')}
              />
              <ChipRow>
                <Chip label={tx('Tümü', 'All')} onPress={() => setAmount(formatTrNumber(holding.amount, asset.decimals))} />
              </ChipRow>
            </View>
            <Field
              label={asset.unit === 'gr' ? tx('Gram satış fiyatı (TL)', 'Price per gram (TL)') : asset.unit === 'adet' ? tx('Adet satış fiyatı (TL)', 'Price per piece (TL)') : tx('Satış kuru (TL)', 'Rate (TL)')}
              error={submitted || unitPrice ? priceError : undefined}
              hint={price ? `${tx('Güncel alış (bozdurma) fiyatı', 'Current buy-back price')} ${formatUnitPrice(price.buying)}` : tx('Güncel fiyat yok; aldığın fiyatı yaz.', 'No current price; enter what you got.')}
              value={unitPrice}
              onChangeText={setUnitPrice}
              amountDecimals={4} keyboardType="decimal-pad"
              placeholder={tx('Örn: 10.500', 'Ex: 10500')}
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
                <FText style={styles.convertMain} selectable>{formatTry(roundAssetAmount(asset, amountValue) * priceValue)}</FText>
                <FText style={fStyles.mutedText}>
                  {preview !== null && holding.avgCost !== null
                    ? tx(`Gerçekleşen kâr/zarar ≈ ${signedTry(preview)} (ortalama maliyet ${formatUnitPrice(holding.avgCost)})`, `Realized P/L ≈ ${signedTry(preview)} (average cost ${formatUnitPrice(holding.avgCost)})`)
                    : tx('Alış fiyatı girilmediği için kâr/zarar hesaplanmaz.', 'No purchase cost, so no profit/loss.')}
                </FText>
              </View>
            ) : null}
            <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={200} placeholder={tx('Örn: Kuyumcuda bozdurdum', 'Ex: Sold at the jeweller')} />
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

function MarketSection({ rates, tx, onAdd }: { rates: MarketRates | null; tx: Tx; onAdd: (code: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const available = WALLET_ASSETS.filter((asset) => rates?.rates[asset.code]);
  const watch = available.filter((asset) => MARKET_WATCH_CODES.includes(asset.code));
  const rest = available.filter((asset) => !MARKET_WATCH_CODES.includes(asset.code));
  const rows = showAll ? [...watch, ...rest] : watch;
  return (
    <FinanceSection title={tx('Güncel fiyatlar', 'Current prices')} icon="pricetags-outline">
      {!rates ? <FText style={fStyles.emptyText}>{tx('Fiyatlar alınınca burada görünecek.', 'Prices will appear here.')}</FText> : null}
      {rows.map((asset) => {
        const price = rates?.rates[asset.code] as MarketPrice;
        const tone = toneOf(price.change);
        return (
          <View key={asset.code} style={styles.marketRow}>
            <FText style={styles.marketName} numberOfLines={1}>{asset.short}</FText>
            <View style={styles.marketPrices}>
              <FText style={styles.marketBuy}>{formatUnitPrice(price.buying)}</FText>
              <FText style={styles.marketSell}>{formatUnitPrice(price.selling)}</FText>
            </View>
            <FText style={[styles.marketChange, { color: toneColor(tone) }]}>{price.change !== null ? formatChangePercent(price.change) : '—'}</FText>
            <Pressable
              onPress={() => onAdd(asset.code)}
              style={({ pressed }) => [styles.marketAdd, pressed ? fStyles.pressed : null]}
              accessibilityRole="button"
              accessibilityLabel={tx(`${asset.label} ekle`, `Add ${asset.label}`)}
              hitSlop={6}
            >
              <Ionicons name="add" size={18} color={homeColors.accent} />
            </Pressable>
          </View>
        );
      })}
      {rest.length ? (
        <SmallButton label={showAll ? tx('Daha az göster', 'Show less') : `${tx('Tüm fiyatlar', 'All prices')} (${available.length})`} icon={showAll ? 'chevron-up' : 'chevron-down'} onPress={() => setShowAll((value) => !value)} />
      ) : null}
      <FText style={fStyles.mutedText}>{tx('Üstteki alış: senden alınan fiyat (bozdurma). Alttaki satış: senin ödediğin fiyat.', 'Top: buy-back price. Bottom: the price you pay.')}</FText>
    </FinanceSection>
  );
}

function AssetPicker({ value, onChange, tx }: { value: string; onChange: (code: string) => void; tx: Tx }) {
  const [open, setOpen] = useState(false);
  const asset = getWalletAsset(value);
  const groups: { group: WalletAssetGroup; title: string }[] = [
    { group: 'gold', title: tx('Altın', 'Gold') },
    { group: 'currency', title: tx('Döviz', 'Currency') },
    { group: 'other', title: tx('Diğer', 'Other') },
  ];
  return (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{tx('Varlık', 'Asset')}</FText>
      <Pressable
        style={({ pressed }) => [styles.pickerButton, pressed ? fStyles.pressed : null]}
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${tx('Varlık', 'Asset')}: ${asset.label}`}
      >
        <FText style={styles.pickerText} numberOfLines={1}>{asset.label}</FText>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={homeColors.textSecondary} />
      </Pressable>
      {open ? (
        <View style={styles.pickerList}>
          {groups.map(({ group, title }) => (
            <View key={group} style={styles.pickerGroup}>
              <FText style={styles.pickerGroupTitle}>{title}</FText>
              <ChipRow>
                {WALLET_ASSETS.filter((item) => item.group === group).map((item) => (
                  <Chip key={item.code} label={item.short} active={item.code === value} onPress={() => { onChange(item.code); setOpen(false); }} />
                ))}
              </ChipRow>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ConverterSection({ rates, tx }: { rates: MarketRates | null; tx: Tx }) {
  const [mode, setMode] = useState<'toTry' | 'fromTry'>('toTry');
  const [code, setCode] = useState('CEYREKALTIN');
  const [text, setText] = useState('');
  const asset = getWalletAsset(code);
  const price = rates?.rates[code] || null;
  const value = parseLocaleNumber(text);
  const valid = Number.isFinite(value) && value > 0;
  let result: { main: string; sub: string } | null = null;
  if (valid && price) {
    if (mode === 'toTry') {
      result = { main: formatTry(assetToTry(value, price)), sub: tx(`Bozdurursan. Satın almak istersen: ${formatTry(value * price.selling)}`, `If you sell. To buy: ${formatTry(value * price.selling)}`) };
    } else {
      const units = tryToAsset(value, price);
      const whole = asset.decimals === 0 ? Math.floor(units) : null;
      result = {
        main: asset.decimals === 0 ? `${formatTrNumber(units, 2)} ${tx('adet', 'pcs')}` : formatAssetAmount(asset, roundAssetAmount(asset, units)),
        sub: whole !== null
          ? whole > 0
            ? tx(`Tam ${whole} adet alınır, ${formatTry(value - whole * price.selling)} artar.`, `${whole} whole pieces, ${formatTry(value - whole * price.selling)} left.`)
            : tx(`1 adet için ${formatTry(price.selling - value)} daha gerekir.`, `${formatTry(price.selling - value)} more needed for one.`)
          : `${tx('Satış fiyatı', 'Sell price')} ${formatUnitPrice(price.selling)}`,
      };
    }
  }
  return (
    <FinanceSection title={tx('Hızlı hesap', 'Quick calc')} icon="calculator-outline">
      <ChipRow>
        <Chip label={tx('Elimdeki kaç TL?', 'What is mine worth?')} active={mode === 'toTry'} onPress={() => setMode('toTry')} />
        <Chip label={tx('Bu parayla ne alırım?', 'What can I buy?')} active={mode === 'fromTry'} onPress={() => setMode('fromTry')} />
      </ChipRow>
      <AssetPicker value={code} onChange={setCode} tx={tx} />
      <Field
        label={mode === 'toTry' ? `${tx('Miktar', 'Amount')} (${unitLabel(asset)})` : tx('Tutar (TL)', 'Amount (TL)')}
        error={text && !valid ? tx('Geçerli bir sayı gir.', 'Enter a valid number.') : undefined}
        value={text}
        onChangeText={setText}
        amountDecimals={3} keyboardType="decimal-pad"
        placeholder={mode === 'toTry' ? tx('Örn: 3', 'Ex: 3') : tx('Örn: 25.000', 'Ex: 25000')}
      />
      {result ? (
        <View style={styles.convertResult} accessibilityLiveRegion="polite">
          <FText style={styles.convertMain} selectable>{result.main}</FText>
          <FText style={fStyles.mutedText}>{result.sub}</FText>
        </View>
      ) : (
        <FText style={fStyles.mutedText}>{price ? tx('Miktarı yazınca sonuç burada görünür.', 'Type an amount to see the result.') : tx('Bu varlığın güncel fiyatı yok.', 'No current price for this asset.')}</FText>
      )}
    </FinanceSection>
  );
}

const amountInputText = (value: number | undefined, decimals: number) => (value === undefined ? '' : formatTrNumber(value, decimals));

function LotFormModal({ initial, initialAsset, rates, tx, onClose, onSave }: {
  initial: WalletLot | null;
  initialAsset?: string;
  rates: MarketRates | null;
  tx: Tx;
  onClose: () => void;
  onSave: (lot: WalletLot) => void;
}) {
  const [code, setCode] = useState(initial?.asset || initialAsset || 'GRA');
  const asset = getWalletAsset(code);
  const [amount, setAmount] = useState(amountInputText(initial?.amount, 3));
  const [costMode, setCostMode] = useState<'unit' | 'total'>('unit');
  const [cost, setCost] = useState(amountInputText(initial?.unitCost, 4));
  const [dateText, setDateText] = useState(initial?.date ? formatIsoDateTr(initial.date) : initial ? '' : formatIsoDateTr(todayIso()));
  const [note, setNote] = useState(initial?.note || '');
  const [submitted, setSubmitted] = useState(false);
  const price = rates?.rates[code] || null;

  const amountValue = parseLocaleNumber(amount);
  const amountError = !amount.trim()
    ? tx('Miktar gerekli.', 'Amount is required.')
    : !Number.isFinite(amountValue) || amountValue <= 0 || amountValue > 1e9
      ? tx('Geçerli bir miktar gir (örn. 2 ya da 12,5).', 'Enter a valid amount.')
      : asset.decimals === 0 && !Number.isInteger(amountValue)
        ? tx('Adet tam sayı olmalı.', 'Pieces must be a whole number.')
        : undefined;
  const costValue = cost.trim() ? parseLocaleNumber(cost) : null;
  const costError = costValue !== null && (!Number.isFinite(costValue) || costValue <= 0 || costValue > 1e10) ? tx('Geçerli bir tutar gir (örn. 10.500).', 'Enter a valid amount.') : undefined;
  const unitCost = costValue !== null && !costError ? (costMode === 'total' ? (!amountError ? costValue / amountValue : null) : costValue) : null;
  const isoDate = dateText.trim() ? parseUserDate(dateText) : null;
  const dateError = dateText.trim() && !isoDate ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.') : isoDate && isoDate > todayIso() ? tx('Gelecek bir tarih olamaz.', 'Cannot be in the future.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (amountError || costError || dateError) return;
    const lot: WalletLot & Record<string, unknown> = {
      ...(initial || {}),
      id: initial?.id || createLotId(),
      asset: code,
      amount: roundAssetAmount(asset, amountValue),
      createdAt: initial?.createdAt || Date.now(),
    };
    if (unitCost !== null && unitCost > 0) lot.unitCost = Math.round(unitCost * 10000) / 10000;
    else delete lot.unitCost;
    if (isoDate) lot.date = isoDate;
    else delete lot.date;
    const trimmedNote = note.trim().slice(0, 200);
    if (trimmedNote) lot.note = trimmedNote;
    else delete lot.note;
    onSave(lot);
  };

  const amountLabel = asset.unit === 'currency' ? `${tx('Tutar', 'Amount')} (${asset.code})` : asset.unit === 'gr' ? tx('Miktar (gram)', 'Amount (grams)') : tx('Adet', 'Pieces');

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{initial ? tx('Alımı düzenle', 'Edit purchase') : tx('Varlık ekle', 'Add holding')}</FText>
            <AssetPicker value={code} onChange={setCode} tx={tx} />
            <Field
              label={amountLabel}
              error={submitted || amount ? amountError : undefined}
              hint={price && !amountError ? `${tx('Şu an', 'Now')} ≈ ${formatTry(assetToTry(amountValue, price))}` : undefined}
              value={amount}
              onChangeText={setAmount}
              amountDecimals={3} keyboardType="decimal-pad"
              placeholder={asset.unit === 'adet' ? tx('Örn: 2', 'Ex: 2') : tx('Örn: 12,5', 'Ex: 12.5')}
            />
            <View style={fStyles.field}>
              <FText style={fStyles.fieldLabel}>{tx('Ne kadara aldın? (opsiyonel)', 'What did you pay? (optional)')}</FText>
              <ChipRow>
                <Chip label={asset.unit === 'gr' ? tx('Gram fiyatı', 'Per gram') : asset.unit === 'adet' ? tx('Adet fiyatı', 'Per piece') : tx('Kur', 'Rate')} active={costMode === 'unit'} onPress={() => setCostMode('unit')} />
                <Chip label={tx('Toplam ödediğim', 'Total paid')} active={costMode === 'total'} onPress={() => setCostMode('total')} />
                {price ? (
                  <Chip
                    label={tx('Bugünkü satış fiyatı', "Today's price")}
                    onPress={() => {
                      setCostMode('unit');
                      setCost(formatTrNumber(price.selling, price.selling < 10 ? 4 : 2));
                    }}
                  />
                ) : null}
              </ChipRow>
              <Field
                label={costMode === 'total' ? tx('Toplam ödenen (TL)', 'Total paid (TL)') : tx('Birim fiyat (TL)', 'Unit price (TL)')}
                error={costError}
                hint={unitCost !== null && costMode === 'total' ? `${tx('Birim fiyat', 'Unit price')} ≈ ${formatUnitPrice(unitCost)}` : tx('Boş bırakırsan kâr/zarar hesaplanmaz.', 'Leave empty to skip profit/loss.')}
                value={cost}
                onChangeText={setCost}
                amountDecimals={4} keyboardType="decimal-pad"
                placeholder={costMode === 'total' ? tx('Örn: 21.500', 'Ex: 21500') : tx('Örn: 10.650', 'Ex: 10650')}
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
            <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={200} placeholder={tx('Örn: Düğün takısı', 'Ex: Wedding gift')} />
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

const styles = StyleSheet.create({
  shareBar: { flexDirection: 'row', height: 8, borderRadius: 999, overflow: 'hidden', backgroundColor: homeColors.surfaceSecondary },
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  holding: { gap: 8, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  holdingMain: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badge: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 12, fontFamily: uiFonts.extrabold },
  holdingInfo: { flex: 1, minWidth: 0, gap: 2 },
  holdingTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  holdingValue: { alignItems: 'flex-end', gap: 4 },
  holdingValueText: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  changePill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: homeColors.border },
  changeGood: { backgroundColor: homeColors.successSoft, borderColor: '#1F7A3D' },
  changeBad: { backgroundColor: homeColors.dangerSoft, borderColor: homeColors.overdueBorder },
  changeText: { fontSize: 11, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  holdingActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  lots: { gap: 8 },
  lotRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: homeColors.border },
  lotInfo: { flex: 1, minWidth: 0, gap: 2 },
  lotTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  lotProfit: { fontSize: 13, fontFamily: uiFonts.extrabold },
  lotButtons: { flexDirection: 'row', gap: 6 },
  chartReadout: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, rowGap: 2 },
  chartValue: { color: homeColors.textPrimary, fontSize: 22, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  chart: { height: CHART_HEIGHT, width: '100%' },
  chartDot: { position: 'absolute', width: 10, height: 10, borderRadius: 5, backgroundColor: GOLD, borderWidth: 2, borderColor: homeColors.surface },
  chartLegend: { gap: 2 },
  chartLegendValue: { color: homeColors.textPrimary, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  marketRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  marketName: { flex: 1, minWidth: 0, color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  marketPrices: { alignItems: 'flex-end' },
  marketBuy: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  marketSell: { color: homeColors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  marketChange: { width: 62, textAlign: 'right', fontSize: 12, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  marketAdd: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: homeColors.chip },
  pickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: uiRadius.md,
    backgroundColor: uiColors.surfaceSecondary,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  pickerText: { flex: 1, color: homeColors.textPrimary, fontSize: 16 },
  pickerList: { gap: 10, padding: 10, borderRadius: uiRadius.md, backgroundColor: homeColors.panel, borderWidth: 1, borderColor: homeColors.panelBorder },
  pickerGroup: { gap: 6 },
  pickerGroupTitle: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.6, textTransform: 'uppercase' },
  convertResult: { gap: 4, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.chipActive, borderWidth: 1, borderColor: homeColors.chipActiveBorder },
  convertMain: { color: homeColors.textPrimary, fontSize: 24, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
