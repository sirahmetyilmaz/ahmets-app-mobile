import React from 'react';
import { Keyboard, ScrollView, View } from 'react-native';

import { readAmount, readCount, readRate } from '@/components/screens/finance/financeInput';
import { calcLateInterest, pickRateTier } from '@/components/screens/finance/financeMath';
import {
  Bullet,
  describeTierRange,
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
} from '@/components/screens/finance/FinanceUi';
import { autoRateState, rateText } from '@/components/screens/finance/useAutoRate';
import { draftText, normalizeDraft, useCardRateInfo, usePersistentJson, withDraftFields } from '@/components/screens/finance/useFinanceData';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry } from '@/utils/numberFormat';

// Synced with the web app: { anapara, gun, aylikAkdiFaiz, aylikGecikmeFaizi, donemBorcu?, rateManual?, rateDate?, rateTier? }.
const DRAFT_KEY = '@Finance:krediKartiGecikmeDraft';

export default function KrediKartiGecikmeScreen() {
  const { tx } = useLanguage();
  const draft = usePersistentJson(DRAFT_KEY, normalizeDraft, { debounceMs: 400 });
  const rates = useCardRateInfo();
  const anapara = draftText(draft.value, 'anapara');
  const gun = draftText(draft.value, 'gun');
  const donemBorcu = draftText(draft.value, 'donemBorcu');

  const principal = readAmount(anapara, tx);
  const days = readCount(gun, tx, 1, 3650);
  const statementDebt = readAmount(donemBorcu, tx);
  const picked = pickRateTier(rates.info.tiers, statementDebt.value ?? principal.value ?? 0);
  // The contract (akdi) rate is not used by the late-interest formula, so it has no input here; it is
  // still kept in the synced draft (aylikAkdiFaiz) for the web app / older versions.
  const rate = autoRateState({
    draft: draft.value,
    update: draft.update,
    field: 'aylikGecikmeFaizi',
    autoRate: picked.tier.monthlyDelayRate,
    info: rates.info,
    extraAuto: { aylikAkdiFaiz: rateText(picked.tier.monthlyContractRate), rateTier: picked.index },
  });
  const delayRate = readRate(rate.text, tx);
  const result = principal.value !== null && days.value !== null && delayRate.value !== null ? calcLateInterest(principal.value, days.value, delayRate.value) : null;

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Gecikme Faizi', 'Late Interest')} icon="time-outline" subtitle={tx('Kredi kartı gecikme faizini hesapla.', 'Calculate credit card late interest.')} />

        <FinanceSection title={tx('Gecikme bilgileri', 'Delay details')} icon="time-outline">
          <Field
            label={tx('Ödenmeyen anapara (TL)', 'Unpaid principal (TL)')}
            error={principal.error}
            placeholder={tx('Örn: 1.000', 'Ex: 1000')}
            amountDecimals={2} keyboardType="decimal-pad"
            value={anapara}
            onChangeText={(text) => rate.setField('anapara', text)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Gecikme gün sayısı', 'Days late')}
            hint={tx('Tam sayı, örn. 15.', 'Whole number, e.g. 15.')}
            error={days.error}
            placeholder={tx('Örn: 15', 'Ex: 15')}
            keyboardType="number-pad"
            value={gun}
            onChangeText={(text) => rate.setField('gun', text)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Dönem borcu (opsiyonel, TL)', 'Statement balance (optional, TL)')}
            hint={tx('Faiz kademesini seçmek için; boşsa anapara kullanılır.', 'Used to pick the rate tier; principal is used if empty.')}
            error={statementDebt.error}
            placeholder={tx('Örn: 45.000', 'Ex: 45000')}
            amountDecimals={2} keyboardType="decimal-pad"
            value={donemBorcu}
            onChangeText={(text) => rate.setField('donemBorcu', text.trim() ? text : undefined)}
            editable={draft.hydrated}
          />
          <Field
            label={tx('Aylık gecikme faizi (%)', 'Monthly late rate (%)')}
            hint={rate.manual
              ? tx('Elle girildi; otomatik güncellenmez.', 'Entered manually; not auto-updated.')
              : tx(`Otomatik: ${describeTierRange(rates.info.tiers, picked.index, tx)} kademesi.`, `Auto: ${describeTierRange(rates.info.tiers, picked.index, tx)} tier.`)}
            error={delayRate.error}
            placeholder={tx('Örn: 3,55', 'Ex: 3.55')}
            keyboardType="decimal-pad"
            value={rate.text}
            onChangeText={rate.onType}
            editable={draft.hydrated}
          />
          <View style={fStyles.buttonRow}>
            <AppButton
              title={tx('Temizle', 'Clear')}
              variant="secondary"
              style={fStyles.buttonFlex}
              onPress={() => {
                Keyboard.dismiss();
                draft.update((current) => withDraftFields(current, { anapara: '', gun: '', donemBorcu: undefined }));
              }}
            />
            {rate.manual ? <AppButton title={tx('Otomatik orana dön', 'Use auto rate')} variant="secondary" style={fStyles.buttonFlex} onPress={rate.reset} /> : null}
          </View>
          <RateInfoPanel info={rates.info} status={rates.status} loading={rates.loading} onRefresh={() => void rates.refresh()} showRule={false} activeTierIndex={rate.manual ? undefined : picked.index} />
        </FinanceSection>

        <FinanceSection title={tx('Sonuç', 'Result')} icon="calculator-outline">
          {!result ? (
            <FText style={fStyles.emptyText}>{tx('Anapara ve gün sayısını girince gecikme bedeli burada görünür.', 'Enter the principal and days to see the late cost.')}</FText>
          ) : (
            <>
              <Hero
                label={tx('Toplam gecikme bedeli', 'Total late cost')}
                value={formatTry(result.total)}
                sub={tx(
                  `${formatRate(delayRate.value as number)} aylık · günlük %${formatNumberTr(result.dailyRatePercent, 4)} · ${days.value} gün${rate.manual ? ' · elle girilen oran' : ''}`,
                  `${formatRate(delayRate.value as number)} monthly · daily ${formatNumberTr(result.dailyRatePercent, 4)}% · ${days.value} days${rate.manual ? ' · manual rate' : ''}`,
                )}
              />
              <View>
                <ResultRow
                  label={tx('Gecikme faizi', 'Late interest')}
                  value={formatTry(result.interest)}
                  hint={tx(`${formatTry(principal.value as number)} × ${formatRate(delayRate.value as number)} ÷ 30 × ${days.value} gün`, `${formatTry(principal.value as number)} × ${formatRate(delayRate.value as number)} ÷ 30 × ${days.value} days`)}
                />
                <ResultRow label="KKDF (%15)" value={formatTry(result.kkdf)} />
                <ResultRow label="BSMV (%15)" value={formatTry(result.bsmv)} />
                <ResultRow label={tx('Toplam', 'Total')} value={formatTry(result.total)} total />
              </View>
              <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
                <Bullet>{tx('Gecikme faizi = anapara × (aylık gecikme oranı ÷ 30) × gün.', 'Late interest = principal × (monthly late rate ÷ 30) × days.')}</Bullet>
                <Bullet>{tx('TCMB azami gecikme oranı ekstre borcunun kademesine göre değişir; dönem borcunu girersen doğru kademe seçilir.', 'The TCMB maximum late rate depends on the statement balance tier; enter the balance to pick the right tier.')}</Bullet>
                <Bullet>{tx('Faize KKDF %15 ve BSMV %15 eklenir.', 'KKDF 15% and BSMV 15% are added to the interest.')}</Bullet>
              </Disclosure>
            </>
          )}
          <Disclaimer />
        </FinanceSection>
      </ScrollView>
    </AppScreen>
  );
}
