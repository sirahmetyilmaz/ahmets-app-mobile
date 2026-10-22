import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { readAmount } from '@/components/screens/finance/financeInput';
import {
  calcCardPeriod,
  calcMinimumPayment,
  calcNextMonth,
  cardPersonId,
  createId,
  currentStatementMonthIndex,
  DEFAULT_PERSON_ID,
  daysInMonth,
  dueDateForStatement,
  formatIsoDateTr,
  formatMonthIndexTr,
  MAX_INSTALLMENTS,
  monthFromIndex,
  parseIsoDate,
  pickRateTier,
  simulatePayoff,
  toIsoDate,
  type CardChainContext,
  type CardRateInfo,
  type DebtCard,
  type DebtExpense,
  type DebtPayment,
  type DebtPerson,
  type PayoffResult,
} from '@/components/screens/finance/financeMath';
import {
  Chip,
  ChipRow,
  DataTable,
  describeTierRange,
  Disclosure,
  Field,
  FinanceSection,
  formatRate,
  FText,
  fStyles,
  Kpi,
  KpiRow,
  Note,
  ResultRow,
  SmallButton,
} from '@/components/screens/finance/FinanceUi';
import { homeColors } from '@/components/screens/home/homeTheme';
import { AppButton } from '@/components/ui/AppButton';
import { uiRadius } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry, parseIntegerStrict } from '@/utils/numberFormat';

type Tx = (tr: string, en: string) => string;

export const amountText = (value: number | undefined | null) => (value === undefined || value === null ? '' : formatNumberTr(value));

function readDay(text: string, tx: Tx): { value: number | null; error?: string } {
  if (!text.trim()) return { value: null };
  const value = parseIntegerStrict(text);
  if (!Number.isFinite(value) || value < 1 || value > 31) return { value: null, error: tx('1–31 arası bir gün girin.', 'Enter a day between 1 and 31.') };
  return { value };
}

function defaultDateForPeriod(card: DebtCard, monthIndex: number, today: string, currentIndex: number): string {
  if (monthIndex === currentIndex) return today;
  const { year, month } = monthFromIndex(monthIndex);
  const day = card.statementDay ? Math.min(card.statementDay, daysInMonth(year, month)) : 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const isoToDate = (iso: string) => {
  const parsed = parseIsoDate(iso);
  return parsed ? new Date(parsed.year, parsed.month - 1, parsed.day, 12) : new Date();
};

export const chainContext = (info: CardRateInfo, today: string): CardChainContext => ({ today, rule: info.minPaymentRule, tiers: info.tiers });

export type CardFormValues = { name: string; limit: number; carriedBalance: number | null; statementDay: number | null; dueDay: number | null; personId: string };

// Same rules as the web app (DebtPlannerPage.applyCardValues).
export function applyCardValues(card: DebtCard, values: CardFormValues, today: string): DebtCard {
  const next: DebtCard = { ...card, name: values.name, limit: values.limit };
  if (values.personId && values.personId !== DEFAULT_PERSON_ID) next.personId = values.personId;
  else delete next.personId;
  if (values.statementDay) next.statementDay = values.statementDay;
  else delete next.statementDay;
  if (values.dueDay) next.dueDay = values.dueDay;
  else delete next.dueDay;
  if (values.carriedBalance && values.carriedBalance > 0) {
    // Pinned to the statement it was entered for, so it does not follow every new month.
    if (values.carriedBalance !== card.carriedBalance || card.carriedMonth === undefined) {
      next.carriedMonth = currentStatementMonthIndex(next, today);
    }
    next.carriedBalance = values.carriedBalance;
  } else {
    delete next.carriedBalance;
    delete next.carriedMonth;
  }
  return next;
}

export function PersonFormModal({ initial, isRename, onClose, onSave }: { initial: string; isRename: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const { tx } = useLanguage();
  const [name, setName] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const error = name.trim() ? undefined : tx('İsim gerekli.', 'Name is required.');
  const submit = () => {
    setSubmitted(true);
    if (error) return;
    onSave(name.trim().replace(/\s+/g, ' ').slice(0, 40));
  };
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={localStyles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={localStyles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={localStyles.modalContent}>
            <FText style={localStyles.modalTitle} accessibilityRole="header">{isRename ? tx('Adını değiştir', 'Rename') : tx('Kişi ekle', 'Add person')}</FText>
            <Field
              label={tx('İsim', 'Name')}
              hint={isRename ? undefined : tx('Kartlarını ve ödemelerini bu kişi adına ayrı takip edersin. Veriler senin hesabında durur.', "Track this person's cards and payments separately. Data stays in your account.")}
              error={submitted ? error : undefined}
              value={name}
              maxLength={40}
              onChangeText={setName}
              placeholder={tx('Örn: Mehmet', 'Ex: Alex')}
              autoFocus
            />
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function CardFormModal({ visible, initial, people, defaultPersonId, onClose, onSave }: {
  visible: boolean;
  initial: DebtCard | null;
  people: DebtPerson[];
  defaultPersonId: string;
  onClose: () => void;
  onSave: (values: CardFormValues) => void;
}) {
  const { tx } = useLanguage();
  const [personId, setPersonId] = useState(initial ? cardPersonId(initial) : defaultPersonId);
  const [name, setName] = useState(initial?.name || '');
  const [limit, setLimit] = useState(amountText(initial?.limit || null));
  const [carried, setCarried] = useState(amountText(initial?.carriedBalance));
  const [statementDay, setStatementDay] = useState(initial?.statementDay ? String(initial.statementDay) : '');
  const [dueDay, setDueDay] = useState(initial?.dueDay ? String(initial.dueDay) : '');
  const [submitted, setSubmitted] = useState(false);

  const limitValue = readAmount(limit, tx);
  const limitError = !limit.trim() ? tx('Bu alan gerekli.', 'Required.') : limitValue.error;
  const carriedValue = readAmount(carried, tx, true);
  const statementValue = readDay(statementDay, tx);
  const dueValue = readDay(dueDay, tx);
  const nameError = name.trim() ? undefined : tx('Kart adı gerekli.', 'Card name is required.');

  const submit = () => {
    setSubmitted(true);
    if (nameError || limitError || limitValue.value === null || carriedValue.error || statementValue.error || dueValue.error) return;
    onSave({ name: name.trim().slice(0, 80), limit: limitValue.value, carriedBalance: carriedValue.value, statementDay: statementValue.value, dueDay: dueValue.value, personId });
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={localStyles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={localStyles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={localStyles.modalContent}>
            <FText style={localStyles.modalTitle} accessibilityRole="header">{initial ? tx('Kartı düzenle', 'Edit card') : tx('Kart ekle', 'Add card')}</FText>
            <Field label={tx('Kart adı', 'Card name')} error={submitted ? nameError : undefined} value={name} maxLength={80} onChangeText={setName} placeholder={tx('Örn: Bonus', 'Ex: Bonus')} />
            <Field label={tx('Kart limiti (TL)', 'Card limit (TL)')} error={submitted || limit ? limitError : undefined} value={limit} onChangeText={setLimit} keyboardType="decimal-pad" placeholder={tx('Örn: 85.000', 'Ex: 85000')} />
            <View style={fStyles.twoCol}>
              <View style={fStyles.colFlex}>
                <Field label={tx('Hesap kesim günü', 'Statement day')} hint={tx('Opsiyonel', 'Optional')} error={statementValue.error} value={statementDay} onChangeText={setStatementDay} keyboardType="number-pad" placeholder="15" />
              </View>
              <View style={fStyles.colFlex}>
                <Field label={tx('Son ödeme günü', 'Due day')} hint={tx('Opsiyonel', 'Optional')} error={dueValue.error} value={dueDay} onChangeText={setDueDay} keyboardType="number-pad" placeholder="25" />
              </View>
            </View>
            <Field
              label={tx('Başlangıç devreden borcu (opsiyonel, TL)', 'Opening carried balance (optional, TL)')}
              hint={tx('Ödemelerini girmeye başlamadan önceki aydan kalan borç; açık ekstreye eklenir. Sonraki aylarda devreden tutar ödemelerinden otomatik hesaplanır.', 'Balance from before you started entering payments; added to the open statement. Later carry-overs are calculated from your payments.')}
              error={carriedValue.error}
              value={carried}
              onChangeText={setCarried}
              keyboardType="decimal-pad"
              placeholder={tx('Örn: 2.500', 'Ex: 2500')}
            />
            {people.length > 1 ? (
              <View style={fStyles.field}>
                <FText style={fStyles.fieldLabel}>{tx('Kimin kartı?', 'Whose card?')}</FText>
                <ChipRow>
                  {people.map((person) => <Chip key={person.id} label={person.name} active={personId === person.id} onPress={() => setPersonId(person.id)} />)}
                </ChipRow>
              </View>
            ) : null}
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type CardSectionProps = {
  card: DebtCard;
  info: CardRateInfo;
  today: string;
  plannedPayment: number | undefined;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: -1 | 1) => void;
  onEdit: () => void;
  onDelete: () => void;
  onChange: (producer: (card: DebtCard) => DebtCard) => void;
  onPlannedPaymentChange: (value: number | null) => void;
  onDeletedExpense: (expense: DebtExpense, restore: () => void) => void;
  onDeletedPayment: (payment: DebtPayment, restore: () => void) => void;
};

export function DebtCardSection({ card, info, today, plannedPayment, isFirst, isLast, onMove, onEdit, onDelete, onChange, onPlannedPaymentChange, onDeletedExpense, onDeletedPayment }: CardSectionProps) {
  const { tx } = useLanguage();
  const currentIndex = currentStatementMonthIndex(card, today);
  const [offset, setOffset] = useState(0);
  const monthIndex = currentIndex + offset;
  const ctx = chainContext(info, today);
  const period = calcCardPeriod(card, monthIndex, currentIndex, undefined, ctx);
  // The last statement that was cut: usually the one being paid right now.
  const previous = calcCardPeriod(card, currentIndex - 1, currentIndex, 0, ctx);
  const showPreviousReminder = offset === 0 && previous.remaining > 0 && !previous.duePassed;
  const [editingPayment, setEditingPayment] = useState<DebtPayment | null>(null);
  const minimum = calcMinimumPayment(period.statementDebt, card.limit, info.minPaymentRule);
  const minimumLeft = Math.max(0, minimum.amount - period.paidTotal);

  const savePayment = (saved: DebtPayment) => {
    onChange((current) => {
      const list = current.payments || [];
      const exists = list.some((item) => item.id === saved.id);
      return { ...current, payments: exists ? list.map((item) => (item.id === saved.id ? saved : item)) : [...list, saved] };
    });
    setEditingPayment(null);
  };

  const deletePayment = (removed: DebtPayment) => {
    const index = (card.payments || []).findIndex((item) => item.id === removed.id);
    onChange((current) => {
      const payments = (current.payments || []).filter((item) => item.id !== removed.id);
      const next: DebtCard = { ...current, payments };
      if (!payments.length) delete next.payments;
      return next;
    });
    onDeletedPayment(removed, () =>
      onChange((current) => {
        const payments = [...(current.payments || [])];
        if (payments.some((item) => item.id === removed.id)) return current;
        payments.splice(Math.min(Math.max(index, 0), payments.length), 0, removed);
        return { ...current, payments };
      }),
    );
  };
  const tier = pickRateTier(info.tiers, period.statementDebt);
  const [paymentText, setPaymentText] = useState(() => amountText(plannedPayment));
  const payment = readAmount(paymentText, tx, true);
  const [editingExpense, setEditingExpense] = useState<DebtExpense | null>(null);
  const [formOpen, setFormOpen] = useState(card.expenses.length === 0);
  const [showAll, setShowAll] = useState(false);

  // The planned payment lives in the synced planner: typing is debounced (and flushed on blur/unmount)
  // so every keystroke does not rewrite and upload the whole planner.
  const paymentFocusedRef = useRef(false);
  const paymentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPaymentRef = useRef<{ value: number | null } | null>(null);
  const onPlannedPaymentChangeRef = useRef(onPlannedPaymentChange);
  onPlannedPaymentChangeRef.current = onPlannedPaymentChange;

  const flushPayment = useCallback(() => {
    if (paymentTimerRef.current) {
      clearTimeout(paymentTimerRef.current);
      paymentTimerRef.current = null;
    }
    const pending = pendingPaymentRef.current;
    if (!pending) return;
    pendingPaymentRef.current = null;
    onPlannedPaymentChangeRef.current(pending.value);
  }, []);

  useEffect(() => () => flushPayment(), [flushPayment]);

  // A newer value from another device is shown unless the user is typing here.
  const lastPlannedRef = useRef(plannedPayment);
  useEffect(() => {
    if (lastPlannedRef.current === plannedPayment) return;
    lastPlannedRef.current = plannedPayment;
    if (paymentFocusedRef.current || pendingPaymentRef.current) return;
    setPaymentText((current) => {
      const parsed = readAmount(current, tx, true);
      return !parsed.error && (parsed.value ?? undefined) === plannedPayment ? current : amountText(plannedPayment);
    });
  }, [plannedPayment, tx]);

  const changePayment = (text: string, immediate = false) => {
    setPaymentText(text);
    const parsed = readAmount(text, tx, true);
    if (parsed.error) return;
    if ((parsed.value ?? undefined) === plannedPayment) {
      // Back to the stored value: nothing to save.
      pendingPaymentRef.current = null;
      if (paymentTimerRef.current) {
        clearTimeout(paymentTimerRef.current);
        paymentTimerRef.current = null;
      }
      return;
    }
    pendingPaymentRef.current = { value: parsed.value };
    if (immediate) {
      flushPayment();
      return;
    }
    if (paymentTimerRef.current) clearTimeout(paymentTimerRef.current);
    paymentTimerRef.current = setTimeout(flushPayment, 400);
  };

  // Plans start from what is still unpaid on this statement (recorded payments already count).
  const planned = payment.value !== null && period.remaining > 0 ? calcNextMonth({ debt: period.remaining, payment: payment.value, minPayment: minimumLeft, tier: tier.tier }) : null;
  const unpaid = period.remaining > 0 ? calcNextMonth({ debt: period.remaining, payment: 0, minPayment: minimumLeft, tier: tier.tier }) : null;
  const payoff = payment.value !== null && payment.value > 0
    ? simulatePayoff({ startBalance: period.remaining, monthlyPayment: payment.value, limit: card.limit, rule: info.minPaymentRule, tiers: info.tiers, futureCharges: period.futureCharges })
    : null;
  const usagePercent = card.limit > 0 ? (period.usedLimit / card.limit) * 100 : null;
  const dueDate = dueDateForStatement(card, monthIndex);

  const saveExpense = (expense: DebtExpense) => {
    onChange((current) => {
      const exists = current.expenses.some((item) => item.id === expense.id);
      return { ...current, expenses: exists ? current.expenses.map((item) => (item.id === expense.id ? expense : item)) : [...current.expenses, expense] };
    });
    setEditingExpense(null);
  };

  const deleteExpense = (expense: DebtExpense) => {
    const index = card.expenses.findIndex((item) => item.id === expense.id);
    onChange((current) => ({ ...current, expenses: current.expenses.filter((item) => item.id !== expense.id) }));
    onDeletedExpense(expense, () =>
      onChange((current) => {
        if (current.expenses.some((item) => item.id === expense.id)) return current;
        const expenses = [...current.expenses];
        expenses.splice(Math.min(Math.max(index, 0), expenses.length), 0, expense);
        return { ...current, expenses };
      }),
    );
  };

  const startEdit = (expense: DebtExpense) => {
    setEditingExpense(expense);
    setFormOpen(true);
  };

  return (
    <FinanceSection
      title={card.name}
      icon="card-outline"
      actions={
        <>
          <SmallButton icon="arrow-up" onPress={() => onMove(-1)} disabled={isFirst} accessibilityLabel={tx('Yukarı taşı', 'Move up')} />
          <SmallButton icon="arrow-down" onPress={() => onMove(1)} disabled={isLast} accessibilityLabel={tx('Aşağı taşı', 'Move down')} />
          <SmallButton icon="create-outline" onPress={onEdit} accessibilityLabel={tx('Kartı düzenle', 'Edit card')} />
          <SmallButton icon="trash-outline" danger onPress={onDelete} accessibilityLabel={tx('Kartı sil', 'Delete card')} />
        </>
      }
    >
      <FText style={fStyles.mutedText}>
        {[
          tx(`Limit ${formatTry(card.limit)}`, `Limit ${formatTry(card.limit)}`),
          card.statementDay ? tx(`Kesim: ayın ${card.statementDay}’i`, `Statement: day ${card.statementDay}`) : tx('Kesim günü yok (takvim ayı)', 'No statement day (calendar month)'),
          card.dueDay ? tx(`Son ödeme: ${dueDate ? formatIsoDateTr(dueDate) : `ayın ${card.dueDay}’i`}`, `Due: ${dueDate ? formatIsoDateTr(dueDate) : `day ${card.dueDay}`}`) : null,
        ].filter(Boolean).join(' · ')}
      </FText>
      <View style={localStyles.usageBar} accessibilityLabel={tx('Limit kullanımı', 'Limit usage')}>
        <View
          style={[
            localStyles.usageFill,
            { width: `${Math.min(100, Math.max(0, usagePercent ?? 0))}%` },
            usagePercent !== null && usagePercent > 100 ? localStyles.usageOver : usagePercent !== null && usagePercent > 80 ? localStyles.usageHigh : null,
          ]}
        />
      </View>
      <FText style={fStyles.mutedText}>
        {tx(
          `Kullanılan ${formatTry(period.usedLimit)}${usagePercent !== null ? ` (%${formatNumberTr(usagePercent, 1)})` : ''} · kullanılabilir ${formatTry(period.availableLimit)}`,
          `Used ${formatTry(period.usedLimit)}${usagePercent !== null ? ` (${formatNumberTr(usagePercent, 1)}%)` : ''} · available ${formatTry(period.availableLimit)}`,
        )}
      </FText>

      <View style={localStyles.periodRow}>
        <SmallButton icon="chevron-back" onPress={() => setOffset((value) => value - 1)} accessibilityLabel={tx('Önceki ekstre', 'Previous statement')} />
        <FText style={localStyles.periodText}>{tx(`${formatMonthIndexTr(monthIndex)} ekstresi`, `${formatMonthIndexTr(monthIndex)} statement`)}</FText>
        <SmallButton icon="chevron-forward" onPress={() => setOffset((value) => value + 1)} accessibilityLabel={tx('Sonraki ekstre', 'Next statement')} />
      </View>
      {offset !== 0 ? <SmallButton icon="return-up-back" label={tx('Açık ekstreye dön', 'Back to open statement')} onPress={() => setOffset(0)} /> : null}
      {showPreviousReminder ? (
        <View style={fStyles.field}>
          <Note tone="warn">
            {tx(
              `${formatMonthIndexTr(currentIndex - 1)} ekstresinde ${formatTry(previous.remaining)} ödenmemiş görünüyor${previous.dueDate ? ` (son ödeme ${formatIsoDateTr(previous.dueDate)})` : ''}.`,
              `${formatTry(previous.remaining)} looks unpaid on the ${formatMonthIndexTr(currentIndex - 1)} statement${previous.dueDate ? ` (due ${formatIsoDateTr(previous.dueDate)})` : ''}.`,
            )}
          </Note>
          <SmallButton icon="arrow-back" label={tx('O ekstreye git ve ödeme ekle', 'Go there and add a payment')} onPress={() => setOffset(-1)} />
        </View>
      ) : null}

      <FText style={fStyles.subtitle}>{tx('Bu ekstredeki kalemler', 'Items on this statement')}</FText>
      {period.lines.length === 0 && period.carried === 0 && period.carriedIn === 0 && period.creditIn === 0 ? <FText style={fStyles.emptyText}>{tx('Bu döneme düşen harcama yok.', 'No items in this period.')}</FText> : null}
      <View style={localStyles.list}>
        {period.carriedIn > 0 ? (
          <View style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle}>{tx('Önceki ekstreden devreden', 'Carried from last statement')}</FText>
              <FText style={fStyles.mutedText}>{tx('Ödenmeyen kısım + faiz ve vergi', 'Unpaid part + interest and tax')}</FText>
            </View>
            <FText style={localStyles.lineAmount}>{formatTry(period.carriedIn)}</FText>
          </View>
        ) : null}
        {period.creditIn > 0 ? (
          <View style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle}>{tx('Önceki fazla ödeme', 'Earlier overpayment')}</FText>
              <FText style={fStyles.mutedText}>{tx('Bu ekstreden düşülür', 'Deducted from this statement')}</FText>
            </View>
            <FText style={localStyles.lineAmount}>−{formatTry(period.creditIn)}</FText>
          </View>
        ) : null}
        {period.carried > 0 ? (
          <View style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle}>{tx('Başlangıç devreden borcu', 'Opening balance')}</FText>
            </View>
            <FText style={localStyles.lineAmount}>{formatTry(period.carried)}</FText>
          </View>
        ) : null}
        {period.lines.map((line) => (
          <View key={line.expense.id} style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle} numberOfLines={2}>{line.expense.title}</FText>
              <FText style={fStyles.mutedText}>
                {formatIsoDateTr(line.expense.date)}
                {line.installmentCount > 1 ? tx(` · ${line.installmentNo}/${line.installmentCount}. taksit (${formatTry(line.expense.amount)})`, ` · installment ${line.installmentNo}/${line.installmentCount} (${formatTry(line.expense.amount)})`) : ''}
              </FText>
            </View>
            <FText style={localStyles.lineAmount}>{formatTry(line.share)}</FText>
            <SmallButton icon="create-outline" onPress={() => startEdit(line.expense)} accessibilityLabel={tx(`${line.expense.title} düzenle`, `Edit ${line.expense.title}`)} />
            <SmallButton icon="trash-outline" danger onPress={() => deleteExpense(line.expense)} accessibilityLabel={tx(`${line.expense.title} sil`, `Delete ${line.expense.title}`)} />
          </View>
        ))}
      </View>
      <ResultRow label={tx('Ekstre borcu', 'Statement balance')} value={formatTry(period.statementDebt)} total />
      {period.futureInstallmentTotal > 0 ? (
        <FText style={fStyles.mutedText}>{tx(`Sonraki ekstrelere kalan taksitler: ${formatTry(period.futureInstallmentTotal)}`, `Installments left for later statements: ${formatTry(period.futureInstallmentTotal)}`)}</FText>
      ) : null}

      <PaymentsBlock
        card={card}
        period={period}
        monthIndex={monthIndex}
        currentIndex={currentIndex}
        minimumLeft={minimumLeft}
        today={today}
        editing={editingPayment}
        onEdit={setEditingPayment}
        onCancelEdit={() => setEditingPayment(null)}
        onSave={savePayment}
        onDelete={deletePayment}
      />

      {formOpen ? (
        <ExpenseForm
          key={editingExpense ? editingExpense.id : `new-${monthIndex}`}
          initial={editingExpense}
          defaultDate={defaultDateForPeriod(card, monthIndex, today, currentIndex)}
          onSave={saveExpense}
          onCancel={() => {
            setEditingExpense(null);
            setFormOpen(false);
          }}
        />
      ) : (
        <SmallButton icon="add" label={tx('Harcama ekle', 'Add expense')} onPress={() => setFormOpen(true)} />
      )}

      <Disclosure title={tx(`Tüm harcamalar (${card.expenses.length})`, `All expenses (${card.expenses.length})`)} defaultOpen={showAll}>
        {card.expenses.length === 0 ? <FText style={fStyles.emptyText}>{tx('Harcama yok.', 'No expenses.')}</FText> : null}
        {[...card.expenses].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).map((expense) => (
          <View key={expense.id} style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle} numberOfLines={2}>{expense.title}</FText>
              <FText style={fStyles.mutedText}>{`${formatIsoDateTr(expense.date)} · ${expense.installments ? tx(`${expense.installments} taksit`, `${expense.installments} installments`) : tx('Tek çekim', 'Single payment')}`}</FText>
            </View>
            <FText style={localStyles.lineAmount}>{formatTry(expense.amount)}</FText>
            <SmallButton icon="create-outline" onPress={() => { setShowAll(true); startEdit(expense); }} accessibilityLabel={tx(`${expense.title} düzenle`, `Edit ${expense.title}`)} />
            <SmallButton icon="trash-outline" danger onPress={() => deleteExpense(expense)} accessibilityLabel={tx(`${expense.title} sil`, `Delete ${expense.title}`)} />
          </View>
        ))}
      </Disclosure>

      <FText style={fStyles.subtitle}>{tx('Ödeme planı', 'Payment plan')}</FText>
      <KpiRow>
        <Kpi
          label={tx('Asgari ödeme', 'Minimum')}
          value={formatTry(minimum.amount)}
          sub={period.paidTotal > 0
            ? (minimumLeft > 0 ? tx(`Kalan asgari ${formatTry(minimumLeft)}`, `Minimum left ${formatTry(minimumLeft)}`) : tx('Asgari ödendi', 'Minimum paid'))
            : `%${formatNumberTr(minimum.ratePercent)} · ${info.minPaymentRule.source}`}
          tone={period.paidTotal > 0 && minimumLeft === 0 ? 'good' : 'accent'}
        />
        <Kpi label={tx('Faiz kademesi', 'Rate tier')} value={formatRate(tier.tier.monthlyContractRate)} sub={tx(`${describeTierRange(info.tiers, tier.index, tx)} · gecikme ${formatRate(tier.tier.monthlyDelayRate)}`, `${describeTierRange(info.tiers, tier.index, tx)} · late ${formatRate(tier.tier.monthlyDelayRate)}`)} />
      </KpiRow>
      {minimum.overLimit > 0 ? <Note tone="warn">{tx(`Borç limiti ${formatTry(minimum.overLimit)} aşıyor; banka limit aşımını asgariye ekleyebilir.`, `Balance exceeds the limit by ${formatTry(minimum.overLimit)}; the bank may add it to the minimum.`)}</Note> : null}
      <Field
        label={tx('Planlanan aylık ödeme (TL)', 'Planned monthly payment (TL)')}
        hint={period.paidTotal > 0
          ? tx(`Bu ekstrede ödenen ${formatTry(period.paidTotal)} düşüldü; plan kalan ${formatTry(period.remaining)} üzerinden.`, `${formatTry(period.paidTotal)} already paid; the plan uses the remaining ${formatTry(period.remaining)}.`)
          : tx('Bu ay ve sonraki aylarda ödemeyi düşündüğün sabit tutar.', 'Fixed amount you plan to pay this and next months.')}
        error={payment.error}
        value={paymentText}
        onChangeText={(text) => changePayment(text)}
        onFocus={() => {
          paymentFocusedRef.current = true;
        }}
        onBlur={() => {
          paymentFocusedRef.current = false;
          flushPayment();
        }}
        keyboardType="decimal-pad"
        placeholder={tx(`Örn: ${formatNumberTr(Math.ceil(minimum.amount))}`, `Ex: ${formatNumberTr(Math.ceil(minimum.amount))}`)}
      />
      <ChipRow>
        <Chip label={tx('Asgari', 'Minimum')} onPress={() => changePayment(amountText(minimumLeft), true)} disabled={minimumLeft <= 0} />
        <Chip label={tx('Tamamı', 'Full')} onPress={() => changePayment(amountText(period.remaining), true)} disabled={period.remaining <= 0} />
        {paymentText ? <Chip label={tx('Temizle', 'Clear')} onPress={() => changePayment('', true)} /> : null}
      </ChipRow>

      {planned ? (
        <View>
          <ResultRow label={tx('Ödeme', 'Payment')} value={formatTry(planned.payment)} />
          <ResultRow label={tx('Kalan borç', 'Remaining')} value={formatTry(planned.remaining)} />
          <ResultRow
            label={tx('Gelecek ay faiz', 'Next month interest')}
            value={formatTry(planned.interest)}
            hint={planned.unpaidMinimum > 0
              ? tx(`Gecikme ${formatTry(planned.delayInterest)} + akdi ${formatTry(planned.contractInterest)}`, `Late ${formatTry(planned.delayInterest)} + contract ${formatTry(planned.contractInterest)}`)
              : tx(`Akdi ${formatRate(tier.tier.monthlyContractRate)}`, `Contract ${formatRate(tier.tier.monthlyContractRate)}`)}
          />
          <ResultRow label="KKDF + BSMV" value={formatTry(planned.kkdf + planned.bsmv)} />
          <ResultRow label={tx('Gelecek ay devreden', 'Carried to next month')} value={formatTry(planned.nextBalance)} total tone={planned.unpaidMinimum > 0 ? 'bad' : undefined} />
          {planned.unpaidMinimum > 0 ? (
            <Note tone="bad">{tx(`Ödeme asgarinin ${formatTry(planned.unpaidMinimum)} altında: bu kısma gecikme faizi işler.`, `Payment is ${formatTry(planned.unpaidMinimum)} below the minimum: late interest applies to it.`)}</Note>
          ) : null}
        </View>
      ) : null}

      {unpaid ? (
        <Disclosure title={tx('Hiç ödemezsem ne olur?', 'What if I pay nothing?')}>
          <ResultRow label={tx(`Asgari kısma gecikme (${formatRate(tier.tier.monthlyDelayRate)})`, `Late on minimum (${formatRate(tier.tier.monthlyDelayRate)})`)} value={formatTry(unpaid.delayInterest)} hint={tx(`${formatTry(unpaid.unpaidMinimum)} üzerinden`, `on ${formatTry(unpaid.unpaidMinimum)}`)} />
          <ResultRow label={tx(`Kalana akdi (${formatRate(tier.tier.monthlyContractRate)})`, `Contract on rest (${formatRate(tier.tier.monthlyContractRate)})`)} value={formatTry(unpaid.contractInterest)} hint={tx(`${formatTry(unpaid.contractBase)} üzerinden`, `on ${formatTry(unpaid.contractBase)}`)} />
          <ResultRow label="KKDF + BSMV (%30)" value={formatTry(unpaid.kkdf + unpaid.bsmv)} />
          <ResultRow label={tx('Gelecek ay borç', 'Next month balance')} value={formatTry(unpaid.nextBalance)} total tone="bad" />
          <FText style={fStyles.mutedText}>
            {tx('Varsayımlar: bir tam aylık faiz; asgarinin ödenmeyen kısmına gecikme, kalanına akdi faiz; gecikme ücreti, yasal takip ve kart kapanması dahil değil.', 'Assumptions: one full month; late rate on the unpaid minimum, contract rate on the rest; fees, legal follow-up and card suspension are not included.')}
          </FText>
        </Disclosure>
      ) : null}

      {payoff ? <PayoffBlock payoff={payoff} startMonthIndex={monthIndex} /> : null}
    </FinanceSection>
  );
}

function ExpenseForm({ initial, defaultDate, onSave, onCancel }: { initial: DebtExpense | null; defaultDate: string; onSave: (expense: DebtExpense) => void; onCancel: () => void }) {
  const { tx } = useLanguage();
  const [mode, setMode] = useState<'single' | 'total'>(() => (initial && initial.title === 'Dönem toplamı' ? 'total' : 'single'));
  const [title, setTitle] = useState(initial?.title || '');
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [date, setDate] = useState(initial?.date || defaultDate);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [installments, setInstallments] = useState(initial?.installments ? String(initial.installments) : '');
  const [submitted, setSubmitted] = useState(false);

  const amountValue = readAmount(amount, tx);
  const amountError = !amount.trim() ? tx('Bu alan gerekli.', 'Required.') : amountValue.error;
  const installmentValue = installments.trim() ? parseIntegerStrict(installments) : 1;
  const installmentError = !Number.isFinite(installmentValue) || installmentValue < 1 || installmentValue > MAX_INSTALLMENTS ? tx(`Taksit 1–${MAX_INSTALLMENTS} arası tam sayı olmalı.`, `Installments must be a whole number 1–${MAX_INSTALLMENTS}.`) : undefined;
  const titleError = mode === 'single' && !title.trim() ? tx('Başlık gerekli.', 'Title is required.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (amountValue.value === null || installmentError || titleError || !parseIsoDate(date)) return;
    const expense: DebtExpense = {
      ...(initial || {}),
      id: initial?.id || createId('exp'),
      title: mode === 'total' ? 'Dönem toplamı' : title.trim().slice(0, 80),
      amount: amountValue.value,
      date,
    };
    if (installmentValue > 1) expense.installments = installmentValue;
    else delete expense.installments;
    onSave(expense);
    if (!initial) {
      setTitle('');
      setAmount('');
      setInstallments('');
      setSubmitted(false);
    }
  };

  return (
    <View style={fStyles.panel}>
      <View style={localStyles.formHead}>
        <FText style={fStyles.subtitle}>{initial ? tx('Harcamayı düzenle', 'Edit expense') : tx('Harcama ekle', 'Add expense')}</FText>
        <ChipRow>
          <Chip label={tx('Tek tek', 'Itemized')} active={mode === 'single'} onPress={() => setMode('single')} />
          <Chip label={tx('Tek toplam', 'Single total')} active={mode === 'total'} onPress={() => setMode('total')} />
        </ChipRow>
      </View>
      {mode === 'single' ? (
        <Field label={tx('Başlık', 'Title')} error={submitted ? titleError : undefined} value={title} maxLength={80} onChangeText={setTitle} placeholder={tx('Örn: Market', 'Ex: Groceries')} />
      ) : null}
      <Field
        label={mode === 'total' ? tx('Dönem toplamı (TL)', 'Statement total (TL)') : tx('Tutar (TL)', 'Amount (TL)')}
        error={submitted || amount ? amountError : undefined}
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        placeholder={tx('Örn: 1.250,90', 'Ex: 1250.90')}
      />
      <View style={fStyles.twoCol}>
        <View style={[fStyles.colFlex, fStyles.field]}>
          <FText style={fStyles.fieldLabel}>{tx('Tarih', 'Date')}</FText>
          <Pressable
            style={({ pressed }) => [localStyles.dateButton, pressed ? fStyles.pressed : null]}
            onPress={() => setPickerVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={tx(`Tarih: ${formatIsoDateTr(date)}`, `Date: ${formatIsoDateTr(date)}`)}
          >
            <Ionicons name="calendar-outline" size={18} color={homeColors.accent} />
            <FText style={localStyles.dateText}>{formatIsoDateTr(date)}</FText>
          </Pressable>
        </View>
        <View style={fStyles.colFlex}>
          <Field
            label={tx('Taksit', 'Installments')}
            hint={tx('Boş = tek çekim', 'Empty = single')}
            error={installments ? installmentError : undefined}
            value={installments}
            onChangeText={setInstallments}
            keyboardType="number-pad"
            placeholder="6"
          />
        </View>
      </View>
      {amountValue.value !== null && installmentValue > 1 && !installmentError ? (
        <FText style={fStyles.mutedText}>{tx(`Aylık pay ≈ ${formatTry(amountValue.value / installmentValue)} × ${installmentValue} ay`, `Monthly share ≈ ${formatTry(amountValue.value / installmentValue)} × ${installmentValue} months`)}</FText>
      ) : null}
      <View style={fStyles.buttonRow}>
        <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
        <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onCancel} style={fStyles.buttonFlex} />
      </View>
      <DateTimePickerModal
        isVisible={pickerVisible}
        mode="date"
        date={isoToDate(date)}
        onConfirm={(picked) => {
          setPickerVisible(false);
          setDate(toIsoDate(picked));
        }}
        onCancel={() => setPickerVisible(false)}
      />
    </View>
  );
}

type PaymentsBlockProps = {
  card: DebtCard;
  period: ReturnType<typeof calcCardPeriod>;
  monthIndex: number;
  currentIndex: number;
  minimumLeft: number;
  today: string;
  editing: DebtPayment | null;
  onEdit: (payment: DebtPayment) => void;
  onCancelEdit: () => void;
  onSave: (payment: DebtPayment) => void;
  onDelete: (payment: DebtPayment) => void;
};

// Same content as the web app's PaymentsBlock (DebtPlannerPage.tsx).
function PaymentsBlock({ card, period, monthIndex, currentIndex, minimumLeft, today, editing, onEdit, onCancelEdit, onSave, onDelete }: PaymentsBlockProps) {
  const { tx } = useLanguage();
  const [formOpen, setFormOpen] = useState(false);
  const carry = period.carryOut;
  const due = period.dueDate ? formatIsoDateTr(period.dueDate) : '';
  const nextMonth = formatMonthIndexTr(monthIndex + 1);
  const showForm = formOpen || editing !== null;

  return (
    <View style={localStyles.payments}>
      <FText style={fStyles.subtitle}>{tx('Ödemeler', 'Payments')}</FText>
      {monthIndex > currentIndex ? (
        <FText style={fStyles.mutedText}>{tx('Bu ekstre henüz kesilmedi; ödemesini ekstre kesildikten sonra gir.', 'This statement is not cut yet; enter its payment afterwards.')}</FText>
      ) : (
        <>
          {period.payments.length === 0 ? <FText style={fStyles.emptyText}>{tx('Bu ekstreye henüz ödeme girilmedi.', 'No payments on this statement yet.')}</FText> : null}
          {[...period.payments].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((payment) => (
            <View key={payment.id} style={localStyles.lineRow}>
              <View style={localStyles.lineMain}>
                <FText style={localStyles.lineTitle} numberOfLines={2}>{payment.note || tx('Ödeme', 'Payment')}</FText>
                <FText style={fStyles.mutedText}>{formatIsoDateTr(payment.date)}</FText>
              </View>
              <FText style={localStyles.lineAmount}>{formatTry(payment.amount)}</FText>
              <SmallButton icon="create-outline" onPress={() => onEdit(payment)} accessibilityLabel={tx('Ödemeyi düzenle', 'Edit payment')} />
              <SmallButton icon="trash-outline" danger onPress={() => onDelete(payment)} accessibilityLabel={tx('Ödemeyi sil', 'Delete payment')} />
            </View>
          ))}
          {period.statementDebt > 0 || period.paidTotal > 0 ? (
            <View>
              <ResultRow label={tx('Ödenen', 'Paid')} value={formatTry(period.paidTotal)} />
              <ResultRow label={tx('Kalan', 'Remaining')} value={formatTry(period.remaining)} total tone={period.remaining > 0 ? 'bad' : undefined} />
            </View>
          ) : null}
          {period.remaining === 0 && period.overpaid > 0 ? (
            <Note tone="info">{tx(`${formatTry(period.overpaid)} fazla ödendi; bir sonraki ekstreden düşülür.`, `${formatTry(period.overpaid)} overpaid; deducted from the next statement.`)}</Note>
          ) : period.remaining === 0 && period.paidTotal > 0 ? (
            <View style={[fStyles.verdict, fStyles.verdictGood]}>
              <FText style={[fStyles.verdictTitle, { color: homeColors.success }]}>{tx('Bu ekstre tamamen ödendi.', 'This statement is fully paid.')}</FText>
            </View>
          ) : carry && period.remaining > 0 ? (
            <View>
              <ResultRow label={carry.unpaidMinimum > 0 ? tx('Faiz (gecikme + akdi)', 'Interest (late + contract)') : tx('Faiz (akdi)', 'Interest (contract)')} value={formatTry(carry.interest)} />
              <ResultRow label="KKDF + BSMV" value={formatTry(carry.kkdf + carry.bsmv)} />
              <ResultRow
                label={period.duePassed ? tx(`${nextMonth} ekstresine devreden`, `Carried to ${nextMonth}`) : tx(`Ödenmezse ${nextMonth} ekstresine devredecek`, `Carries to ${nextMonth} if unpaid`)}
                value={formatTry(carry.nextBalance)}
                total
                tone="bad"
              />
              <FText style={fStyles.mutedText}>
                {period.duePassed
                  ? tx(`Son ödeme tarihi${due ? ` (${due})` : ''} geçti; bu tutar bir sonraki ekstreye eklendi.`, `The due date${due ? ` (${due})` : ''} passed; this was added to the next statement.`)
                  : tx(`${due ? `Son ödeme ${due}` : 'Son ödeme tarihi'}: kalanı o güne kadar ödersen hiçbir şey devretmez.`, `${due ? `Due ${due}` : 'Due date'}: pay the rest by then and nothing carries over.`)}
              </FText>
              {carry.unpaidMinimum > 0 ? (
                <Note tone={period.duePassed ? 'bad' : 'warn'}>
                  {period.duePassed
                    ? tx(`Asgari ödemenin ${formatTry(carry.unpaidMinimum)} kadarı ödenmedi; bu kısma gecikme faizi işledi.`, `${formatTry(carry.unpaidMinimum)} of the minimum was not paid; late interest applied.`)
                    : tx(`Asgari ödemeye ${formatTry(carry.unpaidMinimum)} daha gerekiyor; son ödeme tarihine kadar ödenmezse bu kısma gecikme faizi işler.`, `${formatTry(carry.unpaidMinimum)} more is needed for the minimum; otherwise late interest applies.`)}
                </Note>
              ) : null}
            </View>
          ) : null}
          {showForm ? (
            <PaymentForm
              key={editing ? editing.id : `new-${monthIndex}`}
              card={card}
              initial={editing}
              monthIndex={monthIndex}
              today={today}
              minimumLeft={minimumLeft}
              remaining={period.remaining}
              onSave={(saved) => {
                onSave(saved);
                if (!editing) setFormOpen(false);
              }}
              onCancel={() => {
                onCancelEdit();
                setFormOpen(false);
              }}
            />
          ) : (
            <SmallButton icon="add" label={tx('Ödeme ekle', 'Add payment')} onPress={() => setFormOpen(true)} />
          )}
        </>
      )}
    </View>
  );
}

function PaymentForm({ card, initial, monthIndex, today, minimumLeft, remaining, onSave, onCancel }: {
  card: DebtCard;
  initial: DebtPayment | null;
  monthIndex: number;
  today: string;
  minimumLeft: number;
  remaining: number;
  onSave: (payment: DebtPayment) => void;
  onCancel: () => void;
}) {
  const { tx } = useLanguage();
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [date, setDate] = useState(initial?.date || today);
  const [note, setNote] = useState(initial?.note || '');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const amountValue = readAmount(amount, tx);
  const amountError = !amount.trim() ? tx('Bu alan gerekli.', 'Required.') : amountValue.error;
  const forMonth = initial?.forMonth ?? monthIndex;

  const submit = () => {
    setSubmitted(true);
    if (amountValue.value === null || !(amountValue.value > 0) || !parseIsoDate(date)) return;
    const saved: DebtPayment = { ...(initial || {}), id: initial?.id || createId('pay'), amount: amountValue.value, date, forMonth };
    const trimmed = note.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (trimmed) saved.note = trimmed;
    else delete saved.note;
    onSave(saved);
  };

  return (
    <View style={fStyles.panel}>
      <FText style={fStyles.subtitle}>{initial ? tx('Ödemeyi düzenle', 'Edit payment') : tx('Ödeme ekle', 'Add payment')}</FText>
      <ChipRow>
        <Chip label={tx('Kalan asgari', 'Minimum left')} onPress={() => setAmount(amountText(minimumLeft))} disabled={minimumLeft <= 0} />
        <Chip label={tx('Kalanın tamamı', 'All remaining')} onPress={() => setAmount(amountText(remaining))} disabled={remaining <= 0} />
      </ChipRow>
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={tx('Ödenen tutar (TL)', 'Amount paid (TL)')} error={submitted || amount ? amountError : undefined} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder={tx('Örn: 5.000', 'Ex: 5000')} />
        </View>
        <View style={[fStyles.colFlex, fStyles.field]}>
          <FText style={fStyles.fieldLabel}>{tx('Ödeme tarihi', 'Payment date')}</FText>
          <Pressable
            style={({ pressed }) => [localStyles.dateButton, pressed ? fStyles.pressed : null]}
            onPress={() => setPickerVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={tx(`Ödeme tarihi: ${formatIsoDateTr(date)}`, `Payment date: ${formatIsoDateTr(date)}`)}
          >
            <Ionicons name="calendar-outline" size={18} color={homeColors.accent} />
            <FText style={localStyles.dateText}>{formatIsoDateTr(date)}</FText>
          </Pressable>
        </View>
      </View>
      <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} maxLength={80} onChangeText={setNote} placeholder={tx('Örn: Maaştan', 'Ex: From salary')} />
      <FText style={fStyles.mutedText}>{tx(`Bu ödeme ${card.name} kartının ${formatMonthIndexTr(forMonth)} ekstresine yazılır.`, `Recorded on the ${formatMonthIndexTr(forMonth)} statement of ${card.name}.`)}</FText>
      <View style={fStyles.buttonRow}>
        <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ödemeyi ekle', 'Add payment')} onPress={submit} style={fStyles.buttonFlex} />
        <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onCancel} style={fStyles.buttonFlex} />
      </View>
      <DateTimePickerModal
        isVisible={pickerVisible}
        mode="date"
        date={isoToDate(date)}
        maximumDate={isoToDate(today)}
        onConfirm={(picked) => {
          setPickerVisible(false);
          setDate(toIsoDate(picked));
        }}
        onCancel={() => setPickerVisible(false)}
      />
    </View>
  );
}

function PayoffBlock({ payoff, startMonthIndex }: { payoff: PayoffResult; startMonthIndex: number }) {
  const { tx } = useLanguage();
  const headline =
    payoff.status === 'paid'
      ? tx(`${payoff.months} ayda kapanır`, `Paid off in ${payoff.months} months`)
      : payoff.status === 'never'
        ? tx('Bu ödemeyle hiç kapanmaz', 'Never paid off at this amount')
        : payoff.status === 'capped'
          ? tx('120 ayda kapanmıyor', 'Not paid off in 120 months')
          : tx('Borç yok', 'No debt');
  return (
    <Disclosure title={tx('Kapanma projeksiyonu', 'Payoff projection')} defaultOpen>
      <KpiRow>
        <Kpi
          label={tx('Sonuç', 'Result')}
          value={headline}
          tone={payoff.status === 'paid' ? 'good' : payoff.status === 'empty' ? undefined : 'bad'}
          sub={payoff.status === 'paid' ? tx(`Son ödeme: ${formatMonthIndexTr(startMonthIndex + payoff.lastPaymentMonth - 1)}`, `Last payment: ${formatMonthIndexTr(startMonthIndex + payoff.lastPaymentMonth - 1)}`) : tx('Faiz ödemeden hızlı büyüyor ya da 10 yılı aşıyor', 'Interest outgrows the payment or it takes over 10 years')}
        />
        <Kpi label={tx('Toplam faiz + vergi', 'Total interest + tax')} value={formatTry(payoff.totalInterest + payoff.totalTaxes)} sub={tx(`Faiz ${formatTry(payoff.totalInterest)} · vergi ${formatTry(payoff.totalTaxes)}`, `Interest ${formatTry(payoff.totalInterest)} · tax ${formatTry(payoff.totalTaxes)}`)} />
      </KpiRow>
      {payoff.belowMinimumMonths > 0 ? (
        <Note tone="bad">{tx(`${payoff.belowMinimumMonths} ayda ödeme asgarinin altında; eksik kısma gecikme faizi uygulandı.`, `In ${payoff.belowMinimumMonths} month(s) the payment is below the minimum; late interest was applied.`)}</Note>
      ) : null}
      <DataTable
        caption={tx(`Aylık tablo (${payoff.rows.length} ay)`, `Monthly table (${payoff.rows.length} months)`)}
        columns={[
          { title: tx('Ay', 'Month'), width: 104, align: 'left' },
          { title: tx('Borç', 'Balance'), width: 104 },
          { title: tx('Asgari', 'Min.'), width: 96 },
          { title: tx('Ödeme', 'Paid'), width: 96 },
          { title: tx('Faiz', 'Int.'), width: 88 },
          { title: tx('Vergi', 'Tax'), width: 80 },
          { title: tx('Yeni taksit', 'New inst.'), width: 92 },
          { title: tx('Devreden', 'Carried'), width: 104 },
        ]}
        rows={payoff.rows.map((row) => [
          formatMonthIndexTr(startMonthIndex + row.month - 1),
          formatTry(row.startBalance),
          formatTry(row.minimumPayment),
          formatTry(row.payment),
          formatTry(row.interest),
          formatTry(row.taxes),
          row.newCharges > 0 ? formatTry(row.newCharges) : '—',
          formatTry(row.endBalance),
        ])}
        warn={payoff.rows.map((row, index) => (row.belowMinimum ? index : -1)).filter((index) => index >= 0)}
      />
      <FText style={fStyles.mutedText}>
        {tx('Varsayımlar: her ay aynı tutar ödenir, yeni harcama yapılmaz, bilinen taksitler ilgili aya eklenir, faiz bir tam ay ve borç kademesine göre hesaplanır. En fazla 120 ay.', 'Assumptions: same payment every month, no new spending, known installments are added, one full month of interest at the balance tier. Up to 120 months.')}
      </FText>
    </Disclosure>
  );
}

const localStyles = StyleSheet.create({
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontWeight: '700', textAlign: 'center' },
  payments: { gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: homeColors.border },
  usageBar: { height: 8, borderRadius: 999, backgroundColor: homeColors.surfaceSecondary, overflow: 'hidden' },
  usageFill: { height: '100%', borderRadius: 999, backgroundColor: homeColors.primary },
  usageHigh: { backgroundColor: homeColors.warning },
  usageOver: { backgroundColor: homeColors.danger },
  periodRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  periodText: { flex: 1, textAlign: 'center', color: homeColors.textPrimary, fontSize: 15, fontWeight: '700' },
  list: { gap: 8 },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: uiRadius.lg,
    backgroundColor: homeColors.row,
    borderWidth: 1,
    borderColor: homeColors.rowBorder,
  },
  lineMain: { flex: 1, gap: 2 },
  lineTitle: { color: homeColors.textPrimary, fontSize: 14, fontWeight: '600' },
  lineAmount: { color: homeColors.textPrimary, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  formHead: { gap: 8 },
  dateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: uiRadius.md,
    backgroundColor: homeColors.surfaceSecondary,
  },
  dateText: { color: homeColors.textPrimary, fontSize: 16, fontWeight: '600' },
});
