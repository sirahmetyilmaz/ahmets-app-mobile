import { toIsoDate, type CardRateInfo } from '@/components/screens/finance/financeMath';
import { draftText, withDraftFields, type DraftRecord } from '@/components/screens/finance/useFinanceData';
import { formatNumberTr } from '@/utils/numberFormat';

type DraftFields = Record<string, string | number | boolean | undefined>;

export const rateText = (value: number) => formatNumberTr(value, 2);

const rateDateOf = (info: CardRateInfo) => (info.fetchedAt ? toIsoDate(new Date(info.fetchedAt)) : undefined);

/**
 * Same behaviour as the web pages: the rate input shows the fetched (auto) rate until the user types one
 * (manual, `rateManual: true`). Auto values are display-only and are stored together with the user's
 * own edits, never on their own (no write loops between devices, no overwriting typed values).
 */
export function autoRateState(params: {
  draft: DraftRecord;
  update: (producer: (current: DraftRecord) => DraftRecord) => void;
  field: string;
  autoRate: number;
  info: CardRateInfo;
  extraAuto?: DraftFields;
}) {
  const { draft, update, field, autoRate, info, extraAuto } = params;
  const manual = draft.rateManual === true;
  const autoText = rateText(autoRate);
  const text = manual ? draftText(draft, field, autoText) : autoText;
  const autoFields: DraftFields = manual ? {} : { [field]: autoText, rateDate: rateDateOf(info), ...(extraAuto || {}) };
  return {
    text,
    manual,
    autoFields,
    setField: (name: string, value: string | undefined) => update((current) => withDraftFields(current, { [name]: value, ...autoFields })),
    onType: (value: string) => update((current) => withDraftFields(current, { [field]: value, rateManual: true, rateDate: undefined, rateTier: undefined })),
    reset: () => update((current) => withDraftFields(current, { rateManual: undefined, [field]: autoText, rateDate: rateDateOf(info), ...(extraAuto || {}) })),
  };
}
