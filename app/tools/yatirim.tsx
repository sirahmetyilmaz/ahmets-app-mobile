import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';

import { formatIsoDateTr, toIsoDate } from '@/components/screens/finance/financeMath';
import {
  Bullet,
  Chip,
  ChipRow,
  DataTable,
  Disclosure,
  Field,
  FinanceSection,
  FText,
  fStyles,
  Hero,
  Kpi,
  KpiRow,
  Note,
  ResultRow,
} from '@/components/screens/finance/FinanceUi';
import {
  addDaysIso,
  calcRequiredMonthly,
  calcSavingsPlan,
  calcTermDeposit,
  daysBetweenIso,
  DEFAULT_WITHHOLDING_PERCENT,
  MAX_ANNUAL_RATE,
  MAX_PERIODS,
  MAX_TERM_DAYS,
  MAX_YEARS,
  niceAxisMax,
  type SavingsYearRow,
} from '@/components/screens/finance/investCore';
import { homeColors } from '@/components/screens/home/homeTheme';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry, parseIntegerStrict, parseLocaleNumber } from '@/utils/numberFormat';

// Device-local draft only (not a sync key, never synced or backed up to the cloud).
const DRAFT_KEY = '@Finance:yatirimDraft';

type Tx = (tr: string, en: string) => string;
type Tab = 'mevduat' | 'birikim' | 'hedef';
type Draft = Record<string, string | boolean>;
type Update = (fields: Draft) => void;
type Parsed = { value: number | null; error?: string };

function useLocalDraft() {
  const [draft, setDraft] = useState<Draft>({});
  const [hydrated, setHydrated] = useState(false);
  const draftRef = useRef<Draft>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    AsyncStorage.setItem(DRAFT_KEY, JSON.stringify(draftRef.current)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(DRAFT_KEY)
      .then((raw) => {
        if (cancelled || !raw) return;
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        const next: Draft = {};
        Object.entries(parsed as Record<string, unknown>).forEach(([key, value]) => {
          if (typeof value === 'string' || typeof value === 'boolean') next[key] = value;
        });
        // Typing before the read finished wins over the stored draft.
        draftRef.current = { ...next, ...draftRef.current };
        setDraft(draftRef.current);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => flush(), [flush]);

  const update = useCallback(
    (fields: Draft) => {
      draftRef.current = { ...draftRef.current, ...fields };
      dirtyRef.current = true;
      setDraft(draftRef.current);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, 400);
    },
    [flush],
  );
  return { draft, hydrated, update };
}

const str = (draft: Draft, key: string, fallback = '') => (typeof draft[key] === 'string' ? (draft[key] as string) : fallback);
const flag = (draft: Draft, key: string) => draft[key] === true;
const pct = (value: number) => `%${formatNumberTr(value, 2)}`;

function readAmount(text: string, tx: Tx, allowZero = false): Parsed {
  if (!text.trim()) return { value: null };
  const value = parseLocaleNumber(text);
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) return { value: null, error: tx('Geçerli bir tutar girin (örn. 15.000,50).', 'Enter a valid amount (e.g. 15000.50).') };
  if (value > 1e10) return { value: null, error: tx('Tutar çok büyük.', 'Amount is too large.') };
  return { value };
}

function readPercent(text: string, tx: Tx, max: number): Parsed {
  if (!text.trim()) return { value: null };
  const value = parseLocaleNumber(text, { allowThousandsDots: false });
  if (!Number.isFinite(value) || value < 0 || value > max) return { value: null, error: tx(`0 ile ${formatNumberTr(max)} arasında olmalı (örn. 42,5).`, `Must be between 0 and ${max} (e.g. 42.5).`) };
  return { value };
}

function readCount(text: string, tx: Tx, min: number, max: number): Parsed {
  if (!text.trim()) return { value: null };
  const value = parseIntegerStrict(text);
  if (!Number.isFinite(value)) return { value: null, error: tx('Tam sayı girin (nokta/virgül olmadan).', 'Enter a whole number (no dots/commas).') };
  if (value < min || value > max) return { value: null, error: tx(`${min}–${max} arasında olmalı.`, `Must be between ${min} and ${max}.`) };
  return { value };
}

const compactTry = (value: number, tx: Tx) => {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${formatNumberTr(value / 1e9, 1)} ${tx('mr', 'bn')}`;
  if (abs >= 1e6) return `${formatNumberTr(value / 1e6, 1)} ${tx('mn', 'm')}`;
  if (abs >= 1e3) return `${formatNumberTr(value / 1e3, 0)} ${tx('bin', 'k')}`;
  return formatNumberTr(value, 0);
};

const isoToDate = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date();
};

function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Pressable style={styles.toggleRow} onPress={() => onChange(!value)} accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label}>
      <FText style={styles.toggleLabel}>{label}</FText>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: homeColors.chipActiveBorder, false: homeColors.border }} />
    </Pressable>
  );
}

function DateButton({ label, iso, onPress }: { label: string; iso: string; onPress: () => void }) {
  return (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <Pressable style={({ pressed }) => [styles.dateButton, pressed ? fStyles.pressed : null]} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${formatIsoDateTr(iso)}`}>
        <FText style={styles.dateText}>{formatIsoDateTr(iso)}</FText>
      </Pressable>
    </View>
  );
}

/** Stacked bars per year: money put in (bottom) + accumulated interest (top). Width follows the card. */
function GrowthChart({ rows, tx }: { rows: SavingsYearRow[]; tx: Tx }) {
  const [width, setWidth] = useState(0);
  if (!rows.length) return null;
  const height = 200;
  const pad = { top: 10, right: 4, bottom: 22, left: 50 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const max = niceAxisMax(Math.max(...rows.map((row) => row.balance)));
  const slot = rows.length ? plotW / rows.length : 0;
  const barW = Math.max(2, Math.min(28, slot * 0.7));
  const y = (value: number) => pad.top + plotH - (Math.max(0, value) / max) * plotH;
  const labelEvery = Math.max(1, Math.ceil(rows.length / 8));
  const ticks = [0, 0.5, 1].map((ratio) => ratio * max);
  const last = rows[rows.length - 1];
  return (
    <View
      onLayout={(event) => setWidth(Math.floor(event.nativeEvent.layout.width))}
      accessible
      accessibilityLabel={tx(
        `Birikim grafiği: ${last.year}. yıl sonunda ${formatTry(last.balance)}; ${formatTry(last.deposited)} yatırılan, ${formatTry(last.interest)} faiz.`,
        `Savings chart: ${formatTry(last.balance)} after year ${last.year}; ${formatTry(last.deposited)} deposited, ${formatTry(last.interest)} interest.`,
      )}
    >
      {width > 0 ? (
        <Svg width={width} height={height}>
          {ticks.map((tick) => (
            <React.Fragment key={tick}>
              <Line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke={homeColors.border} strokeWidth={1} />
              <SvgText x={pad.left - 6} y={y(tick) + 4} fontSize={10} fill={homeColors.textMuted} textAnchor="end">{compactTry(tick, tx)}</SvgText>
            </React.Fragment>
          ))}
          {rows.map((row, index) => {
            const x = pad.left + index * slot + (slot - barW) / 2;
            const depositTop = y(Math.min(row.deposited, row.balance));
            const interestTop = y(row.balance);
            return (
              <React.Fragment key={row.year}>
                <Rect x={x} y={depositTop} width={barW} height={Math.max(0, y(0) - depositTop)} fill={CHART_DEPOSIT} />
                {row.interest > 0 ? <Rect x={x} y={interestTop} width={barW} height={Math.max(0, depositTop - interestTop)} fill={CHART_INTEREST} /> : null}
                {(index + 1) % labelEvery === 0 || index === 0 ? (
                  <SvgText x={x + barW / 2} y={height - 6} fontSize={10} fill={homeColors.textMuted} textAnchor="middle">{String(row.year)}</SvgText>
                ) : null}
              </React.Fragment>
            );
          })}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
      <View style={styles.legend}>
        <View style={styles.legendItem}><View style={[styles.swatch, { backgroundColor: CHART_DEPOSIT }]} /><FText style={fStyles.mutedText}>{tx('Yatırılan', 'Deposited')}</FText></View>
        <View style={styles.legendItem}><View style={[styles.swatch, { backgroundColor: CHART_INTEREST }]} /><FText style={fStyles.mutedText}>{tx('Faiz getirisi', 'Interest')}</FText></View>
        <FText style={fStyles.mutedText}>{tx('Yatay eksen: yıl', 'X axis: year')}</FText>
      </View>
    </View>
  );
}

// Same series colours as the web chart: deposit = saffron accent, interest = success green.
const CHART_DEPOSIT = uiColors.primary;
const CHART_INTEREST = uiColors.success;

function InflationField({ draft, update, error, tx, editable }: { draft: Draft; update: Update; error?: string; tx: Tx; editable: boolean }) {
  return (
    <Field
      label={tx('Yıllık enflasyon beklentisi (%) — opsiyonel', 'Expected yearly inflation (%) — optional')}
      hint={tx('Girersen bugünkü parayla (reel) değer de gösterilir.', 'If set, the value in today’s money is shown too.')}
      error={error}
      placeholder={tx('Örn: 30', 'Ex: 30')}
      keyboardType="decimal-pad"
      value={str(draft, 'enflasyon')}
      onChangeText={(text) => update({ enflasyon: text })}
      editable={editable}
    />
  );
}

// ---------------------------------------------------------------------------------------------

function DepositTab({ draft, update, tx, editable }: { draft: Draft; update: Update; tx: Tx; editable: boolean }) {
  const today = toIsoDate(new Date());
  const [picker, setPicker] = useState<'start' | 'end' | null>(null);
  const anapara = str(draft, 'depAnapara');
  const oran = str(draft, 'depOran');
  const gun = str(draft, 'depGun', '32');
  const useEndDate = flag(draft, 'depUseEndDate');
  const startDate = str(draft, 'depBaslangic', today);
  const endDate = str(draft, 'depBitis', addDaysIso(today, 32));
  const stopaj = str(draft, 'depStopaj', formatNumberTr(DEFAULT_WITHHOLDING_PERCENT));
  const reinvest = flag(draft, 'depTekrar');
  const donem = str(draft, 'depDonem', '12');

  const principal = readAmount(anapara, tx);
  const rate = readPercent(oran, tx, MAX_ANNUAL_RATE);
  const tax = readPercent(stopaj, tx, 100);
  const inflation = readPercent(str(draft, 'enflasyon'), tx, MAX_ANNUAL_RATE);
  let days: Parsed;
  if (useEndDate) {
    const diff = daysBetweenIso(startDate, endDate);
    days = diff === null
      ? { value: null, error: tx('Geçerli tarihler seçin.', 'Pick valid dates.') }
      : diff < 1 || diff > MAX_TERM_DAYS
        ? { value: null, error: tx(`Vade tarihi başlangıçtan 1–${MAX_TERM_DAYS} gün sonra olmalı.`, `Maturity must be 1–${MAX_TERM_DAYS} days after the start.`) }
        : { value: diff };
  } else {
    days = readCount(gun, tx, 1, MAX_TERM_DAYS);
  }
  const periods = reinvest ? readCount(donem, tx, 1, MAX_PERIODS) : { value: 1 };
  const result = principal.value !== null && rate.value !== null && days.value !== null && tax.value !== null && periods.value !== null
    ? calcTermDeposit({ principal: principal.value, annualRatePercent: rate.value, days: days.value, withholdingPercent: tax.value, periods: periods.value, inflationPercent: inflation.value })
    : null;
  const multi = Boolean(result && result.periods > 1);

  return (
    <>
      <FinanceSection title={tx('Mevduat bilgileri', 'Deposit details')} icon="cash-outline">
        <Field label={tx('Anapara (TL)', 'Principal (TL)')} error={principal.error} placeholder={tx('Örn: 100.000', 'Ex: 100000')} amountDecimals={2} keyboardType="decimal-pad" value={anapara} onChangeText={(text) => update({ depAnapara: text })} editable={editable} />
        <Field label={tx('Yıllık brüt faiz oranı (%)', 'Annual gross rate (%)')} hint={tx('Bankanın ilan ettiği yıllık oran.', 'The annual rate quoted by the bank.')} error={rate.error} placeholder={tx('Örn: 42,5', 'Ex: 42.5')} keyboardType="decimal-pad" value={oran} onChangeText={(text) => update({ depOran: text })} editable={editable} />
        <ChipRow>
          <Chip label={tx('Gün sayısı', 'Days')} active={!useEndDate} onPress={() => update({ depUseEndDate: false })} />
          <Chip label={tx('Vade tarihi', 'Maturity date')} active={useEndDate} onPress={() => update({ depUseEndDate: true })} />
        </ChipRow>
        {useEndDate ? (
          <View style={fStyles.twoCol}>
            <View style={fStyles.colFlex}><DateButton label={tx('Başlangıç', 'Start')} iso={startDate} onPress={() => setPicker('start')} /></View>
            <View style={fStyles.colFlex}><DateButton label={tx('Vade tarihi', 'Maturity')} iso={endDate} onPress={() => setPicker('end')} /></View>
          </View>
        ) : (
          <Field label={tx('Vade (gün)', 'Term (days)')} hint={tx('Örn. 32 gün (aylık), 92 gün (3 ay).', 'E.g. 32 days (monthly), 92 days (3 months).')} error={days.error} placeholder="32" keyboardType="number-pad" value={gun} onChangeText={(text) => update({ depGun: text })} editable={editable} />
        )}
        {useEndDate ? <FText style={days.error ? styles.errorText : fStyles.mutedText}>{days.error || tx(`${days.value} gün`, `${days.value} days`)}</FText> : null}
        <Field
          label={tx('Stopaj (%)', 'Withholding tax (%)')}
          hint={tx('Oranlar vadeye göre değişir ve sık güncellenir; bankanın güncel oranını kontrol et.', 'Rates depend on the term and change often; check your bank’s current rate.')}
          error={tax.error}
          placeholder={formatNumberTr(DEFAULT_WITHHOLDING_PERCENT)}
          keyboardType="decimal-pad"
          value={stopaj}
          onChangeText={(text) => update({ depStopaj: text })}
          editable={editable}
        />
        <ToggleRow label={tx('Vade sonunda tekrar yatır', 'Roll over at maturity')} value={reinvest} onChange={(value) => update({ depTekrar: value })} />
        {reinvest ? (
          <Field label={tx('Kaç vade?', 'How many terms?')} hint={tx('Net getiri anaparaya eklenir; aynı oran ve gün varsayılır.', 'Net interest is added to the principal; same rate and term assumed.')} error={periods.error} placeholder="12" keyboardType="number-pad" value={donem} onChangeText={(text) => update({ depDonem: text })} editable={editable} />
        ) : null}
        <InflationField draft={draft} update={update} error={inflation.error} tx={tx} editable={editable} />
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Temizle', 'Clear')} variant="secondary" style={fStyles.buttonFlex} onPress={() => { Keyboard.dismiss(); update({ depAnapara: '', depOran: '' }); }} />
          <AppButton title={tx('Varsayılan stopaj', 'Default tax')} variant="secondary" style={fStyles.buttonFlex} onPress={() => update({ depStopaj: formatNumberTr(DEFAULT_WITHHOLDING_PERCENT) })} />
        </View>
      </FinanceSection>

      <FinanceSection title={tx('Sonuç', 'Result')} icon="calculator-outline">
        {!result ? (
          <FText style={fStyles.emptyText}>{tx('Anapara, oran ve vadeyi girince getiri burada görünür.', 'Enter principal, rate and term to see the return.')}</FText>
        ) : (
          <>
            <Hero
              label={multi ? tx(`${result.periods} vade sonunda toplam`, `Total after ${result.periods} terms`) : tx('Vade sonunda eline geçecek', 'Amount at maturity')}
              value={formatTry(multi ? result.finalAmount : result.maturityAmount)}
              sub={multi
                ? tx(`${result.periods} × ${result.days} gün · net getiri ${formatTry(result.totalNetInterest)}`, `${result.periods} × ${result.days} days · net return ${formatTry(result.totalNetInterest)}`)
                : tx(`${result.days} gün · net faiz ${formatTry(result.netInterest)}`, `${result.days} days · net interest ${formatTry(result.netInterest)}`)}
            />
            <View>
              <ResultRow label={multi ? tx('Brüt faiz (ilk vade)', 'Gross interest (1st term)') : tx('Brüt faiz', 'Gross interest')} value={formatTry(result.grossInterest)} />
              <ResultRow label={tx(`Stopaj (${pct(tax.value as number)})`, `Withholding (${pct(tax.value as number)})`)} value={`− ${formatTry(result.tax)}`} tone="bad" />
              <ResultRow label={multi ? tx('Net faiz (ilk vade)', 'Net interest (1st term)') : tx('Net faiz', 'Net interest')} value={formatTry(result.netInterest)} tone="good" total />
              <ResultRow label={tx('Net yıllık getiri (basit)', 'Net annual return (simple)')} value={pct(result.netAnnualSimplePercent)} hint={tx('Net faiz / anapara × 365 / gün', 'Net interest / principal × 365 / days')} />
              <ResultRow label={tx('Net yıllık getiri (bileşik)', 'Net annual return (compound)')} value={pct(result.netAnnualEffectivePercent)} hint={tx('Aynı vadeyle yıl boyu yenilenirse', 'If rolled over all year')} />
              {multi ? (
                <>
                  <ResultRow label={tx('Toplam brüt faiz', 'Total gross interest')} value={formatTry(result.totalGrossInterest)} />
                  <ResultRow label={tx('Toplam stopaj', 'Total withholding')} value={formatTry(result.totalTax)} />
                  <ResultRow label={tx('Toplam net getiri', 'Total net return')} value={formatTry(result.totalNetInterest)} total />
                </>
              ) : null}
              {result.realFinalAmount !== null ? (
                <ResultRow
                  label={tx('Bugünkü parayla (reel)', 'In today’s money (real)')}
                  value={formatTry(result.realFinalAmount)}
                  tone={(result.realReturnPercent as number) >= 0 ? 'good' : 'bad'}
                  hint={tx(`Reel getiri ${pct(result.realReturnPercent as number)}`, `Real return ${pct(result.realReturnPercent as number)}`)}
                />
              ) : null}
            </View>
            {multi ? (
              <DataTable
                caption={tx('Vade vade', 'Term by term')}
                columns={[
                  { title: tx('Vade', 'Term'), width: 48, align: 'left' },
                  { title: tx('Başlangıç', 'Start'), width: 112 },
                  { title: tx('Brüt faiz', 'Gross'), width: 100 },
                  { title: tx('Stopaj', 'Tax'), width: 90 },
                  { title: tx('Net faiz', 'Net'), width: 100 },
                  { title: tx('Vade sonu', 'End'), width: 112 },
                ]}
                rows={result.rows.map((row) => [String(row.period), formatTry(row.startBalance), formatTry(row.grossInterest), formatTry(row.tax), formatTry(row.netInterest), formatTry(row.endBalance)])}
              />
            ) : null}
          </>
        )}
        <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
          <Bullet>{tx('Brüt faiz = anapara × yıllık oran × gün / 365.', 'Gross interest = principal × annual rate × days / 365.')}</Bullet>
          <Bullet>{tx('Stopaj brüt faizden kesilir; net faiz = brüt faiz − stopaj.', 'Withholding is deducted from gross interest; net = gross − tax.')}</Bullet>
          <Bullet>{tx('“Tekrar yatır” seçiliyse her vadenin net faizi anaparaya eklenir (bileşik). Gerçekte oran yenilemede değişebilir.', 'With roll-over, each term’s net interest is added to the principal (compound). Real rates may change at renewal.')}</Bullet>
        </Disclosure>
        <Note tone="warn">{tx('Stopaj oranları vadeye göre farklıdır ve dönem dönem değişir; varsayılan değer yalnızca başlangıç içindir.', 'Withholding rates differ by term and change over time; the default is only a starting point.')}</Note>
        <FText style={fStyles.disclaimer}>{tx('Tahmini hesaplamadır, bankanızın hesaplaması esastır.', 'This is an estimate; your bank’s calculation is authoritative.')}</FText>
      </FinanceSection>

      <DateTimePickerModal
        isVisible={picker !== null}
        mode="date"
        date={isoToDate(picker === 'end' ? endDate : startDate)}
        onCancel={() => setPicker(null)}
        onConfirm={(date) => {
          const iso = toIsoDate(date);
          update(picker === 'end' ? { depBitis: iso } : { depBaslangic: iso });
          setPicker(null);
        }}
      />
    </>
  );
}

function SavingsTab({ draft, update, tx, editable }: { draft: Draft; update: Update; tx: Tx; editable: boolean }) {
  const aylik = str(draft, 'birAylik');
  const oran = str(draft, 'birOran');
  const yil = str(draft, 'birYil', '5');
  const baslangic = str(draft, 'birBaslangic');

  const monthly = readAmount(aylik, tx, true);
  const rate = readPercent(oran, tx, MAX_ANNUAL_RATE);
  const years = readCount(yil, tx, 1, MAX_YEARS);
  const initial = readAmount(baslangic, tx, true);
  const inflation = readPercent(str(draft, 'enflasyon'), tx, MAX_ANNUAL_RATE);
  const result = monthly.value !== null && rate.value !== null && years.value !== null && !initial.error
    ? calcSavingsPlan({ monthlyDeposit: monthly.value, annualRatePercent: rate.value, years: years.value, initialAmount: initial.value ?? 0, inflationPercent: inflation.value })
    : null;
  const nothingToSave = monthly.value === 0 && !(initial.value && initial.value > 0);
  const hasReal = Boolean(result && result.realFinalBalance !== null);

  return (
    <>
      <FinanceSection title={tx('Birikim planı', 'Savings plan')} icon="wallet-outline">
        <Field label={tx('Aylık yatırılacak tutar (TL)', 'Monthly deposit (TL)')} error={monthly.error || (nothingToSave ? tx('Aylık tutar ya da başlangıç tutarı girin.', 'Enter a monthly or an initial amount.') : undefined)} placeholder={tx('Örn: 5.000', 'Ex: 5000')} amountDecimals={2} keyboardType="decimal-pad" value={aylik} onChangeText={(text) => update({ birAylik: text })} editable={editable} />
        <Field label={tx('Yıllık getiri oranı (%)', 'Annual return (%)')} hint={tx('Vergi/stopaj sonrası net oranı girmen daha gerçekçi olur.', 'An after-tax net rate is more realistic.')} error={rate.error} placeholder={tx('Örn: 35', 'Ex: 35')} keyboardType="decimal-pad" value={oran} onChangeText={(text) => update({ birOran: text })} editable={editable} />
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Süre (yıl)', 'Years')} error={years.error} placeholder="5" keyboardType="number-pad" value={yil} onChangeText={(text) => update({ birYil: text })} editable={editable} />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Başlangıç (TL)', 'Initial (TL)')} hint={tx('Opsiyonel', 'Optional')} error={initial.error} placeholder="0" amountDecimals={2} keyboardType="decimal-pad" value={baslangic} onChangeText={(text) => update({ birBaslangic: text })} editable={editable} />
          </View>
        </View>
        <InflationField draft={draft} update={update} error={inflation.error} tx={tx} editable={editable} />
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Temizle', 'Clear')} variant="secondary" style={fStyles.buttonFlex} onPress={() => { Keyboard.dismiss(); update({ birAylik: '', birOran: '', birBaslangic: '' }); }} />
        </View>
      </FinanceSection>

      <FinanceSection title={tx('Sonuç', 'Result')} icon="trending-up-outline">
        {!result ? (
          <FText style={fStyles.emptyText}>{tx('Aylık tutar, oran ve süreyi girince birikimin burada görünür.', 'Enter the monthly amount, rate and years to see your savings.')}</FText>
        ) : (
          <>
            <Hero label={tx(`${years.value} yıl sonunda birikim`, `Savings after ${years.value} years`)} value={formatTry(result.finalBalance)} sub={tx(`${result.months} ay · aylık bileşik ${pct((rate.value as number) / 12)}`, `${result.months} months · monthly compounding ${pct((rate.value as number) / 12)}`)} />
            <KpiRow>
              <Kpi label={tx('Toplam yatırılan', 'Total deposited')} value={formatTry(result.totalDeposited)} />
              <Kpi label={tx('Faiz getirisi', 'Interest')} value={formatTry(result.totalInterest)} tone="good" />
              {result.realFinalBalance !== null ? <Kpi label={tx('Bugünkü parayla', 'Today’s money')} value={formatTry(result.realFinalBalance)} tone="warn" /> : null}
            </KpiRow>
            <GrowthChart rows={result.rows} tx={tx} />
            <DataTable
              caption={tx('Yıl yıl', 'Year by year')}
              columns={[
                { title: tx('Yıl', 'Year'), width: 44, align: 'left' },
                { title: tx('Yatırılan', 'Deposited'), width: 116 },
                { title: tx('Faiz', 'Interest'), width: 116 },
                { title: tx('Bakiye', 'Balance'), width: 124 },
                ...(hasReal ? [{ title: tx('Reel', 'Real'), width: 116 }] : []),
              ]}
              rows={result.rows.map((row) => [
                String(row.year),
                formatTry(row.deposited),
                formatTry(row.interest),
                formatTry(row.balance),
                ...(hasReal ? [formatTry(row.realBalance ?? 0)] : []),
              ])}
            />
          </>
        )}
        <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
          <Bullet>{tx('Aylık oran = yıllık oran / 12; faiz her ay bakiyeye eklenir (aylık bileşik).', 'Monthly rate = annual / 12, compounded monthly.')}</Bullet>
          <Bullet>{tx('Aylık tutar her ayın sonunda yatırılır; başlangıç tutarı ilk günden faiz kazanır.', 'Deposits are made at the end of each month; the initial amount earns from day one.')}</Bullet>
          <Bullet>{tx('Reel değer = bakiye / (1 + enflasyon)^yıl.', 'Real value = balance / (1 + inflation)^years.')}</Bullet>
        </Disclosure>
        <FText style={fStyles.disclaimer}>{tx('Tahmini hesaplamadır; gerçek getiri oranlara ve vergilere göre değişir.', 'This is an estimate; real returns depend on rates and taxes.')}</FText>
      </FinanceSection>
    </>
  );
}

function GoalTab({ draft, update, tx, editable }: { draft: Draft; update: Update; tx: Tx; editable: boolean }) {
  const hedef = str(draft, 'hedTutar');
  const yil = str(draft, 'hedYil', '5');
  const oran = str(draft, 'hedOran');
  const baslangic = str(draft, 'hedBaslangic');
  const bugunku = flag(draft, 'hedBugunku');

  const target = readAmount(hedef, tx);
  const years = readCount(yil, tx, 1, MAX_YEARS);
  const rate = readPercent(oran, tx, MAX_ANNUAL_RATE);
  const initial = readAmount(baslangic, tx, true);
  const inflation = readPercent(str(draft, 'enflasyon'), tx, MAX_ANNUAL_RATE);
  const result = target.value !== null && years.value !== null && rate.value !== null && !initial.error
    ? calcRequiredMonthly({ targetAmount: target.value, years: years.value, annualRatePercent: rate.value, initialAmount: initial.value ?? 0, inflationPercent: inflation.value, targetInTodayMoney: bugunku })
    : null;

  return (
    <>
      <FinanceSection title={tx('Hedefin', 'Your goal')} icon="flag-outline">
        <Field label={tx('Hedef tutar (TL)', 'Target amount (TL)')} error={target.error} placeholder={tx('Örn: 1.000.000', 'Ex: 1000000')} amountDecimals={2} keyboardType="decimal-pad" value={hedef} onChangeText={(text) => update({ hedTutar: text })} editable={editable} />
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Süre (yıl)', 'Years')} error={years.error} placeholder="5" keyboardType="number-pad" value={yil} onChangeText={(text) => update({ hedYil: text })} editable={editable} />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Yıllık oran (%)', 'Annual rate (%)')} error={rate.error} placeholder="35" keyboardType="decimal-pad" value={oran} onChangeText={(text) => update({ hedOran: text })} editable={editable} />
          </View>
        </View>
        <Field label={tx('Elindeki birikim (TL) — opsiyonel', 'Current savings (TL) — optional')} error={initial.error} placeholder="0" amountDecimals={2} keyboardType="decimal-pad" value={baslangic} onChangeText={(text) => update({ hedBaslangic: text })} editable={editable} />
        <InflationField draft={draft} update={update} error={inflation.error} tx={tx} editable={editable} />
        <ToggleRow label={tx('Hedef tutar bugünkü parayla', 'Target in today’s money')} value={bugunku} onChange={(value) => update({ hedBugunku: value })} />
        {bugunku && inflation.value === null ? <Note>{tx('Bu seçenek için enflasyon beklentisi gir.', 'Enter expected inflation for this option.')}</Note> : null}
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Temizle', 'Clear')} variant="secondary" style={fStyles.buttonFlex} onPress={() => { Keyboard.dismiss(); update({ hedTutar: '', hedOran: '', hedBaslangic: '' }); }} />
        </View>
      </FinanceSection>

      <FinanceSection title={tx('Sonuç', 'Result')} icon="calculator-outline">
        {!result ? (
          <FText style={fStyles.emptyText}>{tx('Hedef, süre ve oranı girince gereken aylık birikim burada görünür.', 'Enter the target, years and rate to see the monthly saving needed.')}</FText>
        ) : (
          <>
            <Hero label={tx('Her ay biriktirmen gereken', 'Monthly saving needed')} value={formatTry(result.monthlyDeposit)} sub={tx(`${result.months} ay boyunca, ay sonlarında · hedef ${formatTry(result.nominalTarget)}`, `For ${result.months} months, at month end · target ${formatTry(result.nominalTarget)}`)} />
            {result.alreadyReached ? <Note>{tx(`Elindeki birikim bu oranla tek başına hedefe ulaşıyor (${formatTry(result.initialFutureValue)}).`, `Your current savings alone reach the target at this rate (${formatTry(result.initialFutureValue)}).`)}</Note> : null}
            <View>
              <ResultRow label={tx('Hedeflenen tutar (nominal)', 'Nominal target')} value={formatTry(result.nominalTarget)} hint={bugunku && inflation.value !== null ? tx(`Bugünkü ${formatTry(target.value as number)}, ${pct(inflation.value)} enflasyonla`, `Today’s ${formatTry(target.value as number)} at ${pct(inflation.value)} inflation`) : undefined} />
              {initial.value ? <ResultRow label={tx('Birikiminin vade sonu değeri', 'Future value of current savings')} value={formatTry(result.initialFutureValue)} /> : null}
              <ResultRow label={tx('Toplam yatıracağın', 'Total you deposit')} value={formatTry(result.totalDeposited)} />
              <ResultRow label={tx('Faiz getirisi', 'Interest')} value={formatTry(result.totalInterest)} tone="good" total />
              {result.realTarget !== null && !bugunku ? <ResultRow label={tx('Hedefin bugünkü parayla değeri', 'Target in today’s money')} value={formatTry(result.realTarget)} tone="warn" /> : null}
            </View>
          </>
        )}
        <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
          <Bullet>{tx('Aylık tutar = (hedef − birikimin gelecekteki değeri) × i / ((1 + i)^n − 1); i = yıllık oran / 12.', 'Monthly = (target − future value of savings) × i / ((1 + i)^n − 1); i = annual / 12.')}</Bullet>
          <Bullet>{tx('Tutar kuruşa yukarı yuvarlanır, böylece plan hedefin altında kalmaz.', 'Rounded up to the kuruş so the plan never falls short.')}</Bullet>
        </Disclosure>
        <FText style={fStyles.disclaimer}>{tx('Tahmini hesaplamadır; gerçek getiri oranlara ve vergilere göre değişir.', 'This is an estimate; real returns depend on rates and taxes.')}</FText>
      </FinanceSection>
    </>
  );
}

export default function YatirimScreen() {
  const { tx } = useLanguage();
  const { draft, hydrated, update } = useLocalDraft();
  const rawTab = str(draft, 'tab', 'mevduat');
  const tab: Tab = rawTab === 'birikim' || rawTab === 'hedef' ? rawTab : 'mevduat';
  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Yatırım', 'Investment')} icon="trending-up-outline" subtitle={tx('Mevduat getirisi, düzenli birikim ve hedef hesabı.', 'Deposit returns, regular savings and goals.')} />
        <View style={styles.tabs}>
          <ChipRow>
            <Chip label={tx('Vadeli mevduat', 'Term deposit')} active={tab === 'mevduat'} onPress={() => update({ tab: 'mevduat' })} />
            <Chip label={tx('Düzenli birikim', 'Regular savings')} active={tab === 'birikim'} onPress={() => update({ tab: 'birikim' })} />
            <Chip label={tx('Hedef', 'Goal')} active={tab === 'hedef'} onPress={() => update({ tab: 'hedef' })} />
          </ChipRow>
        </View>
        {tab === 'mevduat' ? <DepositTab draft={draft} update={update} tx={tx} editable={hydrated} /> : null}
        {tab === 'birikim' ? <SavingsTab draft={draft} update={update} tx={tx} editable={hydrated} /> : null}
        {tab === 'hedef' ? <GoalTab draft={draft} update={update} tx={tx} editable={hydrated} /> : null}
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  tabs: { marginBottom: 12 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  toggleLabel: { flex: 1, color: homeColors.textPrimary, fontSize: 14, lineHeight: 20 },
  dateButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: uiRadius.md, backgroundColor: homeColors.surfaceSecondary, borderWidth: 1, borderColor: homeColors.border },
  dateText: { color: homeColors.textPrimary, fontSize: 15, fontVariant: ['tabular-nums'] },
  errorText: { color: homeColors.danger, fontSize: 12, lineHeight: 16 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 6, marginTop: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
});
