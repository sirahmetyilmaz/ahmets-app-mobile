import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';

import { formatIsoDateTr, minPaymentTiers, type CardRateInfo, type MinPaymentRule, type RateTier } from '@/components/screens/finance/financeMath';
import { rateStatusText } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import { AppInput } from '@/components/ui/AppInput';
import { uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import { formatAmountInput, formatNumberTr, formatTry } from '@/utils/numberFormat';
import type { RateFetchStatus } from '@/utils/creditCardRates';

type Tone = 'good' | 'warn' | 'bad' | 'accent' | 'info';

export function FText(props: React.ComponentProps<typeof Text>) {
  return <Text maxFontSizeMultiplier={uiMaxFontSizeMultiplier} {...props} />;
}

/** Section card matching the Home screen cards (title row with icon + optional actions). */
export function FinanceSection({
  title,
  icon,
  actions,
  children,
  style,
}: {
  title: string;
  icon?: keyof typeof Ionicons.glyphMap;
  actions?: React.ReactNode;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[fStyles.card, style]}>
      <View style={fStyles.cardHeader}>
        <View style={fStyles.cardTitleRow}>
          {icon ? <Ionicons name={icon} size={20} color={homeColors.accent} /> : null}
          <FText style={fStyles.cardTitle} accessibilityRole="header" numberOfLines={2}>{title}</FText>
        </View>
        {actions ? <View style={fStyles.cardActions}>{actions}</View> : null}
      </View>
      {children}
    </View>
  );
}

/** `amountDecimals`: money / amount field — groups thousands with dots while typing ("1.250.000,50"). */
export function Field({ label, hint, error, amountDecimals, ...inputProps }: { label: string; hint?: string; error?: string; amountDecimals?: number } & TextInputProps) {
  const isAmount = amountDecimals !== undefined;
  const onChangeText = inputProps.onChangeText;
  const shownValue = isAmount && typeof inputProps.value === 'string' ? formatAmountInput(inputProps.value, amountDecimals) : inputProps.value;
  // Amount fields re-format while typing; keep the caret where the user is editing instead of the end.
  const selectionRef = useRef({ start: 0, end: 0 });
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | undefined>(undefined);
  const handleAmountChange = (text: string) => {
    if (!onChangeText) return;
    const previous = typeof shownValue === 'string' ? shownValue : '';
    const caretRaw = Math.max(0, Math.min(text.length, selectionRef.current.start + (text.length - previous.length)));
    let significant = text.slice(0, caretRaw).replace(/[^\d,]/g, '').length;
    if ((amountDecimals ?? 0) > 0 && text.endsWith('.') && caretRaw === text.length && !text.includes(',')) significant += 1;
    const next = formatAmountInput(text, amountDecimals);
    let position = 0;
    let seen = 0;
    while (position < next.length && seen < significant) {
      if (/[\d,]/.test(next[position])) seen += 1;
      position += 1;
    }
    onChangeText(next);
    if (position < next.length) {
      setForcedSelection({ start: position, end: position });
      setTimeout(() => setForcedSelection(undefined), 60);
    }
  };
  return (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <AppInput
        {...inputProps}
        value={shownValue}
        onChangeText={isAmount && onChangeText ? handleAmountChange : onChangeText}
        selection={isAmount ? forcedSelection : inputProps.selection}
        onSelectionChange={(event) => {
          selectionRef.current = event.nativeEvent.selection;
          inputProps.onSelectionChange?.(event);
        }}
        accessibilityLabel={inputProps.accessibilityLabel ?? label}
        style={[fStyles.input, error ? fStyles.inputError : null, inputProps.style]}
      />
      {error ? <FText style={fStyles.fieldError} accessibilityLiveRegion="polite">{error}</FText> : hint ? <FText style={fStyles.fieldHint}>{hint}</FText> : null}
    </View>
  );
}

export function ResultRow({ label, value, hint, total, tone }: { label: string; value: string; hint?: string; total?: boolean; tone?: 'good' | 'bad' | 'warn' }) {
  const valueColor = tone === 'bad' ? homeColors.danger : tone === 'warn' ? homeColors.warning : total ? homeColors.success : homeColors.textPrimary;
  return (
    <View style={[fStyles.row, total ? fStyles.rowTotal : null]}>
      <View style={fStyles.rowLabelBox}>
        <FText style={[fStyles.rowLabel, total ? { color: valueColor, fontFamily: uiFonts.extrabold } : null]}>{label}</FText>
        {hint ? <FText style={fStyles.rowHint}>{hint}</FText> : null}
      </View>
      <FText style={[fStyles.rowValue, { color: valueColor }, total ? fStyles.rowValueTotal : null]} selectable>{value}</FText>
    </View>
  );
}

export function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: Tone }) {
  const color = tone === 'good' ? homeColors.success : tone === 'bad' ? homeColors.danger : tone === 'warn' ? homeColors.warning : homeColors.textPrimary;
  return (
    <View style={[fStyles.kpi, tone === 'accent' ? fStyles.kpiAccent : null, tone === 'good' ? fStyles.kpiGood : null, tone === 'bad' ? fStyles.kpiBad : null, tone === 'warn' ? fStyles.kpiWarn : null]}>
      <FText style={fStyles.kpiLabel}>{label}</FText>
      <FText style={[fStyles.kpiValue, { color }]} selectable>{value}</FText>
      {sub ? <FText style={fStyles.kpiSub}>{sub}</FText> : null}
    </View>
  );
}

export function KpiRow({ children }: { children: React.ReactNode }) {
  return <View style={fStyles.kpiRow}>{children}</View>;
}

export function Hero({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={fStyles.hero}>
      <FText style={fStyles.heroLabel}>{label}</FText>
      <FText style={fStyles.heroValue} selectable>{value}</FText>
      {sub ? <FText style={fStyles.heroSub}>{sub}</FText> : null}
    </View>
  );
}

export function Note({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad'; children: React.ReactNode }) {
  return (
    <View style={[fStyles.note, tone === 'warn' ? fStyles.noteWarn : tone === 'bad' ? fStyles.noteBad : fStyles.noteInfo]}>
      <FText style={[fStyles.noteText, tone === 'warn' ? { color: homeColors.warningText } : tone === 'bad' ? { color: homeColors.dangerText } : null]}>{children}</FText>
    </View>
  );
}

/** Collapsible explanation, like the Home disclosure rows. */
export function Disclosure({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={fStyles.disclosure}>
      <Pressable
        style={({ pressed }) => [fStyles.disclosureRow, pressed ? fStyles.pressed : null]}
        onPress={() => {
          haptic('selection');
          setOpen((value) => !value);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        hitSlop={6}
      >
        <FText style={fStyles.disclosureText}>{title}</FText>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={homeColors.textSecondary} />
      </Pressable>
      {open ? <View style={fStyles.disclosureBody}>{children}</View> : null}
    </View>
  );
}

export function Bullet({ children }: { children: React.ReactNode }) {
  return (
    <View style={fStyles.bulletRow}>
      <FText style={fStyles.bulletDot}>•</FText>
      <FText style={fStyles.bulletText}>{children}</FText>
    </View>
  );
}

export function Chip({ label, active, onPress, tone, disabled }: { label: string; active?: boolean; onPress?: () => void; tone?: 'ok' | 'warn' | 'info'; disabled?: boolean }) {
  const toneStyle = tone === 'ok' ? fStyles.chipOk : tone === 'warn' ? fStyles.chipWarn : tone === 'info' ? fStyles.chipInfo : null;
  const textTone = tone === 'ok' ? { color: homeColors.successText } : tone === 'warn' ? { color: homeColors.warningText } : null;
  const content = <FText style={[fStyles.chipText, active ? fStyles.chipTextActive : null, textTone]}>{label}</FText>;
  if (!onPress) return <View style={[fStyles.chip, toneStyle]}>{content}</View>;
  return (
    <Pressable
      style={({ pressed }) => [fStyles.chip, active ? fStyles.chipActive : null, toneStyle, pressed ? fStyles.pressed : null, disabled ? fStyles.disabled : null]}
      onPress={() => {
        haptic('selection');
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active), disabled: Boolean(disabled) }}
      hitSlop={4}
    >
      {content}
    </Pressable>
  );
}

export function ChipRow({ children }: { children: React.ReactNode }) {
  return <View style={fStyles.chipRow}>{children}</View>;
}

export function SmallButton({ label, icon, onPress, danger, disabled, accessibilityLabel }: { label?: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void; danger?: boolean; disabled?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      style={({ pressed }) => [fStyles.smallButton, pressed ? fStyles.pressed : null, disabled ? fStyles.disabled : null]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={6}
    >
      {icon ? <Ionicons name={icon} size={16} color={danger ? homeColors.danger : homeColors.accent} /> : null}
      {label ? <FText style={[fStyles.smallButtonText, danger ? { color: homeColors.danger } : null]}>{label}</FText> : null}
    </Pressable>
  );
}

export type TableColumn = { title: string; width: number; align?: 'left' | 'right' };

/** Horizontally scrollable table with fixed column widths (readable on phones). */
export function DataTable({ columns, rows, caption, highlight, warn, footer }: { columns: TableColumn[]; rows: string[][]; caption?: string; highlight?: number[]; warn?: number[]; footer?: string[] }) {
  const cell = (text: string, column: TableColumn, key: string, bold?: boolean, header?: boolean) => (
    <FText key={key} style={[fStyles.cell, { width: column.width, textAlign: column.align ?? 'right' }, header ? fStyles.headerCell : null, bold ? fStyles.boldCell : null]}>
      {text}
    </FText>
  );
  return (
    <View style={fStyles.tableWrap}>
      {caption ? <FText style={fStyles.tableCaption}>{caption}</FText> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
        <View>
          <View style={[fStyles.tableRow, fStyles.tableHeaderRow]}>{columns.map((column, index) => cell(column.title, column, `h${index}`, false, true))}</View>
          {rows.map((row, rowIndex) => (
            <View key={rowIndex} style={[fStyles.tableRow, highlight?.includes(rowIndex) ? fStyles.tableRowActive : null, warn?.includes(rowIndex) ? fStyles.tableRowWarn : null]}>
              {row.map((text, index) => cell(text, columns[index], `c${index}`, index === 0))}
            </View>
          ))}
          {footer ? <View style={[fStyles.tableRow, fStyles.tableFooterRow]}>{footer.map((text, index) => cell(text, columns[index], `f${index}`, true))}</View> : null}
        </View>
      </ScrollView>
    </View>
  );
}

export const formatRate = (value: number) => `%${formatNumberTr(value, 2)}`;

export function describeTierRange(tiers: RateTier[], index: number, tx: (tr: string, en: string) => string): string {
  const tier = tiers[index];
  if (!tier) return '';
  const from = index > 0 ? tiers[index - 1].maxDebt : null;
  if (from === null && tier.maxDebt === null) return tx('Tüm borç tutarları', 'All balances');
  if (from === null) return tx(`${formatTry(tier.maxDebt as number)} ve altı`, `Up to ${formatTry(tier.maxDebt as number)}`);
  if (tier.maxDebt === null) return tx(`${formatTry(from)} üzeri`, `Above ${formatTry(from)}`);
  return `${formatTry(from)} – ${formatTry(tier.maxDebt)}`;
}

/** Card-limit bracket as text: "100.000 TL ve altı", "100.000 TL – 200.000 TL", "200.000 TL üzeri". */
export function describeLimitBand(from: number | null, to: number | null, tx: (tr: string, en: string) => string): string {
  if (from === null && to === null) return tx('tüm limitler', 'any limit');
  if (from === null) return tx(`${formatTry(to as number)} ve altı`, `up to ${formatTry(to as number)}`);
  if (to === null) return tx(`${formatTry(from)} üzeri`, `above ${formatTry(from)}`);
  return `${formatTry(from)} – ${formatTry(to)}`;
}

/** "limit 100.000 TL ve altı %20, 100.000 TL – 200.000 TL %30, 200.000 TL üzeri %40" */
export function describeMinPaymentTiers(rule: MinPaymentRule, tx: (tr: string, en: string) => string): string {
  let previous: number | null = null;
  return `limit ${minPaymentTiers(rule).map((tier) => {
    const band = describeLimitBand(previous, tier.maxLimit, tx);
    previous = tier.maxLimit;
    return tx(`${band} %${formatNumberTr(tier.ratePercent)}`, `${band} ${formatNumberTr(tier.ratePercent)}%`);
  }).join(', ')}`;
}

export function describeRule(info: CardRateInfo, tx: (tr: string, en: string) => string): string {
  const rule = info.minPaymentRule;
  return `${rule.source} · ${formatIsoDateTr(rule.effectiveDate)} · ${describeMinPaymentTiers(rule, tx)}`;
}

const formatFetchedAt = (value: string | null, language: string) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return date.toLocaleString(language === 'en' ? 'en-US' : 'tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
};

/** Source/date of rates and rule + "Güncel kuralları/oranları çek" button + tier table. */
export function RateInfoPanel({
  info,
  status,
  loading,
  onRefresh,
  showRule = true,
  activeTierIndex,
}: {
  info: CardRateInfo;
  status: RateFetchStatus | 'loading' | null;
  loading: boolean;
  onRefresh: () => void;
  showRule?: boolean;
  activeTierIndex?: number;
}) {
  const { tx, language } = useLanguage();
  const fetched = formatFetchedAt(info.fetchedAt, language);
  const statusText = rateStatusText(status, tx) || (fetched ? tx(`Son güncelleme: ${fetched}`, `Last update: ${fetched}`) : tx('Henüz güncellenmedi.', 'Not updated yet.'));
  return (
    <View style={fStyles.panel}>
      <ChipRow>
        <Chip
          tone={info.rateSource === 'tcmb' ? 'ok' : 'warn'}
          label={info.rateSource === 'tcmb'
            ? tx(`TCMB azami oranları${info.effectiveDate ? ` · ${formatIsoDateTr(info.effectiveDate)}` : ''}`, `TCMB max rates${info.effectiveDate ? ` · ${formatIsoDateTr(info.effectiveDate)}` : ''}`)
            : tx('Varsayılan oranlar (TCMB verisi alınamadı)', 'Default rates (TCMB data unavailable)')}
        />
        {showRule ? (
          <Chip
            tone={info.ruleSource === 'worker' ? 'ok' : 'info'}
            label={`${tx('Asgari ödeme kuralı', 'Minimum payment rule')}: ${describeRule(info, tx)}${info.ruleSource === 'worker' ? '' : tx(' (uygulama varsayılanı)', ' (app default)')}`}
          />
        ) : null}
      </ChipRow>
      <View style={fStyles.panelActions}>
        <SmallButton icon="refresh" label={loading ? tx('Alınıyor...', 'Fetching...') : tx('Güncel kuralları/oranları çek', 'Fetch current rules/rates')} onPress={onRefresh} disabled={loading} />
      </View>
      <FText style={fStyles.mutedText} accessibilityLiveRegion="polite">{statusText}</FText>
      <Disclosure title={tx('Faiz kademeleri (ekstre borcuna göre)', 'Rate tiers (by statement balance)')}>
        <DataTable
          columns={[
            { title: tx('Dönem borcu', 'Balance'), width: 170, align: 'left' },
            { title: tx('Akdi', 'Contract'), width: 76 },
            { title: tx('Gecikme', 'Late'), width: 76 },
          ]}
          rows={[
            ...info.tiers.map((tier, index) => [
              `${describeTierRange(info.tiers, index, tx)}${index === activeTierIndex ? tx(' ←', ' ←') : ''}`,
              formatRate(tier.monthlyContractRate),
              formatRate(tier.monthlyDelayRate),
            ]),
            [tx('Nakit avans', 'Cash advance'), formatRate(info.monthlyCashAdvanceRate), info.monthlyCashAdvanceDelayRate ? formatRate(info.monthlyCashAdvanceDelayRate) : '—'],
          ]}
          highlight={activeTierIndex !== undefined ? [activeTierIndex] : undefined}
        />
        <FText style={fStyles.mutedText}>
          {tx('Bankalar bu azami oranların altında faiz uygulayabilir. Vergiler: KKDF %15 + BSMV %15 (faizin %30’u).', 'Banks may charge less than these maximum rates. Taxes: KKDF 15% + BSMV 15% (30% of interest).')}
        </FText>
      </Disclosure>
    </View>
  );
}

export function Disclaimer() {
  const { tx } = useLanguage();
  return (
    <FText style={fStyles.disclaimer}>
      {tx('Tahmini hesaplamadır, bankanızın ekstresi esastır. Faiz oranları ve vergiler mevzuata göre değişebilir.', 'This is an estimate; your bank statement is authoritative. Rates and taxes may change with regulations.')}
    </FText>
  );
}

export const fStyles = StyleSheet.create({
  scrollContent: { flexGrow: 1, paddingBottom: 96, gap: 14 },
  card: {
    width: '100%',
    gap: 12,
    padding: 16,
    borderRadius: uiRadius.lg,
    backgroundColor: homeColors.surface,
    borderWidth: 1,
    borderColor: homeColors.border,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, minHeight: 36 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  cardTitle: { flexShrink: 1, color: homeColors.primary, fontSize: 18, fontFamily: uiFonts.bold },
  cardActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  field: { gap: 6 },
  fieldLabel: { color: homeColors.textSecondary, fontSize: 13, fontFamily: uiFonts.bold },
  fieldHint: { color: homeColors.textMuted, fontSize: 12, lineHeight: 17 },
  fieldError: { color: homeColors.danger, fontSize: 12, fontFamily: uiFonts.bold, lineHeight: 17 },
  input: { fontSize: 16 },
  inputError: { borderWidth: 1, borderColor: homeColors.danger },
  twoCol: { flexDirection: 'row', gap: 10 },
  colFlex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  rowTotal: { borderBottomWidth: 0, borderTopWidth: 2, borderTopColor: homeColors.chipActiveBorder, marginTop: 4, paddingTop: 12 },
  rowLabelBox: { flexShrink: 1, gap: 2 },
  rowLabel: { color: homeColors.textSecondary, fontSize: 14 },
  rowHint: { color: homeColors.textMuted, fontSize: 12, lineHeight: 16 },
  rowValue: { fontSize: 15, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  rowValueTotal: { fontSize: 17, fontFamily: uiFonts.extrabold },
  kpiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: {
    flexGrow: 1,
    flexBasis: 140,
    gap: 4,
    padding: 12,
    borderRadius: uiRadius.lg,
    backgroundColor: homeColors.row,
    borderWidth: 1,
    borderColor: homeColors.rowBorder,
  },
  kpiAccent: { backgroundColor: homeColors.panel, borderColor: homeColors.panelBorder },
  kpiGood: { borderColor: '#1F7A3D' },
  kpiBad: { borderColor: homeColors.overdueBorder },
  kpiWarn: { borderColor: '#7A5A1A' },
  kpiLabel: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.6, textTransform: 'uppercase' },
  kpiValue: { fontSize: 20, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  kpiSub: { color: homeColors.textSecondary, fontSize: 12, lineHeight: 16 },
  hero: { gap: 4, padding: 14, borderRadius: uiRadius.lg, backgroundColor: homeColors.panel, borderWidth: 1, borderColor: homeColors.panelBorder, alignItems: 'flex-start' },
  heroLabel: { color: homeColors.accentMuted, fontSize: 12, fontFamily: uiFonts.extrabold, letterSpacing: 0.6, textTransform: 'uppercase' },
  heroValue: { color: homeColors.textPrimary, fontSize: 30, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  heroSub: { color: homeColors.textSecondary, fontSize: 12, lineHeight: 17 },
  note: { padding: 10, borderRadius: uiRadius.md, borderWidth: 1 },
  noteInfo: { backgroundColor: homeColors.chip, borderColor: homeColors.chipBorder },
  noteWarn: { backgroundColor: homeColors.warningSoft, borderColor: '#7A5A1A' },
  noteBad: { backgroundColor: homeColors.dangerSoft, borderColor: homeColors.overdueBorder },
  noteText: { color: homeColors.textPrimary, fontSize: 13, lineHeight: 19 },
  disclosure: { borderTopWidth: 1, borderTopColor: homeColors.border, paddingTop: 2 },
  disclosureRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 44 },
  disclosureText: { flexShrink: 1, color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  disclosureBody: { gap: 8, paddingBottom: 6 },
  bulletRow: { flexDirection: 'row', gap: 6 },
  bulletDot: { color: homeColors.textMuted, fontSize: 13, lineHeight: 19 },
  bulletText: { flex: 1, color: homeColors.textSecondary, fontSize: 13, lineHeight: 19 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 34,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
    backgroundColor: homeColors.chip,
  },
  chipActive: { backgroundColor: homeColors.chipActive, borderColor: homeColors.chipActiveBorder },
  chipOk: { backgroundColor: homeColors.successSoft, borderColor: '#1F7A3D' },
  chipWarn: { backgroundColor: homeColors.warningSoft, borderColor: '#7A5A1A' },
  chipInfo: { backgroundColor: homeColors.chip, borderColor: homeColors.chipBorder },
  chipText: { flexShrink: 1, color: homeColors.chipText, fontSize: 12, fontFamily: uiFonts.bold },
  chipTextActive: { color: homeColors.chipActiveText },
  smallButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: uiRadius.md,
    backgroundColor: homeColors.chip,
    alignSelf: 'flex-start',
  },
  smallButtonText: { color: homeColors.accent, fontSize: 13, fontFamily: uiFonts.bold },
  panel: { gap: 8, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.panel, borderWidth: 1, borderColor: homeColors.panelBorder },
  panelActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mutedText: { color: homeColors.textMuted, fontSize: 12, lineHeight: 17 },
  emptyText: { color: homeColors.textSecondary, fontSize: 14, lineHeight: 20 },
  subtitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.extrabold },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  buttonFlex: { flexGrow: 1, flexBasis: 120 },
  verdict: { gap: 4, padding: 12, borderRadius: uiRadius.lg, borderWidth: 1 },
  verdictGood: { backgroundColor: homeColors.successSoft, borderColor: '#1F7A3D' },
  verdictBad: { backgroundColor: homeColors.dangerSoft, borderColor: homeColors.overdueBorder },
  verdictTitle: { fontSize: 16, fontFamily: uiFonts.extrabold },
  verdictText: { color: homeColors.textPrimary, fontSize: 13, lineHeight: 19 },
  tableWrap: { borderRadius: uiRadius.md, borderWidth: 1, borderColor: homeColors.border, overflow: 'hidden' },
  tableCaption: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.extrabold, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 4 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: homeColors.border },
  tableHeaderRow: { backgroundColor: homeColors.surfaceSecondary },
  tableRowActive: { backgroundColor: homeColors.chipActive },
  tableRowWarn: { backgroundColor: homeColors.warningSoft },
  tableFooterRow: { borderTopWidth: 2, borderTopColor: homeColors.chipActiveBorder, borderBottomWidth: 0 },
  cell: { paddingHorizontal: 8, paddingVertical: 8, color: homeColors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  headerCell: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, textTransform: 'uppercase' },
  boldCell: { color: homeColors.textPrimary, fontFamily: uiFonts.bold },
  disclaimer: { color: homeColors.textMuted, fontSize: 12, lineHeight: 17, textAlign: 'center', paddingHorizontal: 8 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});

export const toneText = (tone: 'good' | 'bad'): TextStyle => ({ color: tone === 'good' ? homeColors.success : homeColors.danger });
