import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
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
import { Chip, ChipRow, Disclaimer, Disclosure, FinanceSection, FText, fStyles, Kpi, KpiRow, RateInfoPanel, SmallButton } from '@/components/screens/finance/FinanceUi';
import { useCardRateInfo, usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { MONEY_KEY, normalizeMoney, withSubscriptionCharges } from '@/components/screens/money/moneyCore';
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
const SELECTED_CARD_KEY = 'recto:debtCard';

export default function BorcHesaplayiciScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const planner = usePersistentJson(DEBT_PLANNER_KEY, normalizeDebtPlanner);
  // Para data, read-only here (never updated from this screen): categories + card-paid subscriptions.
  const money = usePersistentJson(MONEY_KEY, normalizeMoney);
  const router = useRouter();
  const reloadPlanner = planner.reload;
  const reloadMoney = money.reload;
  // The Para screen may have changed both keys (bill paid with a card): re-read on focus so this
  // screen never edits a stale copy.
  useFocusEffect(
    useCallback(() => {
      void reloadPlanner();
      void reloadMoney();
    }, [reloadPlanner, reloadMoney]),
  );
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
  // One card at a time: a quick switch instead of scrolling past every card's lists.
  const [selectedCardId, setSelectedCardId] = useState('');
  useEffect(() => {
    AsyncStorage.getItem(SELECTED_CARD_KEY)
      .then((stored) => {
        if (stored) setSelectedCardId(stored);
      })
      .catch(() => undefined);
  }, []);
  const activeCard = personCards.find((card) => card.id === selectedCardId) || personCards[0] || null;
  const selectCard = (id: string) => {
    setSelectedCardId(id);
    AsyncStorage.setItem(SELECTED_CARD_KEY, id).catch(() => undefined);
  };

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
      const period = calcCardPeriod(withSubscriptionCharges(card, money.value.subscriptions, currentIndex), currentIndex, currentIndex, undefined, ctx);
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
          <FText style={fStyles.mutedText}>
            {tx('Harcamalarını ve ödemelerini gir; ‹ › ile aylar arasında gez. Ödenmeyen kısım faiz ve vergisiyle sonraki aya devreder. Tahminidir, bankanın ekstresi esastır.', 'Enter expenses and payments; move between months with ‹ ›. The unpaid part carries to the next month with interest and tax. Estimate only.')}
          </FText>
          <AppButton
            title={tx('Kart ekle', 'Add card')}
            onPress={() => setDialog({ mode: 'add' })}
            disabled={!planner.hydrated}
            leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />}
          />
          <Disclosure title={tx('Faiz oranları ve asgari ödeme kuralı', 'Rates and minimum payment rule')}>
            <RateInfoPanel info={rates.info} status={rates.status} loading={rates.loading} onRefresh={() => void rates.refresh()} />
          </Disclosure>
          {planner.hydrated && personCards.length === 0 ? (
            <FText style={fStyles.emptyText}>
              {isMe
                ? tx('Henüz kart yok. Kart ekleyip limitini, hesap kesim ve son ödeme gününü gir; ardından harcamalarını ve ödemelerini ekle.', 'No cards yet. Add a card, then its expenses and payments.')
                : tx(`${selectedPerson.name} için henüz kart yok.`, `No cards for ${selectedPerson.name} yet.`)}
            </FText>
          ) : null}
        </FinanceSection>

        {personCards.length > 1 ? (
          <ChipRow>
            {personCards.map((card) => (
              <Chip key={card.id} label={card.name} active={card.id === activeCard?.id} onPress={() => selectCard(card.id)} />
            ))}
          </ChipRow>
        ) : null}

        {activeCard ? [activeCard].map((card) => (
          <DebtCardSection
            key={card.id}
            card={card}
            info={rates.info}
            today={today}
            subscriptions={money.value.subscriptions}
            categories={money.value.categories}
            onOpenPara={() => router.push('/tools/para' as Href)}
            onImported={(count, restore) =>
              showSnackbar({ message: tx(`${count} harcama içe aktarıldı.`, `${count} expenses imported.`), tone: 'success', action: { label: tx('Geri al', 'Undo'), onAction: restore } })
            }
            onEdit={() => setDialog({ mode: 'edit', card })}
            onDelete={() => confirmDelete(card)}
            onChange={(producer) => updateCard(card.id, producer)}
            onDeletedExpense={(expense, restore) =>
              showSnackbar({ message: tx(`“${expense.title}” silindi.`, `“${expense.title}” deleted.`), action: { label: tx('Geri al', 'Undo'), onAction: restore } })
            }
            onDeletedPayment={(payment, restore) =>
              showSnackbar({ message: tx(`${formatTry(payment.amount)} ödeme silindi.`, `${formatTry(payment.amount)} payment deleted.`), action: { label: tx('Geri al', 'Undo'), onAction: restore } })
            }
          />
        )) : null}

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
              const newId = createId('card');
              planner.update((current) => ({ ...current, cards: [...current.cards, applyCardValues({ id: newId, name: '', limit: 0, expenses: [] }, values, today)] }));
              selectCard(newId);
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
