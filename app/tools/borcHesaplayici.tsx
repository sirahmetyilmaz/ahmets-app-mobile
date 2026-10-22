import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useState } from 'react';
import { Alert, ScrollView } from 'react-native';

import { applyCardValues, CardFormModal, chainContext, DebtCardSection, PersonFormModal } from '@/components/screens/finance/DebtPlannerParts';
import {
  calcCardPeriod,
  calcMinimumPayment,
  cardPersonId,
  createId,
  currentStatementMonthIndex,
  DEFAULT_PERSON_ID,
  normalizeDebtPlanner,
  plannerPeople,
  summarizePlanner,
  toIsoDate,
  type DebtCard,
  type DebtPerson,
} from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Disclaimer, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, RateInfoPanel, SmallButton } from '@/components/screens/finance/FinanceUi';
import { useCardRateInfo, usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry } from '@/utils/numberFormat';

// Synced with the web app ('/borc-hesaplayici'):
// { cards: [{ id, name, limit, carriedBalance?, carriedMonth?, statementDay?, dueDay?, personId?,
//   expenses: [{ id, title, amount, date, installments? }], payments?: [{ id, amount, date, forMonth, note? }] }],
//   plannedPayments?: { [cardId]: number }, people?: [{ id, name }] }
const DEBT_PLANNER_KEY = '@Finance:debtPlanner';
/** Device-local choice of the profile being viewed (not synced: switching never writes data). */
const SELECTED_PERSON_KEY = 'recto:debtPerson';

export default function BorcHesaplayiciScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const planner = usePersistentJson(DEBT_PLANNER_KEY, normalizeDebtPlanner);
  const rates = useCardRateInfo();
  const [dialog, setDialog] = useState<{ mode: 'add' } | { mode: 'edit'; card: DebtCard } | null>(null);
  const [personDialog, setPersonDialog] = useState<{ mode: 'add' } | { mode: 'rename'; person: DebtPerson } | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState(DEFAULT_PERSON_ID);
  const today = toIsoDate(new Date());
  const state = planner.value;

  useEffect(() => {
    AsyncStorage.getItem(SELECTED_PERSON_KEY)
      .then((stored) => {
        if (stored) setSelectedPersonId(stored);
      })
      .catch(() => undefined);
  }, []);

  const people = plannerPeople(state);
  const selectedPerson = people.find((person) => person.id === selectedPersonId) || people[0];
  const personCards = state.cards.filter((card) => cardPersonId(card) === selectedPerson.id);

  const selectPerson = (id: string) => {
    setSelectedPersonId(id);
    AsyncStorage.setItem(SELECTED_PERSON_KEY, id).catch(() => undefined);
  };

  const savePerson = (name: string) => {
    if (!personDialog) return;
    if (personDialog.mode === 'rename') {
      const id = personDialog.person.id;
      planner.update((current) => {
        const list = current.people || [];
        const exists = list.some((person) => person.id === id);
        return { ...current, people: exists ? list.map((person) => (person.id === id ? { ...person, name } : person)) : [...list, { id, name }] };
      });
    } else {
      const id = createId('person');
      planner.update((current) => ({ ...current, people: [...(current.people || []), { id, name }] }));
      selectPerson(id);
    }
    setPersonDialog(null);
  };

  const deletePerson = (person: DebtPerson) => {
    if (person.id === DEFAULT_PERSON_ID) return;
    if (state.cards.some((card) => cardPersonId(card) === person.id)) {
      showSnackbar({ message: tx(`Önce ${person.name} kişisinin kartlarını sil ya da başka bir kişiye taşı.`, `Delete or move ${person.name}'s cards first.`), tone: 'error' });
      return;
    }
    const index = (state.people || []).findIndex((item) => item.id === person.id);
    planner.update((current) => ({ ...current, people: (current.people || []).filter((item) => item.id !== person.id) }));
    selectPerson(DEFAULT_PERSON_ID);
    showSnackbar({
      message: tx(`“${person.name}” silindi.`, `“${person.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          planner.update((current) => {
            const list = [...(current.people || [])];
            if (list.some((item) => item.id === person.id)) return current;
            list.splice(Math.min(Math.max(index, 0), list.length), 0, person);
            return { ...current, people: list };
          }),
      },
    });
  };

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
      if (index < 0) return current;
      // Swap with the nearest card of the same person (other people's cards are hidden).
      const owner = cardPersonId(current.cards[index]);
      let target = index + direction;
      while (target >= 0 && target < current.cards.length && cardPersonId(current.cards[target]) !== owner) target += direction;
      if (target < 0 || target >= current.cards.length) return current;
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
    if (!card.expenses.length && !(card.payments || []).length) {
      removeCard(card);
      return;
    }
    Alert.alert(
      tx('Kart silinsin mi?', 'Delete card?'),
      tx(`“${card.name}” kartı, ${card.expenses.length} harcaması ve ${(card.payments || []).length} ödemesi silinecek.`, `“${card.name}” with its ${card.expenses.length} expenses and ${(card.payments || []).length} payments will be deleted.`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => removeCard(card) },
      ],
    );
  };

  const ctx = chainContext(rates.info, today);
  const summary = summarizePlanner(
    personCards.map((card) => {
      const currentIndex = currentStatementMonthIndex(card, today);
      const period = calcCardPeriod(card, currentIndex, currentIndex, undefined, ctx);
      return { card, period, minimum: calcMinimumPayment(period.statementDebt, card.limit, rates.info.minPaymentRule).amount };
    }),
  );
  const isMe = selectedPerson.id === DEFAULT_PERSON_ID;

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Borç Hesaplayıcı', 'Debt Planner')} icon="wallet-outline" subtitle={tx('Kart borçları, ödemeler ve devreden borç.', 'Card debts, payments and carry-over.')} />

        <ChipRow>
          {people.map((person) => (
            <Chip
              key={person.id}
              label={`${person.name} (${state.cards.filter((card) => cardPersonId(card) === person.id).length})`}
              active={person.id === selectedPerson.id}
              onPress={() => selectPerson(person.id)}
            />
          ))}
          <Chip label={tx('+ Kişi ekle', '+ Add person')} onPress={() => setPersonDialog({ mode: 'add' })} disabled={!planner.hydrated} />
        </ChipRow>
        <ChipRow>
          <SmallButton icon="create-outline" label={tx('Adını değiştir', 'Rename')} onPress={() => setPersonDialog({ mode: 'rename', person: selectedPerson })} disabled={!planner.hydrated} />
          {!isMe ? <SmallButton icon="person-remove-outline" danger label={tx('Kişiyi sil', 'Delete person')} onPress={() => deletePerson(selectedPerson)} /> : null}
        </ChipRow>

        <KpiRow>
          <Kpi label={tx('Ekstre borcu', 'Statement debt')} value={formatTry(summary.totalStatementDebt)} sub={tx(`${selectedPerson.name} · ${personCards.length} kart`, `${selectedPerson.name} · ${personCards.length} cards`)} tone="accent" />
          <Kpi label={tx('Toplam asgari', 'Total minimum')} value={formatTry(summary.totalMinimum)} />
          <Kpi label={tx('Toplam limit', 'Total limit')} value={formatTry(summary.totalLimit)} sub={tx(`Kullanılan ${formatTry(summary.totalUsed)}`, `Used ${formatTry(summary.totalUsed)}`)} />
          <Kpi
            label={tx('Limit kullanımı', 'Utilization')}
            value={summary.utilizationPercent === null ? '--' : `%${formatNumberTr(summary.utilizationPercent, 1)}`}
            sub={summary.utilizationPercent !== null && summary.utilizationPercent > 100 ? tx('Limit aşımı var', 'Over limit') : tx('Taksitler dahil', 'Incl. installments')}
            tone={summary.utilizationPercent !== null && summary.utilizationPercent > 80 ? 'warn' : undefined}
          />
        </KpiRow>

        <FinanceSection title={isMe ? tx('Kartlarım', 'My cards') : tx(`${selectedPerson.name} · kartlar`, `${selectedPerson.name} · cards`)} icon="card-outline">
          <Note tone="info">
            {tx('Tahmini hesaplamadır, bankanızın ekstresi esastır. Harcamaları ve yaptığın ödemeleri gir; ödenmeyen kısım faiz ve vergisiyle bir sonraki ekstreye devreder.', 'This is an estimate; your bank statement is authoritative. Enter expenses and payments; the unpaid part carries to the next statement with interest and tax.')}
          </Note>
          <AppButton
            title={tx('Kart ekle', 'Add card')}
            onPress={() => setDialog({ mode: 'add' })}
            disabled={!planner.hydrated}
            leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />}
          />
          <RateInfoPanel info={rates.info} status={rates.status} loading={rates.loading} onRefresh={() => void rates.refresh()} />
          {planner.hydrated && personCards.length === 0 ? (
            <FText style={fStyles.emptyText}>
              {isMe
                ? tx('Henüz kart yok. Kart ekleyip limitini, hesap kesim ve son ödeme gününü gir; ardından harcamalarını ve ödemelerini ekle.', 'No cards yet. Add a card, then its expenses and payments.')
                : tx(`${selectedPerson.name} için henüz kart yok.`, `No cards for ${selectedPerson.name} yet.`)}
            </FText>
          ) : null}
        </FinanceSection>

        {personCards.map((card, index) => (
          <DebtCardSection
            key={card.id}
            card={card}
            info={rates.info}
            today={today}
            plannedPayment={state.plannedPayments?.[card.id]}
            isFirst={index === 0}
            isLast={index === personCards.length - 1}
            onMove={(direction) => moveCard(card.id, direction)}
            onEdit={() => setDialog({ mode: 'edit', card })}
            onDelete={() => confirmDelete(card)}
            onChange={(producer) => updateCard(card.id, producer)}
            onPlannedPaymentChange={(value) => setPlannedPayment(card.id, value)}
            onDeletedExpense={(expense, restore) =>
              showSnackbar({ message: tx(`“${expense.title}” silindi.`, `“${expense.title}” deleted.`), action: { label: tx('Geri al', 'Undo'), onAction: restore } })
            }
            onDeletedPayment={(payment, restore) =>
              showSnackbar({ message: tx(`${formatTry(payment.amount)} ödeme silindi.`, `${formatTry(payment.amount)} payment deleted.`), action: { label: tx('Geri al', 'Undo'), onAction: restore } })
            }
          />
        ))}

        <Disclaimer />
      </ScrollView>

      {dialog ? (
        <CardFormModal
          visible
          initial={dialog.mode === 'edit' ? dialog.card : null}
          people={people}
          defaultPersonId={selectedPerson.id}
          onClose={() => setDialog(null)}
          onSave={(values) => {
            if (dialog.mode === 'edit') {
              updateCard(dialog.card.id, (card) => applyCardValues(card, values, today));
              if (values.personId !== cardPersonId(dialog.card)) {
                const owner = people.find((person) => person.id === values.personId);
                showSnackbar({ message: tx(`“${values.name}” kartı ${owner?.name || 'diğer kişi'} kişisine taşındı.`, `“${values.name}” moved to ${owner?.name || 'another person'}.`), tone: 'success' });
              }
            } else {
              planner.update((current) => ({ ...current, cards: [...current.cards, applyCardValues({ id: createId('card'), name: '', limit: 0, expenses: [] }, values, today)] }));
            }
            setDialog(null);
          }}
        />
      ) : null}

      {personDialog ? (
        <PersonFormModal
          initial={personDialog.mode === 'rename' ? personDialog.person.name : ''}
          isRename={personDialog.mode === 'rename'}
          onClose={() => setPersonDialog(null)}
          onSave={savePerson}
        />
      ) : null}
    </AppScreen>
  );
}
