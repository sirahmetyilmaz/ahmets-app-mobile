import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { readAmount } from '@/components/screens/finance/financeInput';
import {
  calcCardPeriod,
  calcMinimumPayment,
  calcNextMonth,
  createId,
  currentStatementMonthIndex,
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
  type CardRateInfo,
  type DebtCard,
  type DebtExpense,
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

export type CardFormValues = { name: string; limit: number; carriedBalance: number | null; statementDay: number | null; dueDay: number | null };

export function applyCardValues(card: DebtCard, values: CardFormValues): DebtCard {
  const next: DebtCard = { ...card, name: values.name, limit: values.limit };
  if (values.carriedBalance && values.carriedBalance > 0) next.carriedBalance = values.carriedBalance;
  else delete next.carriedBalance;
  if (values.statementDay) next.statementDay = values.statementDay;
  else delete next.statementDay;
  if (values.dueDay) next.dueDay = values.dueDay;
  else delete next.dueDay;
  return next;
}

export function CardFormModal({ visible, initial, onClose, onSave }: { visible: boolean; initial: DebtCard | null; onClose: () => void; onSave: (values: CardFormValues) => void }) {
  const { tx } = useLanguage();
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
    onSave({ name: name.trim().slice(0, 80), limit: limitValue.value, carriedBalance: carriedValue.value, statementDay: statementValue.value, dueDay: dueValue.value });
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
              label={tx('Devreden bakiye (opsiyonel, TL)', 'Carried balance (optional, TL)')}
              hint={tx('Önceki aydan kalan, açık ekstreye eklenecek borç.', 'Unpaid amount from last month, added to the open statement.')}
              error={carriedValue.error}
              value={carried}
              onChangeText={setCarried}
              keyboardType="decimal-pad"
              placeholder={tx('Örn: 2.500', 'Ex: 2500')}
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
};

export function DebtCardSection({ card, info, today, plannedPayment, isFirst, isLast, onMove, onEdit, onDelete, onChange, onPlannedPaymentChange, onDeletedExpense }: CardSectionProps) {
  const { tx } = useLanguage();
  const currentIndex = currentStatementMonthIndex(card, today);
  const [offset, setOffset] = useState(0);
  const monthIndex = currentIndex + offset;
  const period = calcCardPeriod(card, monthIndex, currentIndex);
  const minimum = calcMinimumPayment(period.statementDebt, card.limit, info.minPaymentRule);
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

  const planned = payment.value !== null && period.statementDebt > 0 ? calcNextMonth({ debt: period.statementDebt, payment: payment.value, minPayment: minimum.amount, tier: tier.tier }) : null;
  const unpaid = period.statementDebt > 0 ? calcNextMonth({ debt: period.statementDebt, payment: 0, minPayment: minimum.amount, tier: tier.tier }) : null;
  const payoff = payment.value !== null && payment.value > 0
    ? simulatePayoff({ startBalance: period.statementDebt, monthlyPayment: payment.value, limit: card.limit, rule: info.minPaymentRule, tiers: info.tiers, futureCharges: period.futureCharges })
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

      <FText style={fStyles.subtitle}>{tx('Bu ekstredeki kalemler', 'Items on this statement')}</FText>
      {period.lines.length === 0 && period.carried === 0 ? <FText style={fStyles.emptyText}>{tx('Bu döneme düşen harcama yok.', 'No items in this period.')}</FText> : null}
      <View style={localStyles.list}>
        {period.carried > 0 ? (
          <View style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle}>{tx('Devreden bakiye', 'Carried balance')}</FText>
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
        <Kpi label={tx('Asgari ödeme', 'Minimum')} value={formatTry(minimum.amount)} sub={`%${formatNumberTr(minimum.ratePercent)} · ${info.minPaymentRule.source}`} tone="accent" />
        <Kpi label={tx('Faiz kademesi', 'Rate tier')} value={formatRate(tier.tier.monthlyContractRate)} sub={tx(`${describeTierRange(info.tiers, tier.index, tx)} · gecikme ${formatRate(tier.tier.monthlyDelayRate)}`, `${describeTierRange(info.tiers, tier.index, tx)} · late ${formatRate(tier.tier.monthlyDelayRate)}`)} />
      </KpiRow>
      {minimum.overLimit > 0 ? <Note tone="warn">{tx(`Borç limiti ${formatTry(minimum.overLimit)} aşıyor; banka limit aşımını asgariye ekleyebilir.`, `Balance exceeds the limit by ${formatTry(minimum.overLimit)}; the bank may add it to the minimum.`)}</Note> : null}
      <Field
        label={tx('Planlanan aylık ödeme (TL)', 'Planned monthly payment (TL)')}
        hint={tx('Bu ay ve sonraki aylarda ödemeyi düşündüğün sabit tutar.', 'Fixed amount you plan to pay this and next months.')}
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
        <Chip label={tx('Asgari', 'Minimum')} onPress={() => changePayment(amountText(minimum.amount), true)} disabled={period.statementDebt <= 0} />
        <Chip label={tx('Tamamı', 'Full')} onPress={() => changePayment(amountText(period.statementDebt), true)} disabled={period.statementDebt <= 0} />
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
