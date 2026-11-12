import { useRouter } from 'expo-router';
import React from 'react';
import { Keyboard, ScrollView, View } from 'react-native';

import { buildPaymentScenarios, formatIsoDateTr, type PaymentScenario } from '@/components/screens/finance/financeMath';
import {
  Bullet,
  DataTable,
  describeTierRange,
  Disclaimer,
  Disclosure,
  Field,
  FinanceSection,
  formatRate,
  FText,
  fStyles,
  Hero,
  Kpi,
  KpiRow,
  Note,
  RateInfoPanel,
} from '@/components/screens/finance/FinanceUi';
import { draftText, normalizeDraft, useCardRateInfo, usePersistentJson, withDraftFields } from '@/components/screens/finance/useFinanceData';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { readAmount } from '@/components/screens/finance/financeInput';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry } from '@/utils/numberFormat';

const DRAFT_KEY = '@Finance:krediKartiAsgariDraft';

type Tx = (tr: string, en: string) => string;

const scenarioLabel = (key: PaymentScenario['key'], tx: Tx) =>
  ({
    minimum: tx('Sadece asgari', 'Minimum only'),
    full: tx('Tamamı', 'Pay in full'),
    custom: tx('Özel tutar', 'Custom amount'),
    none: tx('Hiç ödemezsem', 'Pay nothing'),
  })[key];

export default function KrediKartiAsgariScreen() {
  const { tx } = useLanguage();
  const router = useRouter();
  const draft = usePersistentJson(DRAFT_KEY, normalizeDraft, { debounceMs: 400 });
  const rates = useCardRateInfo();
  const donemBorcu = draftText(draft.value, 'donemBorcu');
  const kartLimiti = draftText(draft.value, 'kartLimiti');
  const ozelOdeme = draftText(draft.value, 'customPayment');
  const setField = (field: string, text: string) => draft.update((current) => withDraftFields(current, { [field]: field === 'customPayment' && !text.trim() ? undefined : text }));

  const debt = readAmount(donemBorcu, tx);
  const limit = readAmount(kartLimiti, tx);
  const custom = readAmount(ozelOdeme, tx, true);
  const rule = rates.info.minPaymentRule;
  const analysis = debt.value !== null && limit.value !== null
    ? buildPaymentScenarios({ debt: debt.value, limit: limit.value, rule, tiers: rates.info.tiers, customPayment: custom.value })
    : null;

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Asgari Ödeme', 'Minimum Payment')} icon="card-outline" subtitle={tx('Asgari ödeme ve gelecek ay tahmini.', 'Minimum payment and next month estimate.')} />

        <FinanceSection title={tx('Kart bilgileri', 'Card details')} icon="card-outline">
          <Field
            label={tx('Dönem borcu (TL)', 'Statement balance (TL)')}
            hint={tx('Ekstredeki toplam dönem borcu.', 'Total statement balance.')}
            error={debt.error}
            placeholder={tx('Örn: 15.000,50', 'Ex: 15000.50')}
            amountDecimals={2} keyboardType="decimal-pad"
            value={donemBorcu}
            onChangeText={(text) => setField('donemBorcu', text)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Kart limiti (TL)', 'Card limit (TL)')}
            hint={tx(
              `Limit ${formatTry(rule.limitThreshold)} ve altıysa %${formatNumberTr(rule.lowRatePercent)}, üstündeyse %${formatNumberTr(rule.highRatePercent)}.`,
              `Limit up to ${formatTry(rule.limitThreshold)}: ${formatNumberTr(rule.lowRatePercent)}%, above: ${formatNumberTr(rule.highRatePercent)}%.`,
            )}
            error={limit.error}
            placeholder={tx('Örn: 120.000', 'Ex: 120000')}
            amountDecimals={2} keyboardType="decimal-pad"
            value={kartLimiti}
            onChangeText={(text) => setField('kartLimiti', text)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Özel ödeme tutarı (opsiyonel)', 'Custom payment (optional)')}
            hint={tx('Ödemeyi düşündüğün tutar; tabloya eklenir.', 'An amount you plan to pay; added to the table.')}
            error={custom.error}
            placeholder={tx('Örn: 5.000', 'Ex: 5000')}
            amountDecimals={2} keyboardType="decimal-pad"
            value={ozelOdeme}
            onChangeText={(text) => setField('customPayment', text)}
            editable={draft.hydrated}
          />
          <View style={fStyles.buttonRow}>
            <AppButton
              title={tx('Temizle', 'Clear')}
              variant="secondary"
              style={fStyles.buttonFlex}
              onPress={() => {
                Keyboard.dismiss();
                draft.update((current) => withDraftFields(current, { donemBorcu: '', kartLimiti: '', customPayment: undefined }));
              }}
            />
            <AppButton title={tx('Borç Hesaplayıcı', 'Debt Planner')} variant="secondary" style={fStyles.buttonFlex} onPress={() => router.push('/tools/borcHesaplayici')} />
          </View>
          <RateInfoPanel info={rates.info} status={rates.status} loading={rates.loading} onRefresh={() => void rates.refresh()} activeTierIndex={analysis?.tier.index} />
        </FinanceSection>

        <FinanceSection title={tx('Sonuç', 'Result')} icon="calculator-outline">
          {!analysis ? (
            <FText style={fStyles.emptyText}>{tx('Dönem borcunu ve kart limitini girince asgari ödeme ve gelecek ay tahmini burada görünür.', 'Enter the statement balance and card limit to see the minimum payment and next month estimate.')}</FText>
          ) : (
            <>
              <Hero
                label={tx('Asgari ödeme tutarı', 'Minimum payment')}
                value={formatTry(analysis.minimum.amount)}
                sub={tx(
                  `Dönem borcunun %${formatNumberTr(analysis.minimum.ratePercent)}’i · limit ${analysis.minimum.usesHighRate ? `${formatTry(rule.limitThreshold)} üzerinde` : `${formatTry(rule.limitThreshold)} ve altında`} (${rule.source}, ${formatIsoDateTr(rule.effectiveDate)})`,
                  `${formatNumberTr(analysis.minimum.ratePercent)}% of the balance · limit ${analysis.minimum.usesHighRate ? 'above' : 'up to'} ${formatTry(rule.limitThreshold)} (${rule.source}, ${formatIsoDateTr(rule.effectiveDate)})`,
                )}
              />
              {analysis.minimum.overLimit > 0 ? (
                <Note tone="warn">
                  {tx(
                    `Dönem borcu limitinizi ${formatTry(analysis.minimum.overLimit)} aşıyor. Birçok banka limit aşan tutarın asgari ödemeye eklenmesini ister; ekstrenizi kontrol edin.`,
                    `The balance exceeds your limit by ${formatTry(analysis.minimum.overLimit)}. Many banks add the over-limit amount to the minimum payment; check your statement.`,
                  )}
                </Note>
              ) : null}
              <KpiRow>
                <Kpi label={tx('Akdi faiz', 'Contract rate')} value={formatRate(analysis.tier.tier.monthlyContractRate)} sub={describeTierRange(rates.info.tiers, analysis.tier.index, tx)} />
                <Kpi label={tx('Gecikme faizi', 'Late rate')} value={formatRate(analysis.tier.tier.monthlyDelayRate)} sub={tx('Ödenmeyen asgari kısma', 'On the unpaid minimum')} />
              </KpiRow>
              <DataTable
                caption={tx('Gelecek ay ne olur?', 'What happens next month?')}
                columns={[
                  { title: tx('Senaryo', 'Scenario'), width: 118, align: 'left' },
                  { title: tx('Ödeme', 'Payment'), width: 104 },
                  { title: tx('Kalan', 'Remaining'), width: 104 },
                  { title: tx('Faiz', 'Interest'), width: 92 },
                  { title: 'KKDF+BSMV', width: 96 },
                  { title: tx('Gelecek ay', 'Next month'), width: 112 },
                ]}
                rows={analysis.scenarios.map((scenario) => [
                  `${scenarioLabel(scenario.key, tx)}${scenario.key === 'custom' && scenario.belowMinimum ? tx(' (asgari altı)', ' (below min.)') : ''}`,
                  formatTry(scenario.result.payment),
                  formatTry(scenario.result.remaining),
                  formatTry(scenario.result.interest),
                  formatTry(scenario.result.kkdf + scenario.result.bsmv),
                  formatTry(scenario.result.nextBalance),
                ])}
                warn={analysis.scenarios.map((scenario, index) => (scenario.key === 'custom' && scenario.belowMinimum ? index : -1)).filter((index) => index >= 0)}
              />
              <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
                <Bullet>{tx(`Asgari ödeme = dönem borcu × kural oranı (limit ${formatTry(rule.limitThreshold)} ve altı %${formatNumberTr(rule.lowRatePercent)}, üstü %${formatNumberTr(rule.highRatePercent)}).`, `Minimum = balance × rule rate (limit up to ${formatTry(rule.limitThreshold)} ${formatNumberTr(rule.lowRatePercent)}%, above ${formatNumberTr(rule.highRatePercent)}%).`)}</Bullet>
                <Bullet>{tx(`Kalan borca bir aylık akdi faiz (${formatRate(analysis.tier.tier.monthlyContractRate)}) uygulanır.`, `One month of contract interest (${formatRate(analysis.tier.tier.monthlyContractRate)}) on the remaining balance.`)}</Bullet>
                <Bullet>{tx(`Asgarinin ödenmeyen kısmına gecikme faizi (${formatRate(analysis.tier.tier.monthlyDelayRate)}) uygulanır.`, `Late interest (${formatRate(analysis.tier.tier.monthlyDelayRate)}) on the unpaid part of the minimum.`)}</Bullet>
                <Bullet>{tx('Faize KKDF %15 + BSMV %15 eklenir (faiz × 1,30).', 'KKDF 15% + BSMV 15% are added to interest (interest × 1.30).')}</Bullet>
                <Bullet>{tx('Bankalar faizi gün bazında hesaplar; burada bir tam ay varsayılır.', 'Banks compute interest daily; one full month is assumed here.')}</Bullet>
              </Disclosure>
            </>
          )}
          <Disclaimer />
        </FinanceSection>
      </ScrollView>
    </AppScreen>
  );
}
