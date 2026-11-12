import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { formatIsoDateTr, normalizeDebtPlanner, type DebtExpense } from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Disclosure, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import { moneyStyles } from '@/components/screens/money/MoneyUi';
import {
  addCategory,
  addMonthsToKey,
  applyBillPayment,
  billDueDate,
  billRecordFor,
  buildBudgetMonth,
  categoryName,
  createMoneyId,
  deleteCategory,
  isBillShownIn,
  isOwnerCard,
  isSubscriptionActive,
  methodCardId,
  MONEY_DEBT_PLANNER_KEY,
  MONEY_KEY,
  monthKeyLabel,
  monthKeyOfDate,
  nextChargeDate,
  normalizeMoney,
  removeBillPayment,
  renameCategory,
  restoreCategory,
  roundMoney,
  subscriptionTotals,
  todayIsoLocal,
  unreadableCount,
  type BillRecord,
  type BudgetEntry,
  type MoneyBill,
  type MoneyCategory,
  type MoneyKind,
  type MoneyState,
  type MoneySubscription,
  type MoneyTransaction,
} from '@/components/screens/money/moneyCore';
import { isStoredUnreadable, methodLabel } from '@/components/screens/money/moneyStorage';
import { BillModal, CategoriesModal, PayBillModal, SubscriptionModal, TransactionModal, type TxValues } from '@/components/screens/money/ParaForms';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry } from '@/utils/numberFormat';

// Synced with the web app ('/para'): '@Money:state' = { categories, transactions, subscriptions, bills }
// (model in moneyCore.ts, identical on web and mobile). Card-paid bills are written to '@Finance:debtPlanner'.

type Tab = 'budget' | 'subs' | 'bills';

const signedTry = (value: number) => `${value > 0.004 ? '+' : value < -0.004 ? '−' : ''}${formatTry(Math.abs(value))}`;

export default function ParaScreen() {
  const { tx, language } = useLanguage();
  const english = language === 'en';
  const { showSnackbar } = useSnackbar();
  const router = useRouter();
  const moneyStore = usePersistentJson(MONEY_KEY, normalizeMoney);
  const plannerStore = usePersistentJson(MONEY_DEBT_PLANNER_KEY, normalizeDebtPlanner);
  const money = moneyStore.value;
  const planner = plannerStore.value;
  const today = todayIsoLocal();
  const currentMonth = monthKeyOfDate(today);
  const [tab, setTab] = useState<Tab>('budget');
  const [monthKey, setMonthKey] = useState(currentMonth);
  const [moneyBad, setMoneyBad] = useState(false);
  const [plannerBad, setPlannerBad] = useState(false);
  const [txDialog, setTxDialog] = useState<{ item: MoneyTransaction | null; kind: MoneyKind } | null>(null);
  const [subDialog, setSubDialog] = useState<{ item: MoneySubscription | null } | null>(null);
  const [billDialog, setBillDialog] = useState<{ item: MoneyBill | null } | null>(null);
  const [payDialog, setPayDialog] = useState<{ bill: MoneyBill; record: BillRecord | null } | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const reloadMoney = moneyStore.reload;
  const reloadPlanner = plannerStore.reload;
  // The debt planner may have changed while this screen was in the background: re-read on focus,
  // and re-check that both stored values are readable (unreadable data is never overwritten).
  useFocusEffect(
    useCallback(() => {
      void reloadMoney();
      void reloadPlanner();
      void isStoredUnreadable(MONEY_KEY).then(setMoneyBad);
      void isStoredUnreadable(MONEY_DEBT_PLANNER_KEY).then(setPlannerBad);
    }, [reloadMoney, reloadPlanner]),
  );

  const ready = moneyStore.hydrated && plannerStore.hydrated;
  const disabled = !ready || moneyBad;
  const ownerCards = planner.cards.filter(isOwnerCard);
  const budget = useMemo(() => buildBudgetMonth(money, plannerBad ? null : planner, monthKey, today), [money, planner, plannerBad, monthKey, today]);
  const subTotals = subscriptionTotals(money.subscriptions, today);
  const lostCount = unreadableCount(money);
  const label = (key: string) => monthKeyLabel(key, english);

  const updateMoney = (producer: (current: MoneyState) => MoneyState) => {
    if (moneyBad) {
      showSnackbar({ message: tx('Kayıtlı Para verisi okunamadı; değişiklik kaydedilmedi.', 'Saved Para data is unreadable; not saved.'), tone: 'error' });
      return;
    }
    moneyStore.update(producer);
  };

  /** Change touching the debt planner too: re-checks that the stored planner is readable first. */
  const updateBoth = async (producer: (m: MoneyState, p: typeof planner) => { money: MoneyState; planner: typeof planner } | null, onDone?: () => void) => {
    if (moneyBad || !ready) return false;
    if (await isStoredUnreadable(MONEY_DEBT_PLANNER_KEY)) {
      setPlannerBad(true);
      showSnackbar({ message: tx('Kayıtlı borç planı okunamadı; karta yazılmadı.', 'Saved debt planner is unreadable; nothing written to the card.'), tone: 'error' });
      return false;
    }
    const next = producer(moneyStore.value, plannerStore.value);
    if (!next) return false;
    if (next.planner !== plannerStore.value) plannerStore.update(() => next.planner);
    if (next.money !== moneyStore.value) moneyStore.update(() => next.money);
    onDone?.();
    return true;
  };

  // ---- transactions -------------------------------------------------------------------------

  const saveTransaction = (values: TxValues) => {
    const editing = txDialog?.item || null;
    const cardId = values.kind === 'expense' ? methodCardId(values.method) : null;
    if (cardId) {
      void updateBoth((m, p) => {
        if (!p.cards.some((card) => card.id === cardId)) return null;
        const expense: DebtExpense = {
          id: createMoneyId('exp'),
          title: values.note || categoryName(m.categories, values.categoryId, 'expense'),
          amount: values.amount,
          date: values.date,
          categoryId: values.categoryId,
          source: { kind: 'para' },
        };
        return {
          money: editing ? { ...m, transactions: m.transactions.filter((item) => item.id !== editing.id) } : m,
          planner: { ...p, cards: p.cards.map((card) => (card.id === cardId ? { ...card, expenses: [...card.expenses, expense] } : card)) },
        };
      }, () => {
        setTxDialog(null);
        const card = planner.cards.find((item) => item.id === cardId);
        showSnackbar({ message: tx(`${formatTry(values.amount)} “${card?.name || 'kart'}” kartına eklendi.`, `${formatTry(values.amount)} added to “${card?.name || 'card'}”.`), tone: 'success' });
        if (values.date.slice(0, 7) !== monthKey) setMonthKey(values.date.slice(0, 7));
      });
      return;
    }
    const saved: MoneyTransaction = {
      ...(editing || {}),
      id: editing?.id || createMoneyId('tx'),
      kind: values.kind,
      amount: values.amount,
      date: values.date,
      categoryId: values.categoryId,
      method: values.method,
      createdAt: editing?.createdAt || Date.now(),
    };
    if (values.note) saved.note = values.note;
    else delete saved.note;
    updateMoney((m) => ({
      ...m,
      transactions: m.transactions.some((item) => item.id === saved.id) ? m.transactions.map((item) => (item.id === saved.id ? saved : item)) : [...m.transactions, saved],
    }));
    setTxDialog(null);
    if (values.date.slice(0, 7) !== monthKey) setMonthKey(values.date.slice(0, 7));
  };

  const deleteTransaction = (item: MoneyTransaction) => {
    const index = money.transactions.findIndex((entry) => entry.id === item.id);
    updateMoney((m) => ({ ...m, transactions: m.transactions.filter((entry) => entry.id !== item.id) }));
    showSnackbar({
      message: tx(`${formatTry(item.amount)} silindi.`, `${formatTry(item.amount)} deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          updateMoney((m) => {
            if (m.transactions.some((entry) => entry.id === item.id)) return m;
            const list = [...m.transactions];
            list.splice(Math.min(Math.max(index, 0), list.length), 0, item);
            return { ...m, transactions: list };
          }),
      },
    });
  };

  // ---- subscriptions ------------------------------------------------------------------------

  const saveSubscription = (saved: MoneySubscription) => {
    updateMoney((m) => ({
      ...m,
      subscriptions: m.subscriptions.some((item) => item.id === saved.id) ? m.subscriptions.map((item) => (item.id === saved.id ? saved : item)) : [...m.subscriptions, saved],
    }));
    setSubDialog(null);
  };

  const setSubscriptionEnd = (sub: MoneySubscription, endDate: string | undefined, message: string) => {
    const previous = sub.endDate;
    const apply = (value: string | undefined) =>
      updateMoney((m) => ({
        ...m,
        subscriptions: m.subscriptions.map((item) => {
          if (item.id !== sub.id) return item;
          const next = { ...item };
          if (value) next.endDate = value;
          else delete next.endDate;
          return next;
        }),
      }));
    apply(endDate);
    showSnackbar({ message, action: { label: tx('Geri al', 'Undo'), onAction: () => apply(previous) } });
  };

  const deleteSubscription = (sub: MoneySubscription) => {
    const index = money.subscriptions.findIndex((item) => item.id === sub.id);
    updateMoney((m) => ({ ...m, subscriptions: m.subscriptions.filter((item) => item.id !== sub.id) }));
    showSnackbar({
      message: tx(`“${sub.name}” silindi.`, `“${sub.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          updateMoney((m) => {
            if (m.subscriptions.some((item) => item.id === sub.id)) return m;
            const list = [...m.subscriptions];
            list.splice(Math.min(Math.max(index, 0), list.length), 0, sub);
            return { ...m, subscriptions: list };
          }),
      },
    });
  };

  // ---- bills --------------------------------------------------------------------------------

  const saveBill = (saved: MoneyBill) => {
    updateMoney((m) => ({ ...m, bills: m.bills.some((item) => item.id === saved.id) ? m.bills.map((item) => (item.id === saved.id ? saved : item)) : [...m.bills, saved] }));
    setBillDialog(null);
  };

  const payBill = (bill: MoneyBill, record: BillRecord) => {
    let error = '';
    void updateBoth((m, p) => {
      const result = applyBillPayment(m, p, bill.id, record);
      if (!result.ok) {
        error = result.error === 'card-missing' ? tx('Seçilen kart Borç Hesaplayıcı’da bulunamadı.', 'Card not found in the Debt Planner.') : tx('Fatura bulunamadı.', 'Bill not found.');
        return null;
      }
      return { money: result.money, planner: result.planner };
    }, () => {
      setPayDialog(null);
      showSnackbar({
        message: methodCardId(record.method)
          ? tx(`${bill.name} ödendi; ${formatTry(record.amount)} kart ekstresine eklendi.`, `${bill.name} paid; ${formatTry(record.amount)} added to the card.`)
          : tx(`${bill.name} ödendi (${formatTry(record.amount)}).`, `${bill.name} paid (${formatTry(record.amount)}).`),
        tone: 'success',
      });
    }).then((ok) => {
      if (!ok && error) showSnackbar({ message: error, tone: 'error' });
    });
  };

  const unpayBill = (bill: MoneyBill, period: string) => {
    const record = billRecordFor(bill, period);
    if (!record) return;
    void updateBoth((m, p) => {
      const result = removeBillPayment(m, p, bill.id, period);
      return { money: result.money, planner: result.planner };
    }, () =>
      showSnackbar({
        message: tx(`${bill.name} · ${label(period)} ödemesi geri alındı.`, `${bill.name} · ${label(period)} marked unpaid.`),
        action: {
          label: tx('Geri al', 'Undo'),
          onAction: () =>
            void updateBoth((m, p) => {
              const result = applyBillPayment(m, p, bill.id, record);
              return result.ok ? { money: result.money, planner: result.planner } : null;
            }),
        },
      }),
    );
  };

  const deleteBill = (bill: MoneyBill) => {
    const index = money.bills.findIndex((item) => item.id === bill.id);
    updateMoney((m) => ({ ...m, bills: m.bills.filter((item) => item.id !== bill.id) }));
    showSnackbar({
      message: tx(`“${bill.name}” silindi.`, `“${bill.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          updateMoney((m) => {
            if (m.bills.some((item) => item.id === bill.id)) return m;
            const list = [...m.bills];
            list.splice(Math.min(Math.max(index, 0), list.length), 0, bill);
            return { ...m, bills: list };
          }),
      },
    });
  };

  const removeCategory = (category: MoneyCategory) => {
    const result = deleteCategory(money, category.id);
    const removed = result.removed;
    if (!removed) return;
    updateMoney((m) => deleteCategory(m, category.id).state);
    showSnackbar({
      message: tx(`“${category.name}” silindi; kayıtları “Diğer” altında görünür.`, `“${category.name}” deleted; its items show under “Other”.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => updateMoney((m) => restoreCategory(m, removed, result.index)) },
    });
  };

  const monthNav = (
    <View style={fStyles.panel}>
      <View style={moneyStyles.monthRow}>
        <SmallButton icon="chevron-back" onPress={() => setMonthKey(addMonthsToKey(monthKey, -1))} accessibilityLabel={tx('Önceki ay', 'Previous month')} />
        <FText style={moneyStyles.monthText}>{label(monthKey)}</FText>
        <SmallButton icon="chevron-forward" onPress={() => setMonthKey(addMonthsToKey(monthKey, 1))} accessibilityLabel={tx('Sonraki ay', 'Next month')} />
      </View>
      {monthKey !== currentMonth ? <SmallButton icon="return-up-back" label={tx('Bu aya dön', 'Back to this month')} onPress={() => setMonthKey(currentMonth)} /> : null}
    </View>
  );

  const entryRow = (entry: BudgetEntry) => {
    const sourceLabel = entry.source === 'card' ? tx('Kartla harcama', 'Card spending') : entry.source === 'subscription' ? tx('Abonelik', 'Subscription') : entry.source === 'bill' ? tx('Fatura', 'Bill') : null;
    const item = entry.source === 'manual' ? money.transactions.find((tx2) => tx2.id === entry.refId) : undefined;
    return (
      <View key={entry.id} style={[moneyStyles.row, entry.upcoming ? moneyStyles.muted : null]}>
        <View style={moneyStyles.rowTop}>
          <View style={moneyStyles.rowMain}>
            <FText style={moneyStyles.rowTitle} numberOfLines={2}>{entry.title}</FText>
            <FText style={fStyles.mutedText}>
              {formatIsoDateTr(entry.date)} · {categoryName(money.categories, entry.categoryId, entry.kind)} · {methodLabel(entry.method, planner.cards, tx)}
              {entry.installmentCount ? tx(` · ${entry.installmentNo}/${entry.installmentCount}. taksit`, ` · ${entry.installmentNo}/${entry.installmentCount}`) : ''}
              {entry.upcoming ? tx(' · yaklaşan', ' · upcoming') : ''}
            </FText>
          </View>
          <FText style={[moneyStyles.rowAmount, entry.kind === 'income' ? { color: homeColors.success } : null]}>{entry.kind === 'income' ? '+' : '−'}{formatTry(entry.amount)}</FText>
        </View>
        <View style={moneyStyles.rowActions}>
          {sourceLabel ? <Chip label={sourceLabel} tone="info" /> : null}
          {item ? (
            <>
              <SmallButton icon="create-outline" onPress={() => setTxDialog({ item, kind: item.kind })} disabled={disabled} accessibilityLabel={tx('Düzenle', 'Edit')} />
              <SmallButton icon="trash-outline" danger onPress={() => deleteTransaction(item)} disabled={disabled} accessibilityLabel={tx('Sil', 'Delete')} />
            </>
          ) : entry.source === 'card' ? (
            <SmallButton icon="open-outline" label={tx('Kartta gör', 'Open card')} onPress={() => router.push('/tools/borcHesaplayici')} />
          ) : entry.source !== 'manual' ? (
            <SmallButton icon="open-outline" label={tx('Aç', 'Open')} onPress={() => setTab(entry.source === 'subscription' ? 'subs' : 'bills')} />
          ) : null}
        </View>
      </View>
    );
  };

  const activeSubs = money.subscriptions
    .filter((sub) => isSubscriptionActive(sub, today))
    .map((sub) => ({ sub, next: nextChargeDate(sub, today) }))
    .sort((a, b) => (a.next || '9999').localeCompare(b.next || '9999'));
  const endedSubs = money.subscriptions.filter((sub) => !isSubscriptionActive(sub, today));
  const shownBills = money.bills.filter((bill) => isBillShownIn(bill, monthKey));
  const paidBills = shownBills.filter((bill) => billRecordFor(bill, monthKey));
  const unpaidBills = shownBills.filter((bill) => !billRecordFor(bill, monthKey)).sort((a, b) => (a.dueDay || 32) - (b.dueDay || 32));
  const paidBillTotal = roundMoney(paidBills.reduce((total, bill) => total + (billRecordFor(bill, monthKey)?.amount || 0), 0));

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Para', 'Money')} icon="cash-outline" subtitle={tx('Bütçe, abonelikler ve faturalar; kartlarınla ortak.', 'Budget, subscriptions and bills, shared with your cards.')} />

        {moneyBad ? <Note tone="bad">{tx('Kayıtlı Para verisi okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved Para data is unreadable. Changes are not saved to protect it.')}</Note> : null}
        {plannerBad ? <Note tone="warn">{tx('Borç Hesaplayıcı verisi okunamadı; kart harcamaları sayılmıyor ve karta yazma kapalı.', 'Debt planner data is unreadable; card spending is not counted.')}</Note> : null}
        {lostCount > 0 ? <Note tone="warn">{tx(`${lostCount} kayıt okunamadı; silinmedi, verinde saklanıyor.`, `${lostCount} entries are unreadable; they are kept.`)}</Note> : null}

        <ChipRow>
          <Chip label={tx('Bütçe', 'Budget')} active={tab === 'budget'} onPress={() => setTab('budget')} />
          <Chip label={tx(`Abonelikler (${subTotals.activeCount})`, `Subscriptions (${subTotals.activeCount})`)} active={tab === 'subs'} onPress={() => setTab('subs')} />
          <Chip label={tx(`Faturalar (${money.bills.length})`, `Bills (${money.bills.length})`)} active={tab === 'bills'} onPress={() => setTab('bills')} />
        </ChipRow>
        <SmallButton icon="card-outline" label={tx('Borç Hesaplayıcı', 'Debt Planner')} onPress={() => router.push('/tools/borcHesaplayici')} />

        {tab === 'budget' ? (
          <>
            {monthNav}
            <KpiRow>
              <Kpi label={tx('Gelir', 'Income')} value={formatTry(budget.income)} tone="good" />
              <Kpi label={tx('Gider', 'Expense')} value={formatTry(budget.expense)} tone="bad" sub={budget.upcomingTotal > 0 ? tx(`${formatTry(budget.upcomingTotal)} yaklaşan dahil`, `incl. ${formatTry(budget.upcomingTotal)} upcoming`) : undefined} />
              <Kpi label={tx('Net', 'Net')} value={signedTry(budget.net)} tone={budget.net < -0.004 ? 'bad' : budget.net > 0.004 ? 'good' : 'accent'} />
              <Kpi label={tx('Kartla harcama', 'Card spending')} value={formatTry(budget.bySource.card)} sub={tx(`Abonelik ${formatTry(budget.bySource.subscription)} · fatura ${formatTry(budget.bySource.bill)}`, `Subs ${formatTry(budget.bySource.subscription)} · bills ${formatTry(budget.bySource.bill)}`)} />
            </KpiRow>

            <FinanceSection title={tx('Kategorilere göre gider', 'Spending by category')} icon="pie-chart-outline" actions={<SmallButton icon="pricetags-outline" label={tx('Kategoriler', 'Categories')} onPress={() => setCategoriesOpen(true)} disabled={disabled} />}>
              {budget.byCategory.length === 0 ? <FText style={fStyles.emptyText}>{tx('Bu ay gider yok.', 'No spending this month.')}</FText> : null}
              {budget.byCategory.map((row) => (
                <View key={row.categoryId} style={moneyStyles.barItem}>
                  <View style={moneyStyles.barHead}>
                    <FText style={moneyStyles.rowTitle}>{row.name} <FText style={fStyles.mutedText}>{tx(`${row.count} kayıt`, `${row.count} items`)}</FText></FText>
                    <FText style={moneyStyles.rowAmount}>{formatTry(row.amount)} <FText style={fStyles.mutedText}>%{formatNumberTr(row.percent, 0)}</FText></FText>
                  </View>
                  <View style={moneyStyles.barTrack}><View style={[moneyStyles.barFill, { width: `${Math.max(1, Math.min(100, row.percent))}%` }]} /></View>
                </View>
              ))}
            </FinanceSection>

            <FinanceSection title={tx('Hareketler', 'Entries')} icon="list-outline">
              <View style={fStyles.buttonRow}>
                <AppButton title={tx('Gider', 'Expense')} size="sm" onPress={() => setTxDialog({ item: null, kind: 'expense' })} disabled={disabled} style={fStyles.buttonFlex} leftIcon={<Ionicons name="remove" size={18} color="#FFFFFF" />} />
                <AppButton title={tx('Gelir', 'Income')} size="sm" variant="secondary" onPress={() => setTxDialog({ item: null, kind: 'income' })} disabled={disabled} style={fStyles.buttonFlex} leftIcon={<Ionicons name="add" size={18} color={uiColors.textPrimary} />} />
              </View>
              {ready && budget.entries.length === 0 ? (
                <FText style={fStyles.emptyText}>{tx('Bu ay kayıt yok. Kart harcamaların, aboneliklerin ve ödenen faturaların buraya kendiliğinden gelir.', 'No entries this month. Card spending, subscriptions and paid bills appear here automatically.')}</FText>
              ) : null}
              {budget.entries.map(entryRow)}
              <Disclosure title={tx('Bütçe nasıl hesaplanıyor?', 'How is the budget counted?')}>
                <FText style={fStyles.mutedText}>
                  {tx(
                    'Elle girdiğin gelir/giderler, Borç Hesaplayıcı’daki kendi kartlarının harcamaları (alış tarihine göre; taksitliler her ay bir taksit), abonelik çekimleri ve ödendi işaretlediğin faturalar sayılır. Kart borcu ödemeleri gider sayılmaz. Kartla ödenen fatura bir kez, fatura olarak sayılır. Kartla gider eklersen kayıt o kartın ekstresine yazılır.',
                    'Manual entries, your own card expenses (by purchase date; one installment per month), subscription charges and paid bills are counted. Card payments are not expenses. A card-paid bill is counted once. A card expense added here goes onto that card.',
                  )}
                </FText>
              </Disclosure>
            </FinanceSection>
          </>
        ) : null}

        {tab === 'subs' ? (
          <>
            <KpiRow>
              <Kpi label={tx('Aylık toplam', 'Monthly total')} value={formatTry(subTotals.monthly)} tone="accent" sub={tx('Yıllıklar 12’ye bölünür', 'Yearly ones / 12')} />
              <Kpi label={tx('Yıllık toplam', 'Yearly total')} value={formatTry(subTotals.yearly)} sub={tx(`${subTotals.activeCount} aktif`, `${subTotals.activeCount} active`)} />
            </KpiRow>
            <FinanceSection title={tx('Aboneliklerim', 'My subscriptions')} icon="repeat-outline">
              <AppButton title={tx('Abonelik ekle', 'Add subscription')} size="sm" onPress={() => setSubDialog({ item: null })} disabled={disabled} leftIcon={<Ionicons name="add" size={18} color="#FFFFFF" />} />
              {ready && activeSubs.length === 0 ? (
                <FText style={fStyles.emptyText}>{tx('Aktif abonelik yok. Kartla ödenenler Borç Hesaplayıcı’da o kartın ekstresinde kendiliğinden görünür.', 'No active subscriptions. Card-paid ones appear on that card’s statement automatically.')}</FText>
              ) : null}
              {activeSubs.map(({ sub, next }) => (
                <View key={sub.id} style={moneyStyles.row}>
                  <View style={moneyStyles.rowTop}>
                    <View style={moneyStyles.rowMain}>
                      <FText style={moneyStyles.rowTitle} numberOfLines={2}>{sub.name}</FText>
                      <FText style={fStyles.mutedText}>
                        {sub.cycle === 'yearly' ? tx('Yıllık', 'Yearly') : tx('Aylık', 'Monthly')} · {tx('sonraki', 'next')} {next ? formatIsoDateTr(next) : '—'} · {methodLabel(sub.method, planner.cards, tx)} · {categoryName(money.categories, sub.categoryId)}
                      </FText>
                    </View>
                    <FText style={moneyStyles.rowAmount}>{formatTry(sub.amount)}</FText>
                  </View>
                  <View style={moneyStyles.rowActions}>
                    <SmallButton icon="create-outline" label={tx('Düzenle', 'Edit')} onPress={() => setSubDialog({ item: sub })} disabled={disabled} />
                    <SmallButton icon="close-circle-outline" danger label={tx('İptal et', 'Cancel')} onPress={() => setSubscriptionEnd(sub, today, tx(`“${sub.name}” iptal edildi.`, `“${sub.name}” cancelled.`))} disabled={disabled} />
                  </View>
                </View>
              ))}
              {endedSubs.length ? (
                <Disclosure title={tx(`İptal edilen / biten (${endedSubs.length})`, `Cancelled / ended (${endedSubs.length})`)}>
                  {endedSubs.map((sub) => (
                    <View key={sub.id} style={[moneyStyles.row, moneyStyles.muted]}>
                      <FText style={moneyStyles.rowTitle}>{sub.name} · {formatTry(sub.amount)}</FText>
                      <FText style={fStyles.mutedText}>{sub.endDate ? tx(`${formatIsoDateTr(sub.endDate)} tarihinde bitti`, `Ended ${formatIsoDateTr(sub.endDate)}`) : ''}</FText>
                      <View style={moneyStyles.rowActions}>
                        <SmallButton icon="refresh" label={tx('Yeniden başlat', 'Resume')} onPress={() => setSubscriptionEnd(sub, undefined, tx(`“${sub.name}” yeniden başlatıldı.`, `“${sub.name}” resumed.`))} disabled={disabled} />
                        <SmallButton icon="trash-outline" danger label={tx('Sil', 'Delete')} onPress={() => deleteSubscription(sub)} disabled={disabled} />
                      </View>
                    </View>
                  ))}
                  <FText style={fStyles.mutedText}>{tx('Silersen geçmiş çekimleri de bütçeden ve kart ekstresinden kalkar; iptal etmek geçmişi korur.', 'Deleting also removes past charges; cancelling keeps them.')}</FText>
                </Disclosure>
              ) : null}
            </FinanceSection>
          </>
        ) : null}

        {tab === 'bills' ? (
          <>
            {monthNav}
            <KpiRow>
              <Kpi label={tx('Ödenen', 'Paid')} value={formatTry(paidBillTotal)} tone="good" sub={tx(`${paidBills.length} fatura`, `${paidBills.length} bills`)} />
              <Kpi label={tx('Ödenmeyen', 'Unpaid')} value={String(unpaidBills.length)} tone={unpaidBills.length ? 'warn' : undefined} sub={tx(`${shownBills.length} faturadan`, `of ${shownBills.length}`)} />
            </KpiRow>
            <FinanceSection title={tx(`Faturalar · ${label(monthKey)}`, `Bills · ${label(monthKey)}`)} icon="receipt-outline">
              <AppButton title={tx('Fatura ekle', 'Add bill')} size="sm" onPress={() => setBillDialog({ item: null })} disabled={disabled} leftIcon={<Ionicons name="add" size={18} color="#FFFFFF" />} />
              {ready && shownBills.length === 0 ? (
                <FText style={fStyles.emptyText}>{tx('Bu ay için fatura yok. Ekle, her ay “Ödendi” ile işaretle; kartla ödersen kartın ekstresine yazılır.', 'No bills this month. Add one and mark it paid each month; card payments go onto the card.')}</FText>
              ) : null}
              {[...unpaidBills, ...paidBills].map((bill) => {
                const record = billRecordFor(bill, monthKey);
                const due = billDueDate(bill, monthKey);
                const late = !record && due !== null && due < today;
                return (
                  <View key={bill.id} style={moneyStyles.row}>
                    <View style={moneyStyles.rowTop}>
                      <View style={moneyStyles.rowMain}>
                        <FText style={moneyStyles.rowTitle} numberOfLines={2}>{bill.name}</FText>
                        <FText style={fStyles.mutedText}>
                          {categoryName(money.categories, bill.categoryId)}
                          {due ? tx(` · son ödeme ${formatIsoDateTr(due)}`, ` · due ${formatIsoDateTr(due)}`) : ''}
                          {record ? ` · ${formatIsoDateTr(record.paidDate)} · ${methodLabel(record.method, planner.cards, tx)}` : ` · ${methodLabel(bill.method, planner.cards, tx)}`}
                        </FText>
                      </View>
                      <FText style={moneyStyles.rowAmount}>{record ? formatTry(record.amount) : bill.amount ? `≈ ${formatTry(bill.amount)}` : '—'}</FText>
                    </View>
                    <View style={moneyStyles.rowActions}>
                      <Chip label={record ? tx('Ödendi ✓', 'Paid ✓') : late ? tx('Gecikti', 'Late') : tx('Ödenmedi', 'Unpaid')} tone={record ? 'ok' : late ? 'warn' : 'info'} />
                      {record ? (
                        <>
                          <SmallButton icon="create-outline" label={tx('Ödeme', 'Payment')} onPress={() => setPayDialog({ bill, record })} disabled={disabled} />
                          <SmallButton icon="arrow-undo-outline" danger label={tx('Ödenmedi yap', 'Mark unpaid')} onPress={() => unpayBill(bill, monthKey)} disabled={disabled} />
                        </>
                      ) : (
                        <SmallButton icon="checkmark-circle-outline" label={tx('Ödendi', 'Paid')} onPress={() => setPayDialog({ bill, record: null })} disabled={disabled} />
                      )}
                      <SmallButton icon="settings-outline" onPress={() => setBillDialog({ item: bill })} disabled={disabled} accessibilityLabel={tx('Faturayı düzenle', 'Edit bill')} />
                      <SmallButton icon="trash-outline" danger onPress={() => deleteBill(bill)} disabled={disabled} accessibilityLabel={tx('Faturayı sil', 'Delete bill')} />
                    </View>
                  </View>
                );
              })}
            </FinanceSection>
          </>
        ) : null}
      </ScrollView>

      {txDialog ? (
        <TransactionModal
          initial={txDialog.item}
          initialKind={txDialog.kind}
          categories={money.categories}
          cards={plannerBad ? [] : ownerCards}
          defaultDate={monthKey === currentMonth ? today : `${monthKey}-01`}
          onClose={() => setTxDialog(null)}
          onSave={saveTransaction}
        />
      ) : null}
      {subDialog ? <SubscriptionModal initial={subDialog.item} categories={money.categories} cards={ownerCards} today={today} onClose={() => setSubDialog(null)} onSave={saveSubscription} /> : null}
      {billDialog ? <BillModal initial={billDialog.item} categories={money.categories} cards={ownerCards} monthKey={monthKey} onClose={() => setBillDialog(null)} onSave={saveBill} /> : null}
      {payDialog ? (
        <PayBillModal
          bill={payDialog.bill}
          record={payDialog.record}
          period={monthKey}
          today={today}
          cards={plannerBad ? [] : ownerCards}
          onClose={() => setPayDialog(null)}
          onSave={(record) => payBill(payDialog.bill, record)}
        />
      ) : null}
      {categoriesOpen ? (
        <CategoriesModal
          money={money}
          planner={planner}
          onClose={() => setCategoriesOpen(false)}
          onAdd={(name, kind) => updateMoney((m) => addCategory(m, name, kind).state)}
          onRename={(id, name) => updateMoney((m) => renameCategory(m, id, name))}
          onDelete={removeCategory}
        />
      ) : null}
    </AppScreen>
  );
}
