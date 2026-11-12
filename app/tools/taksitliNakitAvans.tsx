import React, { useState } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';

import { readAmount, readCount, readRate } from '@/components/screens/finance/financeInput';
import { calcCashAdvance, MAX_INSTALLMENTS } from '@/components/screens/finance/financeMath';
import {
  Bullet,
  DataTable,
  Disclaimer,
  Disclosure,
  Field,
  FinanceSection,
  formatRate,
  FText,
  fStyles,
  Hero,
  RateInfoPanel,
  ResultRow,
  SmallButton,
} from '@/components/screens/finance/FinanceUi';
import { autoRateState } from '@/components/screens/finance/useAutoRate';
import { draftText, normalizeDraft, useCardRateInfo, usePersistentJson, withDraftFields } from '@/components/screens/finance/useFinanceData';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry } from '@/utils/numberFormat';

// Synced with the web app: { tutar, taksit, aylikFaiz, compareCustom?, rateManual?, rateDate? }.
const DRAFT_KEY = '@Finance:taksitliNakitAvansDraft';
const COMPARE_COUNTS = [3, 6, 12];

export default function TaksitliNakitAvansScreen() {
  const { tx } = useLanguage();
  const draft = usePersistentJson(DRAFT_KEY, normalizeDraft, { debounceMs: 400 });
  const rates = useCardRateInfo();
  const [showSchedule, setShowSchedule] = useState(true);
  const tutar = draftText(draft.value, 'tutar');
  const taksit = draftText(draft.value, 'taksit');
  const compareCustom = draftText(draft.value, 'compareCustom');
  const rate = autoRateState({ draft: draft.value, update: draft.update, field: 'aylikFaiz', autoRate: rates.info.monthlyCashAdvanceRate, info: rates.info });

  const principal = readAmount(tutar, tx);
  const count = readCount(taksit, tx, 1, MAX_INSTALLMENTS);
  const monthlyRate = readRate(rate.text, tx);
  const extraCount = readCount(compareCustom, tx, 1, MAX_INSTALLMENTS);
  const result = principal.value !== null && count.value !== null && monthlyRate.value !== null ? calcCashAdvance(principal.value, count.value, monthlyRate.value) : null;
  const compareCounts = [...COMPARE_COUNTS];
  if (count.value && !compareCounts.includes(count.value)) compareCounts.push(count.value);
  if (extraCount.value && !compareCounts.includes(extraCount.value)) compareCounts.push(extraCount.value);
  compareCounts.sort((a, b) => a - b);
  const comparisons = principal.value !== null && monthlyRate.value !== null
    ? compareCounts.map((n) => ({ n, result: calcCashAdvance(principal.value as number, n, monthlyRate.value as number) }))
    : [];

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Nakit Avans', 'Cash Advance')} icon="cash-outline" subtitle={tx('Taksitli nakit avans geri ödemesini hesapla.', 'Calculate installment cash advance repayment.')} />

        <FinanceSection title={tx('Nakit avans bilgileri', 'Cash advance details')} icon="cash-outline">
          <Field
            label={tx('Nakit avans tutarı (TL)', 'Cash advance amount (TL)')}
            error={principal.error}
            placeholder={tx('Örn: 5.000', 'Ex: 5000')}
            amountDecimals={2} keyboardType="decimal-pad"
            value={tutar}
            onChangeText={(text) => rate.setField('tutar', text)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Taksit sayısı', 'Installments')}
            hint={tx('Tam sayı (ay).', 'Whole number (months).')}
            error={count.error}
            placeholder={tx('Örn: 12', 'Ex: 12')}
            keyboardType="number-pad"
            value={taksit}
            onChangeText={(text) => rate.setField('taksit', text)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Aylık faiz oranı (%)', 'Monthly interest rate (%)')}
            hint={rate.manual ? tx('Elle girildi; otomatik güncellenmez.', 'Entered manually; not auto-updated.') : tx('Otomatik: TCMB nakit avans azami oranı.', 'Auto: TCMB cash advance maximum rate.')}
            error={monthlyRate.error}
            placeholder={tx('Örn: 4,25', 'Ex: 4.25')}
            keyboardType="decimal-pad"
            value={rate.text}
            onChangeText={rate.onType}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Karşılaştırmaya ekle (taksit)', 'Add to comparison (installments)')}
            hint={tx('3, 6 ve 12 taksit her zaman gösterilir.', '3, 6 and 12 installments are always shown.')}
            error={extraCount.error}
            placeholder={tx('Örn: 9', 'Ex: 9')}
            keyboardType="number-pad"
            value={compareCustom}
            onChangeText={(text) => draft.update((current) => withDraftFields(current, { compareCustom: text.trim() ? text : undefined }))}
            editable={draft.hydrated}
          />
          <View style={fStyles.buttonRow}>
            <AppButton
              title={tx('Temizle', 'Clear')}
              variant="secondary"
              style={fStyles.buttonFlex}
              onPress={() => {
                Keyboard.dismiss();
                draft.update((current) => withDraftFields(current, { tutar: '', taksit: '', compareCustom: undefined }));
              }}
            />
            {rate.manual ? <AppButton title={tx('Otomatik orana dön', 'Use auto rate')} variant="secondary" style={fStyles.buttonFlex} onPress={rate.reset} /> : null}
          </View>
          <RateInfoPanel info={rates.info} status={rates.status} loading={rates.loading} onRefresh={() => void rates.refresh()} showRule={false} />
        </FinanceSection>

        <FinanceSection title={tx('Sonuç', 'Result')} icon="calculator-outline">
          {!result ? (
            <FText style={fStyles.emptyText}>{tx('Tutar ve taksit sayısını girince ödeme planı burada görünür.', 'Enter the amount and installments to see the payment plan.')}</FText>
          ) : (
            <>
              <Hero
                label={tx('Ortalama aylık taksit (vergiler dahil)', 'Average monthly installment (incl. taxes)')}
                value={formatTry(result.averageInstallment)}
                sub={tx(`${count.value} taksit · ${formatRate(monthlyRate.value as number)} aylık${rate.manual ? ' (elle girilen)' : ''}`, `${count.value} installments · ${formatRate(monthlyRate.value as number)} monthly${rate.manual ? ' (manual)' : ''}`)}
              />
              <View>
                <ResultRow label={tx('Aylık taksit (vergi hariç)', 'Monthly installment (excl. taxes)')} value={formatTry(result.nominalInstallment)} />
                <ResultRow label={tx('Toplam faiz', 'Total interest')} value={formatTry(result.totalInterest)} />
                <ResultRow label="KKDF (%15)" value={formatTry(result.kkdf)} />
                <ResultRow label="BSMV (%15)" value={formatTry(result.bsmv)} />
                <ResultRow label={tx('Toplam geri ödeme', 'Total repayment')} value={formatTry(result.totalRepayment)} total />
                <ResultRow
                  label={tx('Yıllık efektif maliyet', 'Annual effective cost')}
                  value={`%${formatNumberTr(result.annualEffectiveCostRate * 100, 2)}`}
                  hint={tx(
                    `Vergiler dahil aylık %${formatNumberTr(result.monthlyCostRate * 100, 2)} · yıllık nominal %${formatNumberTr(result.annualNominalRate * 100, 2)}`,
                    `Monthly incl. taxes ${formatNumberTr(result.monthlyCostRate * 100, 2)}% · annual nominal ${formatNumberTr(result.annualNominalRate * 100, 2)}%`,
                  )}
                />
              </View>
              <SmallButton
                icon={showSchedule ? 'chevron-up' : 'list-outline'}
                label={showSchedule ? tx('Ödeme planını gizle', 'Hide payment plan') : tx('Ödeme planını göster', 'Show payment plan')}
                onPress={() => setShowSchedule((value) => !value)}
              />
              {showSchedule ? (
                <DataTable
                  caption={tx('Ödeme planı', 'Payment plan')}
                  columns={[
                    { title: tx('Ay', 'Month'), width: 44, align: 'left' },
                    { title: tx('Taksit', 'Installment'), width: 104 },
                    { title: tx('Anapara', 'Principal'), width: 104 },
                    { title: tx('Faiz', 'Interest'), width: 92 },
                    { title: 'KKDF', width: 80 },
                    { title: 'BSMV', width: 80 },
                    { title: tx('Kalan', 'Remaining'), width: 110 },
                  ]}
                  rows={result.schedule.map((row) => [String(row.month), formatTry(row.installment), formatTry(row.principal), formatTry(row.interest), formatTry(row.kkdf), formatTry(row.bsmv), formatTry(row.remaining)])}
                  footer={[tx('Top.', 'Tot.'), formatTry(result.totalRepayment), formatTry(principal.value as number), formatTry(result.totalInterest), formatTry(result.kkdf), formatTry(result.bsmv), '—']}
                />
              ) : null}
            </>
          )}
          {comparisons.length ? (
            <DataTable
              caption={tx('Taksit karşılaştırması', 'Installment comparison')}
              columns={[
                { title: tx('Taksit', 'Count'), width: 88, align: 'left' },
                { title: tx('Ort. aylık', 'Avg. monthly'), width: 104 },
                { title: tx('Faiz + vergi', 'Interest + tax'), width: 108 },
                { title: tx('Toplam', 'Total'), width: 112 },
                { title: tx('Yıllık ef.', 'Annual eff.'), width: 84 },
              ]}
              rows={comparisons.map((item) => [
                `${item.n} ${tx('ay', 'mo')}${item.n === count.value ? ' ✓' : ''}`,
                formatTry(item.result.averageInstallment),
                formatTry(item.result.totalInterest + item.result.kkdf + item.result.bsmv),
                formatTry(item.result.totalRepayment),
                `%${formatNumberTr(item.result.annualEffectiveCostRate * 100, 2)}`,
              ])}
              highlight={comparisons.map((item, index) => (item.n === count.value ? index : -1)).filter((index) => index >= 0)}
            />
          ) : null}
          <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
            <Bullet>{tx('Aylık taksit, aylık nominal faizle eşit taksit (anüite) formülüyle bulunur.', 'The installment uses the equal-payment (annuity) formula on the nominal monthly rate.')}</Bullet>
            <Bullet>{tx('Her ay kalan anaparaya faiz işler; KKDF %15 ve BSMV %15 o ayın faizine eklenir, bu yüzden vergili taksit her ay biraz azalır.', 'Interest accrues on the remaining principal; KKDF 15% and BSMV 15% are added to that month’s interest, so the taxed installment shrinks a little every month.')}</Bullet>
            <Bullet>{tx('Yıllık efektif maliyet: vergiler dahil ödemelerin iç verim oranı, (1 + aylık)^12 − 1.', 'Annual effective cost: internal rate of return of the taxed payments, (1 + monthly)^12 − 1.')}</Bullet>
          </Disclosure>
          <Disclaimer />
        </FinanceSection>
      </ScrollView>
    </AppScreen>
  );
}
