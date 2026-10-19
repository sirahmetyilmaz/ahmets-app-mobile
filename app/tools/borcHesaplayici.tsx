import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Alert, ScrollView } from 'react-native';

import { applyCardValues, CardFormModal, DebtCardSection } from '@/components/screens/finance/DebtPlannerParts';
import {
  calcCardPeriod,
  calcMinimumPayment,
  createId,
  currentStatementMonthIndex,
  normalizeDebtPlanner,
  summarizePlanner,
  toIsoDate,
  type DebtCard,
} from '@/components/screens/finance/financeMath';
import { Disclaimer, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, RateInfoPanel } from '@/components/screens/finance/FinanceUi';
import { useCardRateInfo, usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry } from '@/utils/numberFormat';

// Synced with the web app ('/borc-hesaplayici'):
// { cards: [{ id, name, limit, carriedBalance?, statementDay?, dueDay?, expenses: [{ id, title, amount, date, installments? }] }], plannedPayments?: { [cardId]: number } }
const DEBT_PLANNER_KEY = '@Finance:debtPlanner';

export default function BorcHesaplayiciScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const planner = usePersistentJson(DEBT_PLANNER_KEY, normalizeDebtPlanner);
  const rates = useCardRateInfo();
  const [dialog, setDialog] = useState<{ mode: 'add' } | { mode: 'edit'; card: DebtCard } | null>(null);
  const today = toIsoDate(new Date());
  const state = planner.value;

  const updateCard = (cardId: string, producer: (card: DebtCard) => DebtCard) =>
    planner.update((current) => ({ ...current, cards: current.cards.map((card) => (card.id === cardId ? producer(card) : card)) }));

  const setPlannedPayment = (cardId: string, value: number | null) =>
    planner.update((current) => {
      const plannedPayments = { ...(current.plannedPayments || {}) };
      if (value === null) delete plannedPayments[cardId];
      else plannedPayments[cardId] = value;
      return { ...current, plannedPayments };
    });

  const moveCard = (cardId: string, direction: -1 | 1) =>
    planner.update((current) => {
      const index = current.cards.findIndex((card) => card.id === cardId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.cards.length) return current;
      const cards = [...current.cards];
      [cards[index], cards[target]] = [cards[target], cards[index]];
      return { ...current, cards };
    });

  const removeCard = (card: DebtCard) => {
    const index = state.cards.findIndex((item) => item.id === card.id);
    planner.update((current) => ({ ...current, cards: current.cards.filter((item) => item.id !== card.id) }));
    showSnackbar({
      message: tx(`“${card.name}” silindi.`, `“${card.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          planner.update((current) => {
            if (current.cards.some((item) => item.id === card.id)) return current;
            const cards = [...current.cards];
            cards.splice(Math.min(Math.max(index, 0), cards.length), 0, card);
            return { ...current, cards };
          }),
      },
    });
  };

  const confirmDelete = (card: DebtCard) => {
    if (!card.expenses.length) {
      removeCard(card);
      return;
    }
    Alert.alert(
      tx('Kart silinsin mi?', 'Delete card?'),
      tx(`“${card.name}” kartı ve ${card.expenses.length} harcaması silinecek.`, `“${card.name}” and its ${card.expenses.length} expenses will be deleted.`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => removeCard(card) },
      ],
    );
  };

  const summary = summarizePlanner(
    state.cards.map((card) => {
      const currentIndex = currentStatementMonthIndex(card, today);
      const period = calcCardPeriod(card, currentIndex, currentIndex);
      return { card, period, minimum: calcMinimumPayment(period.statementDebt, card.limit, rates.info.minPaymentRule).amount };
    }),
  );

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Borç Hesaplayıcı', 'Debt Planner')} icon="wallet-outline" subtitle={tx('Kart borçları, asgari ödeme ve kapanma planı.', 'Card debts, minimum payments and payoff plan.')} />

        <KpiRow>
          <Kpi label={tx('Ekstre borcu', 'Statement debt')} value={formatTry(summary.totalStatementDebt)} sub={tx(`${state.cards.length} kart · açık ekstreler`, `${state.cards.length} cards · open statements`)} tone="accent" />
          <Kpi label={tx('Toplam asgari', 'Total minimum')} value={formatTry(summary.totalMinimum)} />
          <Kpi label={tx('Toplam limit', 'Total limit')} value={formatTry(summary.totalLimit)} sub={tx(`Kullanılan ${formatTry(summary.totalUsed)}`, `Used ${formatTry(summary.totalUsed)}`)} />
          <Kpi
            label={tx('Limit kullanımı', 'Utilization')}
            value={summary.utilizationPercent === null ? '--' : `%${formatNumberTr(summary.utilizationPercent, 1)}`}
            sub={summary.utilizationPercent !== null && summary.utilizationPercent > 100 ? tx('Limit aşımı var', 'Over limit') : tx('Taksitler dahil', 'Incl. installments')}
            tone={summary.utilizationPercent !== null && summary.utilizationPercent > 80 ? 'warn' : undefined}
          />
        </KpiRow>

        <FinanceSection title={tx('Kartlarım', 'My cards')} icon="card-outline">
          <Note tone="info">
            {tx('Tahmini hesaplamadır, bankanızın ekstresi esastır. Harcamaları tek tek ya da tek toplam gir; taksitlerin her ay düşen payı ilgili ekstreye eklenir.', 'This is an estimate; your bank statement is authoritative. Enter expenses one by one or as a single total; each installment share is added to its statement.')}
          </Note>
          <AppButton
            title={tx('Kart ekle', 'Add card')}
            onPress={() => setDialog({ mode: 'add' })}
            disabled={!planner.hydrated}
            leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />}
          />
          <RateInfoPanel info={rates.info} status={rates.status} loading={rates.loading} onRefresh={() => void rates.refresh()} />
          {planner.hydrated && state.cards.length === 0 ? (
            <FText style={fStyles.emptyText}>{tx('Henüz kart yok. Kart ekleyip limitini, hesap kesim ve son ödeme gününü gir; ardından harcamalarını ekle.', 'No cards yet. Add a card with its limit, statement and due day, then add expenses.')}</FText>
          ) : null}
        </FinanceSection>

        {state.cards.map((card, index) => (
          <DebtCardSection
            key={card.id}
            card={card}
            info={rates.info}
            today={today}
            plannedPayment={state.plannedPayments?.[card.id]}
            isFirst={index === 0}
            isLast={index === state.cards.length - 1}
            onMove={(direction) => moveCard(card.id, direction)}
            onEdit={() => setDialog({ mode: 'edit', card })}
            onDelete={() => confirmDelete(card)}
            onChange={(producer) => updateCard(card.id, producer)}
            onPlannedPaymentChange={(value) => setPlannedPayment(card.id, value)}
            onDeletedExpense={(expense, restore) =>
              showSnackbar({ message: tx(`“${expense.title}” silindi.`, `“${expense.title}” deleted.`), action: { label: tx('Geri al', 'Undo'), onAction: restore } })
            }
          />
        ))}

        <Disclaimer />
      </ScrollView>

      {dialog ? (
        <CardFormModal
          visible
          initial={dialog.mode === 'edit' ? dialog.card : null}
          onClose={() => setDialog(null)}
          onSave={(values) => {
            if (dialog.mode === 'edit') {
              updateCard(dialog.card.id, (card) => applyCardValues(card, values));
            } else {
              planner.update((current) => ({ ...current, cards: [...current.cards, applyCardValues({ id: createId('card'), name: '', limit: 0, expenses: [] }, values)] }));
            }
            setDialog(null);
          }}
        />
      ) : null}
    </AppScreen>
  );
}
