import type { Ionicons } from '@expo/vector-icons';

type IoniconName = keyof typeof Ionicons.glyphMap;

export type QuickToolKind = 'tab' | 'tool';

export interface QuickTool {
  /** Stable id shared with the web app (the web route path without the leading slash). */
  slug: string;
  kind: QuickToolKind;
  name: { tr: string; en: string };
  /** Route to open. */
  href: string;
  icon: IoniconName;
  /** Filled icon used for the active tab (tab screens only). */
  iconFilled?: IoniconName;
}

/** Existing tab screens that can be placed in the bottom bar (Ana sayfa and Araçlar are always there). */
export const TAB_SCREEN_TOOLS: QuickTool[] = [
  { slug: 'takvim', kind: 'tab', name: { tr: 'Takvim', en: 'Calendar' }, href: '/(tabs)/takvim', icon: 'calendar-outline', iconFilled: 'calendar' },
  { slug: 'ahmetgpt', kind: 'tab', name: { tr: 'AhmetGPT', en: 'AhmetGPT' }, href: '/(tabs)/ahmetgpt', icon: 'sparkles-outline', iconFilled: 'sparkles' },
  { slug: 'notdefteri', kind: 'tab', name: { tr: 'Notlar', en: 'Notes' }, href: '/(tabs)/notdefteri', icon: 'reader-outline', iconFilled: 'reader' },
  { slug: 'ceviri', kind: 'tab', name: { tr: 'Çeviri', en: 'Translate' }, href: '/(tabs)/ceviri', icon: 'language-outline', iconFilled: 'language' },
];

/** Tools listed on the Araçlar screen (stack routes under /tools/*). */
export const STACK_TOOLS: QuickTool[] = [
  { slug: 'arsiv', kind: 'tool', name: { tr: 'Arşiv', en: 'Archive' }, href: '/tools/arsiv', icon: 'archive-outline' },
  { slug: 'yedekler', kind: 'tool', name: { tr: 'Yedekler', en: 'Backups' }, href: '/tools/yedekler', icon: 'cloud-done-outline' },
  { slug: 'sinema', kind: 'tool', name: { tr: 'Sinema', en: 'Cinema' }, href: '/tools/sinema', icon: 'film-outline' },
  { slug: 'cekilis', kind: 'tool', name: { tr: 'Çekiliş', en: 'Draw' }, href: '/tools/cekilis', icon: 'shuffle-outline' },
  { slug: 'kitaplik', kind: 'tool', name: { tr: 'Kitaplık', en: 'Library' }, href: '/tools/kitaplik', icon: 'library-outline' },
  { slug: 'oyunlar', kind: 'tool', name: { tr: 'Oyunlar', en: 'Games' }, href: '/tools/oyunlar', icon: 'game-controller-outline' },
  { slug: 'tts', kind: 'tool', name: { tr: 'Metin Okuma (TTS)', en: 'Text to Speech' }, href: '/tools/tts', icon: 'volume-medium-outline' },
  { slug: 'ortalama', kind: 'tool', name: { tr: 'Ortalama Hesaplama', en: 'Average Calculator' }, href: '/tools/ortalama', icon: 'calculator-outline' },
  { slug: 'metinanaliz', kind: 'tool', name: { tr: 'Metin Analizi', en: 'Text Analysis' }, href: '/tools/metinanaliz', icon: 'text-outline' },
  { slug: 'kredi-karti-asgari', kind: 'tool', name: { tr: 'Kredi Kartı Asgari Ödeme', en: 'Credit Card Minimum Payment' }, href: '/tools/krediKartiAsgari', icon: 'card-outline' },
  { slug: 'kredi-karti-gecikme', kind: 'tool', name: { tr: 'Kredi Kartı Gecikme Faizi', en: 'Credit Card Late Interest' }, href: '/tools/krediKartiGecikme', icon: 'alert-circle-outline' },
  { slug: 'taksitli-nakit-avans', kind: 'tool', name: { tr: 'Taksitli Nakit Avans', en: 'Installment Cash Advance' }, href: '/tools/taksitliNakitAvans', icon: 'cash-outline' },
  { slug: 'borc-hesaplayici', kind: 'tool', name: { tr: 'Borç Hesaplayıcı', en: 'Debt Planner' }, href: '/tools/borcHesaplayici', icon: 'wallet-outline' },
  { slug: 'altin-doviz', kind: 'tool', name: { tr: 'Altın & Döviz', en: 'Gold & FX' }, href: '/tools/altinDoviz', icon: 'trending-up-outline' },
  { slug: 'borsa', kind: 'tool', name: { tr: 'Borsa', en: 'Stocks' }, href: '/tools/borsa', icon: 'stats-chart-outline' },
  { slug: 'para', kind: 'tool', name: { tr: 'Para (Bütçe, Abonelik, Fatura)', en: 'Money (Budget, Subs, Bills)' }, href: '/tools/para', icon: 'cash-outline' },
  { slug: 'yatirim', kind: 'tool', name: { tr: 'Yatırım Hesaplayıcı', en: 'Investment Calculator' }, href: '/tools/yatirim', icon: 'stats-chart-outline' },
  { slug: 'aliskanliklar', kind: 'tool', name: { tr: 'Alışkanlıklar', en: 'Habits' }, href: '/tools/aliskanliklar', icon: 'checkmark-circle-outline' },
  { slug: 'hatirlaticilar', kind: 'tool', name: { tr: 'Su & İlaç', en: 'Water & Meds' }, href: '/tools/hatirlaticilar', icon: 'water-outline' },
  { slug: 'tarifler', kind: 'tool', name: { tr: 'Tarifler', en: 'Recipes' }, href: '/tools/tarifler', icon: 'restaurant-outline' },
  { slug: 'alisveris', kind: 'tool', name: { tr: 'Alışveriş Listesi', en: 'Shopping List' }, href: '/tools/alisveris', icon: 'cart-outline' },
  { slug: 'seyahat', kind: 'tool', name: { tr: 'Seyahat', en: 'Travel' }, href: '/tools/seyahat', icon: 'airplane-outline' },
  { slug: 'hediyeler', kind: 'tool', name: { tr: 'Doğum Günleri & Hediyeler', en: 'Birthdays & Gifts' }, href: '/tools/hediyeler', icon: 'gift-outline' },
];

export const ALL_QUICK_TOOLS: QuickTool[] = [...TAB_SCREEN_TOOLS, ...STACK_TOOLS];

const BY_SLUG = new Map(ALL_QUICK_TOOLS.map((tool) => [tool.slug, tool]));

export const getQuickTool = (slug: string): QuickTool | undefined => BY_SLUG.get(slug);

/** The bottom bar as it is today (besides Ana sayfa and Araçlar). */
export const DEFAULT_TAB_SLUGS: string[] = TAB_SCREEN_TOOLS.map((tool) => tool.slug);
/** Same as today's bar (4 optional tabs), so the editor opens valid. */
export const MAX_CUSTOM_TABS = 4;

/** Maps an expo-router pathname (e.g. '/takvim', '/tools/krediKartiAsgari') to a slug, if it is a known tool. */
export const getSlugForPathname = (pathname: string): string | null => {
  const clean = pathname.replace(/\/+$/, '');
  const match = ALL_QUICK_TOOLS.find((tool) => {
    const href = tool.kind === 'tab' ? tool.href.replace('/(tabs)', '') : tool.href;
    return href === clean;
  });
  return match ? match.slug : null;
};
