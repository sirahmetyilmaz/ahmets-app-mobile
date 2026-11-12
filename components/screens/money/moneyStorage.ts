import { methodCardId, type PayMethod } from '@/components/screens/money/moneyCore';
import { getStorageItem, type StorageKey } from '@/utils/storage';

type Tx = (tr: string, en: string) => string;

/** Something is stored under `key` but it is not a readable JSON object: never overwrite it automatically. */
export async function isStoredUnreadable(key: StorageKey): Promise<boolean> {
  let raw: string | null = null;
  try {
    raw = await getStorageItem(key);
  } catch {
    return true;
  }
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return !parsed || typeof parsed !== 'object' || Array.isArray(parsed);
  } catch {
    return true;
  }
}

export function methodLabel(method: PayMethod, cards: { id: string; name: string }[], tx: Tx): string {
  if (method === 'bank') return tx('Banka', 'Bank');
  const cardId = methodCardId(method);
  if (cardId) {
    const card = cards.find((item) => item.id === cardId);
    return card ? tx(`Kart · ${card.name}`, `Card · ${card.name}`) : tx('Kart (silinmiş)', 'Card (deleted)');
  }
  return tx('Nakit', 'Cash');
}
