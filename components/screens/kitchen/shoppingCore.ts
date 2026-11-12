// Alışveriş listesi: model, parsing, grouping and share text.
// Pure logic, no imports. Byte-identical copies: ahmet-web src/pages/kitchen/shoppingCore.ts and
// recto components/screens/kitchen/shoppingCore.ts — edit both together.
//
// Storage '@Shopping:lists' (synced) = ShoppingList[]:
//   { id, name, items: ShoppingItem[], createdAt, updatedAt? }
//   ShoppingItem = { id, name, quantity?, quantityMax?, unit?, note?, checked, group?, createdAt }
//   `group` is only stored when the user picked one by hand; otherwise it is derived from the name.
// Unknown fields on lists and items are kept as they are.

export const SHOPPING_KEY = '@Shopping:lists';

export type ShoppingGroupId = 'produce' | 'dairy' | 'meat' | 'bakery' | 'pantry' | 'frozen' | 'drinks' | 'snacks' | 'cleaning' | 'personal' | 'other';

export type ShoppingItem = {
  id: string;
  name: string;
  quantity?: number;
  quantityMax?: number;
  unit?: string;
  note?: string;
  checked: boolean;
  group?: ShoppingGroupId;
  createdAt: number;
};

export type ShoppingList = {
  id: string;
  name: string;
  items: ShoppingItem[];
  createdAt: number;
  updatedAt?: number;
};

/** A parsed line ("2 kg domates (olgun)") or a recipe ingredient to add. */
export type ShoppingEntry = {
  name: string;
  quantity?: number;
  quantityMax?: number;
  unit?: string;
  note?: string;
};

export const SHOPPING_GROUPS: { id: ShoppingGroupId; label: string; labelEn: string }[] = [
  { id: 'produce', label: 'Meyve-Sebze', labelEn: 'Fruit & veg' },
  { id: 'bakery', label: 'Fırın', labelEn: 'Bakery' },
  { id: 'dairy', label: 'Süt ürünleri ve kahvaltılık', labelEn: 'Dairy & breakfast' },
  { id: 'meat', label: 'Et, tavuk, balık', labelEn: 'Meat & fish' },
  { id: 'pantry', label: 'Bakliyat ve kuru gıda', labelEn: 'Pantry' },
  { id: 'frozen', label: 'Dondurulmuş', labelEn: 'Frozen' },
  { id: 'drinks', label: 'İçecek', labelEn: 'Drinks' },
  { id: 'snacks', label: 'Atıştırmalık', labelEn: 'Snacks' },
  { id: 'cleaning', label: 'Temizlik', labelEn: 'Cleaning' },
  { id: 'personal', label: 'Kişisel bakım', labelEn: 'Personal care' },
  { id: 'other', label: 'Diğer', labelEn: 'Other' },
];

const GROUP_IDS = SHOPPING_GROUPS.map((group) => group.id);

export const isShoppingGroupId = (value: unknown): value is ShoppingGroupId => typeof value === 'string' && (GROUP_IDS as string[]).includes(value);

export const shoppingGroupLabel = (id: ShoppingGroupId, english = false) => {
  const group = SHOPPING_GROUPS.find((item) => item.id === id) || SHOPPING_GROUPS[SHOPPING_GROUPS.length - 1];
  return english ? group.labelEn : group.label;
};

export const MAX_NAME_LENGTH = 120;
export const MAX_NOTE_LENGTH = 200;
export const MAX_LIST_NAME_LENGTH = 40;
export const MAX_QUANTITY = 100000;

// ---------- Text helpers ----------

/** Lowercase (Turkish aware without Intl) and strip diacritics: "Süt Ürünleri" -> "sut urunleri". */
export const foldText = (value: string) =>
  value
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLowerCase()
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/[âà]/g, 'a')
    .replace(/[îì]/g, 'i')
    .replace(/[ûù]/g, 'u')
    .replace(/[éè]/g, 'e');

const collapseSpaces = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Key used to find the same product ("Domates", "domates " -> "domates"). */
export const itemNameKey = (name: string) => collapseSpaces(foldText(name).replace(/[.,;:!?'"’]/g, ' '));

/** "domates" -> "Domates" (first letter only, Turkish aware). */
export const capitalizeFirst = (value: string) => {
  const text = value.trim();
  if (!text) return text;
  const first = text[0] === 'i' ? 'İ' : text[0] === 'ı' ? 'I' : text[0].toUpperCase();
  return first + text.slice(1);
};

let idCounter = 0;
export const createShoppingId = (prefix = 'shp') => {
  idCounter = (idCounter + 1) % 1000;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}${idCounter.toString(36)}`;
};

// ---------- Units ----------

type UnitDef = { id: string; aliases: string[]; fraction?: boolean; family?: 'mass' | 'volume'; factor?: number };

/** Canonical units. Aliases are folded (no diacritics) and matched as whole words. */
const UNIT_DEFS: UnitDef[] = [
  { id: 'kg', aliases: ['kg', 'kilo', 'kilogram', 'kgs'], family: 'mass', factor: 1000 },
  { id: 'g', aliases: ['g', 'gr', 'gram', 'grm'], family: 'mass', factor: 1 },
  { id: 'lt', aliases: ['lt', 'l', 'litre', 'litre', 'liter', 'ltr'], family: 'volume', factor: 1000 },
  { id: 'ml', aliases: ['ml', 'mililitre', 'mililiter', 'cc'], family: 'volume', factor: 1 },
  { id: 'su bardağı', aliases: ['su bardagi', 'su bardak', 'sb', 'bardak', 'bardagi'], fraction: true },
  { id: 'çay bardağı', aliases: ['cay bardagi', 'cay bardak'], fraction: true },
  { id: 'kahve fincanı', aliases: ['kahve fincani', 'fincan', 'fincani'], fraction: true },
  { id: 'yemek kaşığı', aliases: ['yemek kasigi', 'yemek kasik', 'yk', 'y.k', 'y.k.'], fraction: true },
  { id: 'tatlı kaşığı', aliases: ['tatli kasigi', 'tatli kasik', 'tk', 't.k', 't.k.'], fraction: true },
  { id: 'çay kaşığı', aliases: ['cay kasigi', 'cay kasik', 'ck', 'c.k', 'c.k.'], fraction: true },
  { id: 'kaşık', aliases: ['kasik'], fraction: true },
  { id: 'adet', aliases: ['adet', 'ad', 'tane', 'tn'], fraction: true },
  { id: 'paket', aliases: ['paket', 'pk', 'pkt'], fraction: true },
  { id: 'kutu', aliases: ['kutu'], fraction: true },
  { id: 'şişe', aliases: ['sise'], fraction: true },
  { id: 'kavanoz', aliases: ['kavanoz'], fraction: true },
  { id: 'poşet', aliases: ['poset'], fraction: true },
  { id: 'demet', aliases: ['demet'], fraction: true },
  { id: 'baş', aliases: ['bas'], fraction: true },
  { id: 'diş', aliases: ['dis'], fraction: true },
  { id: 'dilim', aliases: ['dilim'], fraction: true },
  { id: 'tutam', aliases: ['tutam'], fraction: true },
  { id: 'avuç', aliases: ['avuc'], fraction: true },
  { id: 'kase', aliases: ['kase'], fraction: true },
  { id: 'kepçe', aliases: ['kepce'], fraction: true },
  { id: 'rulo', aliases: ['rulo'], fraction: true },
  { id: 'düzine', aliases: ['duzine'], fraction: true },
  { id: 'koli', aliases: ['koli'], fraction: true },
  { id: 'file', aliases: ['file'], fraction: true },
];

/** Units offered in pickers (canonical spelling). */
export const SHOPPING_UNITS = UNIT_DEFS.map((unit) => unit.id);

const unitDef = (unit: string | undefined) => (unit ? UNIT_DEFS.find((item) => item.id === unit) : undefined);

/** Free text -> canonical unit ("Gr" -> "g", "su bardağı" -> "su bardağı"); unknown text is kept trimmed. */
export const normalizeUnit = (value: string | undefined | null): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = collapseSpaces(value).slice(0, 24);
  if (!text) return undefined;
  const folded = foldText(text);
  const match = UNIT_DEFS.find((unit) => unit.aliases.includes(folded) || foldText(unit.id) === folded);
  return match ? match.id : text;
};

// Longest aliases first so "su bardağı" wins over "su".
const UNIT_ALIASES = UNIT_DEFS.flatMap((unit) => unit.aliases.map((alias) => ({ alias, id: unit.id }))).sort((a, b) => b.alias.length - a.alias.length);

const matchUnitPrefix = (foldedText: string): { id: string; length: number } | null => {
  for (const { alias, id } of UNIT_ALIASES) {
    if (!foldedText.startsWith(alias)) continue;
    const next = foldedText.charAt(alias.length);
    // Whole word only ("gr domates" yes, "greyfurt" no). A dot alias may be followed by anything.
    if (next === '' || next === ' ' || alias.endsWith('.') || (next === '.' && alias.length <= 3)) {
      return { id, length: next === '.' && !alias.endsWith('.') ? alias.length + 1 : alias.length };
    }
  }
  return null;
};

// ---------- Quantities ----------

const WORD_NUMBERS: Record<string, number> = {
  yarim: 0.5,
  ceyrek: 0.25,
  bir: 1,
  iki: 2,
  uc: 3,
  dort: 4,
  bes: 5,
  alti: 6,
  yedi: 7,
  sekiz: 8,
  dokuz: 9,
  on: 10,
  birbucuk: 1.5,
};

const UNICODE_FRACTIONS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

// Order matters: fractions before plain numbers, so "1/2" is never read as "1".
const NUMBER_TOKEN = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d*[½¼¾⅓⅔⅛]|\d+(?:[.,]\d+)?)`;

/** "1,5" "1.5" "1/2" "1 1/2" "½" "1½" -> number; null when it is not a number. */
export const parseQuantity = (value: string): number | null => {
  const text = value.trim();
  if (!text) return null;
  const unicode = text.match(/^(\d*)\s*([½¼¾⅓⅔⅛])$/);
  if (unicode) return (unicode[1] ? Number(unicode[1]) : 0) + UNICODE_FRACTIONS[unicode[2]];
  const mixed = text.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) {
    const denominator = Number(mixed[3]);
    return denominator ? Number(mixed[1]) + Number(mixed[2]) / denominator : null;
  }
  const fraction = text.match(/^(\d+)\/(\d+)$/);
  if (fraction) {
    const denominator = Number(fraction[2]);
    return denominator ? Number(fraction[1]) / denominator : null;
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) return Number(text.replace(/\./g, '')); // "1.000" (Turkish thousands)
  if (/^\d+([.,]\d+)?$/.test(text)) return Number(text.replace(',', '.'));
  const word = WORD_NUMBERS[foldText(text)];
  return word !== undefined ? word : null;
};

const validQuantity = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_QUANTITY;

const FRACTION_TEXT: [number, string][] = [
  [0.25, '1/4'],
  [1 / 3, '1/3'],
  [0.5, '1/2'],
  [2 / 3, '2/3'],
  [0.75, '3/4'],
];

const formatDecimal = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  const [whole, fraction] = String(rounded).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return fraction ? `${grouped},${fraction}` : grouped;
};

/** 1.5 kg -> "1,5"; 1.5 su bardağı -> "1 1/2"; 250 g -> "250". */
export const formatQuantity = (value: number, unit?: string) => {
  if (!Number.isFinite(value)) return '';
  const def = unitDef(unit);
  const useFractions = !def || def.fraction;
  if (useFractions) {
    const whole = Math.floor(value + 1e-9);
    const rest = value - whole;
    if (rest < 0.01) return formatDecimal(whole, 0);
    const fraction = FRACTION_TEXT.find(([amount]) => Math.abs(rest - amount) < 0.01);
    if (fraction) return whole ? `${whole} ${fraction[1]}` : fraction[1];
  }
  return formatDecimal(value, value >= 100 ? 0 : 2);
};

/** Amount part of an entry: "2 kg", "2-3 adet", "" when there is no quantity. */
export const formatAmount = (entry: { quantity?: number; quantityMax?: number; unit?: string }) => {
  const parts: string[] = [];
  if (validQuantity(entry.quantity)) {
    let amount = formatQuantity(entry.quantity, entry.unit);
    if (validQuantity(entry.quantityMax) && entry.quantityMax > entry.quantity) amount += `-${formatQuantity(entry.quantityMax, entry.unit)}`;
    parts.push(amount);
  }
  if (entry.unit) parts.push(entry.unit);
  return parts.join(' ');
};

/** "2 kg domates", "domates" (note not included). */
export const formatEntryText = (entry: ShoppingEntry) => collapseSpaces(`${formatAmount(entry)} ${entry.name}`);

/** Rounds a scaled quantity to something readable (g/ml whole numbers, cups to quarters). */
export const roundQuantity = (value: number, unit?: string) => {
  if (!Number.isFinite(value) || value <= 0) return value;
  const def = unitDef(unit);
  if (def && def.family && def.factor === 1 && value >= 10) return value >= 100 ? Math.round(value / 5) * 5 : Math.round(value);
  if ((!def || def.fraction) && value >= 0.2) {
    const quarter = Math.round(value * 4) / 4;
    const third = Math.round(value * 3) / 3;
    return Math.abs(third - value) < Math.abs(quarter - value) - 1e-9 ? Math.round(third * 1000) / 1000 : quarter;
  }
  return Math.round(value * 100) / 100 || Math.round(value * 1000) / 1000;
};

// ---------- Parsing a typed line ----------

/**
 * Fast-add line -> entry. Understands "2 kg domates", "domates 2 kg", "1,5 lt süt", "2-3 adet limon",
 * "yarım kg peynir", "3 yumurta", "1 su bardağı un", "tuz (iyotlu)". Returns null when there is no name.
 */
export const parseEntryText = (input: string): ShoppingEntry | null => {
  let text = collapseSpaces(input.replace(/^[\s\-–•*·▪◦✓✔☐☑]+/, '').replace(/\t/g, ' '));
  if (!text) return null;

  let note: string | undefined;
  const noteMatch = text.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (noteMatch && noteMatch[1].trim()) {
    text = noteMatch[1].trim();
    note = noteMatch[2].trim() || undefined;
  }

  let quantity: number | undefined;
  let quantityMax: number | undefined;
  let unit: string | undefined;
  let name = text;

  const takeUnit = (rest: string) => {
    const unitMatch = matchUnitPrefix(foldText(rest));
    // Lengths match: foldText keeps one character per character.
    if (unitMatch && rest.slice(unitMatch.length).trim()) {
      return { unit: unitMatch.id, rest: rest.slice(unitMatch.length).trim() };
    }
    return { unit: undefined, rest };
  };

  const leading = text.match(new RegExp(`^(${NUMBER_TOKEN})(?:\\s*[-–]\\s*(${NUMBER_TOKEN}))?\\s*(?:x\\s+|×\\s*)?(.*)$`, 'i'));
  const leadingWord = text.match(/^(\S+)\s+(.+)$/);
  if (leading && leading[3].trim()) {
    const min = parseQuantity(leading[1]);
    const max = leading[2] ? parseQuantity(leading[2]) : null;
    if (min !== null) {
      quantity = min;
      if (max !== null && max > min) quantityMax = max;
      const unitPart = takeUnit(leading[3].trim());
      unit = unitPart.unit;
      name = unitPart.rest;
    }
  } else if (leadingWord && WORD_NUMBERS[foldText(leadingWord[1])] !== undefined) {
    // "yarım kg peynir", "iki paket makarna" — only with a unit, so "on numara yağ" stays a name.
    const unitPart = takeUnit(leadingWord[2]);
    if (unitPart.unit) {
      quantity = WORD_NUMBERS[foldText(leadingWord[1])];
      unit = unitPart.unit;
      name = unitPart.rest;
    }
  }

  if (quantity === undefined) {
    // Trailing amount: "domates 2 kg", "yumurta x10", "süt 2".
    const trailing = text.match(new RegExp(`^(.+?)\\s+(?:x\\s*)?(${NUMBER_TOKEN})(?:\\s*[-–]\\s*(${NUMBER_TOKEN}))?(?:\\s+(.+))?$`, 'i'));
    if (trailing) {
      const unitText = trailing[4] ? trailing[4].trim() : '';
      const unitMatch = unitText ? matchUnitPrefix(foldText(unitText)) : null;
      const unitIsWhole = unitMatch && unitMatch.length >= unitText.replace(/\.$/, '').length;
      const min = parseQuantity(trailing[2]);
      if (min !== null && (!unitText || unitIsWhole)) {
        quantity = min;
        const max = trailing[3] ? parseQuantity(trailing[3]) : null;
        if (max !== null && max > min) quantityMax = max;
        unit = unitMatch ? unitMatch.id : undefined;
        name = trailing[1].trim();
      }
    } else {
      const prefixed = text.match(/^x\s*(\d+)\s+(.+)$/i);
      if (prefixed) {
        quantity = Number(prefixed[1]);
        name = prefixed[2].trim();
      }
    }
  }

  name = collapseSpaces(name.replace(/^(?:x|×)\s+/i, '')).slice(0, MAX_NAME_LENGTH);
  if (!name) return null;
  const entry: ShoppingEntry = { name };
  if (quantity !== undefined && validQuantity(quantity)) {
    entry.quantity = quantity;
    if (quantityMax !== undefined && validQuantity(quantityMax)) entry.quantityMax = quantityMax;
  }
  if (unit && entry.quantity !== undefined) entry.unit = unit;
  else if (unit) entry.name = collapseSpaces(`${unit} ${name}`);
  if (note) entry.note = note.slice(0, MAX_NOTE_LENGTH);
  return entry;
};

/** Several lines (pasted text) -> entries; empty lines are skipped. */
export const parseEntryLines = (input: string) =>
  input
    .split(/\r?\n/)
    .map((line) => parseEntryText(line))
    .filter((entry): entry is ShoppingEntry => entry !== null);

// ---------- Groups ----------

// Folded keywords. Words of 4+ letters also match as a prefix ("domatesler"); shorter ones are listed
// with their common suffixed forms. Phrases are checked first, then the name's words from the last
// one backwards (Turkish compounds end in the head noun: "domates salçası" is a pantry item).
const GROUP_PHRASES: [string, ShoppingGroupId][] = [
  ['camasir suyu', 'cleaning'],
  ['bulasik', 'cleaning'],
  ['camasir', 'cleaning'],
  ['yumusatici', 'cleaning'],
  ['cop poseti', 'cleaning'],
  ['cop torbasi', 'cleaning'],
  ['kagit havlu', 'cleaning'],
  ['tuvalet kagidi', 'personal'],
  ['dis macunu', 'personal'],
  ['dis fircasi', 'personal'],
  ['islak mendil', 'personal'],
  ['maden suyu', 'drinks'],
  ['meyve suyu', 'drinks'],
  ['soda', 'drinks'],
  ['hindistan cevizi', 'pantry'],
  ['kuru uzum', 'snacks'],
  ['kuru kayisi', 'snacks'],
  ['kuru incir', 'snacks'],
  ['kuru fasulye', 'pantry'],
  ['taze fasulye', 'produce'],
  ['sivi yag', 'pantry'],
  ['zeytin yagi', 'pantry'],
  ['zeytinyagi', 'pantry'],
  ['tereyag', 'dairy'],
  ['krem peynir', 'dairy'],
  ['krem santi', 'dairy'],
  ['krema', 'dairy'],
  ['dondurma', 'frozen'],
  ['tavuk suyu', 'pantry'],
  ['et suyu', 'pantry'],
  ['kabartma tozu', 'pantry'],
  ['karbonat', 'pantry'],
  ['pul biber', 'pantry'],
  ['toz seker', 'pantry'],
  ['toz biber', 'pantry'],
  ['yesil mercimek', 'pantry'],
  ['kirmizi mercimek', 'pantry'],
];

const GROUP_KEYWORDS: Record<ShoppingGroupId, string[]> = {
  produce: [
    'domates', 'biber', 'salatalik', 'hiyar', 'patates', 'sogan', 'sarimsak', 'havuc', 'patlican', 'kabak', 'marul', 'roka', 'maydanoz',
    'dereotu', 'nane', 'tere', 'ispanak', 'pirasa', 'lahana', 'karnabahar', 'brokoli', 'kereviz', 'pancar', 'turp', 'bezelye', 'enginar',
    'bamya', 'mantar', 'misir', 'limon', 'portakal', 'mandalina', 'greyfurt', 'elma', 'armut', 'muz', 'cilek', 'kiraz', 'visne', 'uzum',
    'karpuz', 'kavun', 'seftali', 'kayisi', 'erik', 'incir', 'nar', 'ayva', 'kivi', 'ananas', 'avokado', 'zencefil', 'feslegen', 'semizotu',
    'rezene', 'salata', 'yesillik', 'meyve', 'sebze', 'taze', 'yaban mersini', 'bogurtlen', 'ahududu', 'hurma', 'mango', 'kuskonmaz',
    'tatli patates', 'kestane', 'fasulye',
  ],
  dairy: [
    'sut', 'sutu', 'peynir', 'yogurt', 'ayran', 'kefir', 'tereyagi', 'margarin', 'kaymak', 'labne', 'lor', 'cokelek', 'kasar', 'beyaz peynir',
    'yumurta', 'zeytin', 'bal', 'bali', 'recel', 'pekmez', 'tahin', 'helva', 'nutella', 'kahvaltilik', 'sucuk', 'salam', 'sosis', 'pastirma',
    'jambon', 'mozzarella', 'parmesan', 'kremasi', 'puding',
  ],
  meat: [
    'et', 'eti', 'etler', 'kiyma', 'kusbasi', 'antrikot', 'bonfile', 'pirzola', 'kuzu', 'dana', 'tavuk', 'pilic', 'hindi', 'but', 'baget',
    'kanat', 'gogus', 'ciger', 'kofte', 'balik', 'somon', 'levrek', 'cupra', 'hamsi', 'palamut', 'karides', 'midye', 'kalamar', 'ton baligi',
    'sardalya', 'ciger', 'biftek', 'schnitzel', 'kavurma',
  ],
  bakery: ['ekmek', 'ekmegi', 'lavas', 'yufka', 'simit', 'pogaca', 'pide', 'bazlama', 'tost ekmegi', 'galeta', 'grissini', 'kruvasan', 'borek', 'tortilla', 'hamburger ekmegi'],
  pantry: [
    'un', 'unu', 'seker', 'tuz', 'tuzu', 'pirinc', 'bulgur', 'makarna', 'eriste', 'sehriye', 'mercimek', 'nohut', 'barbunya', 'bakliyat',
    'yag', 'yagi', 'salca', 'salcasi', 'konserve', 'sos', 'sosu', 'ketcap', 'mayonez', 'hardal', 'sirke', 'baharat', 'karabiber', 'kimyon',
    'kekik', 'tarcin', 'pul', 'nane', 'irmik', 'nisasta', 'maya', 'vanilin', 'kakao', 'cikolata', 'bulyon', 'corba', 'kinoa', 'yulaf',
    'musli', 'gevrek', 'misir gevregi', 'ceviz', 'findik', 'badem', 'fistik', 'susam', 'cay', 'kahve', 'nescafe', 'lazanya', 'spagetti',
    'penne', 'noodle', 'zerdecal', 'sumak', 'defne', 'jelatin', 'pudra', 'galeta unu', 'tursu', 'tavuk bulyon',
  ],
  frozen: ['dondurulmus', 'donuk', 'buz', 'dondurma'],
  drinks: ['su', 'suyu', 'sular', 'kola', 'gazoz', 'soda', 'meyve suyu', 'limonata', 'ice tea', 'enerji', 'icecek', 'bira', 'sarap', 'salgam', 'boza', 'sira'],
  snacks: ['cips', 'cipsi', 'kraker', 'biskuvi', 'gofret', 'kek', 'kurabiye', 'cerez', 'kuruyemis', 'sakiz', 'sekerleme', 'lokum', 'bar', 'patlamis', 'jelibon'],
  cleaning: [
    'deterjan', 'deterjani', 'sabun', 'sabunu', 'yumusatici', 'cop', 'temizleyici', 'temizlik', 'kirec', 'sunger', 'bez', 'bezi', 'eldiven',
    'tuz ruhu', 'amonyak', 'cif', 'domestos', 'parlatici', 'tablet', 'pecete', 'pecetesi', 'havlu', 'alüminyum folyo', 'aluminyum folyo',
    'streç film', 'strec film', 'folyo', 'buzdolabi poseti', 'firin kagidi', 'mendil', 'kagit',
  ],
  personal: [
    'sampuan', 'sampuani', 'sac kremi', 'dus jeli', 'deodorant', 'parfum', 'krem', 'kremi', 'jilet', 'tiras', 'ped', 'tampon', 'bebek bezi',
    'pamuk', 'kulak cubugu', 'losyon', 'gunes kremi', 'dis ipi', 'agiz', 'vitamin', 'ilac', 'yara bandi',
  ],
  other: [],
};

const SHORT_KEYWORD_LENGTH = 3;

const keywordIndex: { keyword: string; group: ShoppingGroupId }[] = (Object.keys(GROUP_KEYWORDS) as ShoppingGroupId[]).flatMap((group) =>
  GROUP_KEYWORDS[group].map((keyword) => ({ keyword: foldText(keyword), group })),
);

const matchWord = (word: string): ShoppingGroupId | null => {
  for (const { keyword, group } of keywordIndex) {
    if (keyword.includes(' ')) continue;
    if (word === keyword) return group;
  }
  for (const { keyword, group } of keywordIndex) {
    if (keyword.includes(' ') || keyword.length <= SHORT_KEYWORD_LENGTH) continue;
    if (word.startsWith(keyword)) return group;
  }
  return null;
};

/** Best-guess aisle for a product name ("2 kg domates" -> produce). */
export const detectShoppingGroup = (name: string): ShoppingGroupId => {
  const folded = ` ${itemNameKey(name)} `;
  for (const [phrase, group] of GROUP_PHRASES) {
    if (folded.includes(` ${phrase}`)) return group;
  }
  for (const { keyword, group } of keywordIndex) {
    if (keyword.includes(' ') && folded.includes(` ${keyword} `)) return group;
  }
  const words = folded.trim().split(' ').filter(Boolean);
  for (let index = words.length - 1; index >= 0; index -= 1) {
    const group = matchWord(words[index]);
    if (group) return group;
  }
  return 'other';
};

export const itemGroup = (item: { name: string; group?: unknown }): ShoppingGroupId => (isShoppingGroupId(item.group) ? item.group : detectShoppingGroup(item.name));

/** Items grouped in aisle order (groups without items are left out). Order inside a group is kept. */
export const groupShoppingItems = <T extends { name: string; group?: unknown }>(items: T[]) => {
  const buckets = new Map<ShoppingGroupId, T[]>();
  items.forEach((item) => {
    const group = itemGroup(item);
    const bucket = buckets.get(group);
    if (bucket) bucket.push(item);
    else buckets.set(group, [item]);
  });
  return SHOPPING_GROUPS.filter((group) => buckets.has(group.id)).map((group) => ({ group: group.id, items: buckets.get(group.id) as T[] }));
};

// ---------- Normalizing stored data ----------

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const toTimestamp = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

const normalizeItem = (raw: unknown, index: number, listId: string): ShoppingItem | null => {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === 'string' ? collapseSpaces(raw.name) : '';
  if (!name) return null;
  const item: ShoppingItem & Record<string, unknown> = {
    ...raw,
    id: typeof raw.id === 'string' && raw.id ? raw.id : typeof raw.id === 'number' ? String(raw.id) : `${listId}-item-${index}`,
    name,
    checked: raw.checked === true,
    createdAt: toTimestamp(raw.createdAt, 0),
  };
  if (validQuantity(raw.quantity)) item.quantity = raw.quantity;
  else delete item.quantity;
  if (item.quantity !== undefined && validQuantity(raw.quantityMax) && raw.quantityMax > item.quantity) item.quantityMax = raw.quantityMax;
  else delete item.quantityMax;
  const unit = typeof raw.unit === 'string' ? collapseSpaces(raw.unit) : '';
  if (unit) item.unit = unit;
  else delete item.unit;
  const note = typeof raw.note === 'string' ? raw.note.trim() : '';
  if (note) item.note = note;
  else delete item.note;
  // `group` is kept even when unknown (another app version); itemGroup() falls back to detection.
  return item;
};

/** Stored value -> lists. Anything that is not a list object is ignored; unknown fields are kept. */
export const normalizeShoppingLists = (raw: unknown): ShoppingList[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const lists: ShoppingList[] = [];
  raw.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    let id = typeof entry.id === 'string' && entry.id ? entry.id : typeof entry.id === 'number' ? String(entry.id) : `list-${index}`;
    if (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    const itemIds = new Set<string>();
    const items = (Array.isArray(entry.items) ? entry.items : [])
      .map((item, itemIndex) => normalizeItem(item, itemIndex, id))
      .filter((item): item is ShoppingItem => item !== null)
      .map((item, itemIndex) => {
        if (!itemIds.has(item.id)) {
          itemIds.add(item.id);
          return item;
        }
        const unique = { ...item, id: `${item.id}-${itemIndex}` };
        itemIds.add(unique.id);
        return unique;
      });
    const name = typeof entry.name === 'string' && entry.name.trim() ? collapseSpaces(entry.name) : 'Liste';
    lists.push({ ...entry, id, name, items, createdAt: toTimestamp(entry.createdAt, 0) } as ShoppingList);
  });
  return lists;
};

// ---------- Editing ----------

export const createShoppingList = (name: string, now = Date.now()): ShoppingList => ({
  id: createShoppingId('list'),
  name: collapseSpaces(name).slice(0, MAX_LIST_NAME_LENGTH) || 'Liste',
  items: [],
  createdAt: now,
  updatedAt: now,
});

export const createShoppingItem = (entry: ShoppingEntry, now = Date.now()): ShoppingItem => {
  const item: ShoppingItem = { id: createShoppingId('item'), name: collapseSpaces(entry.name).slice(0, MAX_NAME_LENGTH), checked: false, createdAt: now };
  if (validQuantity(entry.quantity)) {
    item.quantity = entry.quantity;
    if (validQuantity(entry.quantityMax) && entry.quantityMax > entry.quantity) item.quantityMax = entry.quantityMax;
  }
  const unit = normalizeUnit(entry.unit);
  if (unit) item.unit = unit;
  const note = entry.note ? entry.note.trim().slice(0, MAX_NOTE_LENGTH) : '';
  if (note) item.note = note;
  return item;
};

const roundSum = (value: number) => Math.round(value * 1000) / 1000;

/** Adds `entry`'s amount to `item` (same unit, or g/kg and ml/lt). Null when the amounts cannot be added. */
const sumAmounts = (item: ShoppingItem, entry: ShoppingEntry): Pick<ShoppingItem, 'quantity' | 'quantityMax' | 'unit'> | null => {
  if (!validQuantity(entry.quantity)) return { quantity: item.quantity, quantityMax: item.quantityMax, unit: item.unit };
  if (!validQuantity(item.quantity)) return { quantity: entry.quantity, quantityMax: entry.quantityMax, unit: normalizeUnit(entry.unit) };
  const itemUnit = item.unit;
  const entryUnit = normalizeUnit(entry.unit);
  let factor = 1;
  if ((itemUnit || '') !== (entryUnit || '')) {
    const a = unitDef(itemUnit);
    const b = unitDef(entryUnit);
    const sameAsCount = (unit: string | undefined) => !unit || unit === 'adet';
    if (sameAsCount(itemUnit) && sameAsCount(entryUnit)) factor = 1;
    else if (a && b && a.family && a.family === b.family && a.factor && b.factor) factor = b.factor / a.factor;
    else return null;
  }
  const quantity = roundSum(item.quantity + entry.quantity * factor);
  const hasRange = validQuantity(item.quantityMax) || validQuantity(entry.quantityMax);
  const quantityMax = hasRange ? roundSum((item.quantityMax ?? item.quantity) + (entry.quantityMax ?? entry.quantity) * factor) : undefined;
  if (quantity > MAX_QUANTITY) return null;
  return { quantity, quantityMax: quantityMax !== undefined && quantityMax > quantity ? quantityMax : undefined, unit: itemUnit || entryUnit };
};

const applyAmounts = (item: ShoppingItem, amounts: Pick<ShoppingItem, 'quantity' | 'quantityMax' | 'unit'>): ShoppingItem => {
  const next: ShoppingItem = { ...item };
  if (validQuantity(amounts.quantity)) next.quantity = amounts.quantity;
  else delete next.quantity;
  if (next.quantity !== undefined && validQuantity(amounts.quantityMax)) next.quantityMax = amounts.quantityMax;
  else delete next.quantityMax;
  if (amounts.unit && next.quantity !== undefined) next.unit = amounts.unit;
  else if (!amounts.unit) delete next.unit;
  return next;
};

export type AddEntriesResult = {
  list: ShoppingList;
  added: number;
  merged: number;
  /** Names that were added or merged, in order. */
  names: string[];
};

/**
 * Adds entries to a list, merging with an item of the same name. An unchecked match gets the amounts
 * summed (or the extra amount noted when units differ); a checked (already bought) match is un-checked
 * and takes the new amount.
 */
export const addEntriesToList = (list: ShoppingList, entries: ShoppingEntry[], now = Date.now()): AddEntriesResult => {
  const items = [...list.items];
  let added = 0;
  let merged = 0;
  const names: string[] = [];
  entries.forEach((entry) => {
    const name = collapseSpaces(entry.name || '').slice(0, MAX_NAME_LENGTH);
    if (!name) return;
    const key = itemNameKey(name);
    const unchecked = items.findIndex((item) => !item.checked && itemNameKey(item.name) === key);
    const checked = unchecked < 0 ? items.findIndex((item) => item.checked && itemNameKey(item.name) === key) : -1;
    names.push(name);
    if (unchecked >= 0) {
      const current = items[unchecked];
      const amounts = sumAmounts(current, entry);
      const next = amounts ? applyAmounts(current, amounts) : { ...current };
      if (!amounts) {
        const extra = formatAmount({ quantity: entry.quantity, quantityMax: entry.quantityMax, unit: normalizeUnit(entry.unit) });
        next.note = collapseSpaces(`${current.note ? `${current.note} · ` : ''}+ ${extra}`).slice(0, MAX_NOTE_LENGTH);
      }
      if (entry.note && !(next.note || '').includes(entry.note.trim())) {
        next.note = collapseSpaces(`${next.note ? `${next.note} · ` : ''}${entry.note.trim()}`).slice(0, MAX_NOTE_LENGTH);
      }
      items[unchecked] = next;
      merged += 1;
      return;
    }
    if (checked >= 0) {
      const current = items[checked];
      const fresh = createShoppingItem({ ...entry, name }, now);
      const next: ShoppingItem = applyAmounts({ ...current, checked: false }, { quantity: fresh.quantity, quantityMax: fresh.quantityMax, unit: fresh.unit });
      if (fresh.note) next.note = fresh.note;
      else delete next.note;
      items[checked] = next;
      merged += 1;
      return;
    }
    items.push(createShoppingItem({ ...entry, name }, now));
    added += 1;
  });
  if (!added && !merged) return { list, added, merged, names };
  return { list: { ...list, items, updatedAt: now }, added, merged, names };
};

// ---------- Share text ----------

/** Text of one item for sharing: "2 kg domates (olgun olsun)". */
export const formatItemLine = (item: ShoppingItem) => `${formatEntryText(item)}${item.note ? ` (${item.note})` : ''}`;

/**
 * WhatsApp-friendly text of the unchecked items: bold title, groups as bold headings (left out when
 * everything is in one group), "- 2 kg domates" lines.
 */
export const buildShareText = (list: ShoppingList, english = false) => {
  const pending = list.items.filter((item) => !item.checked);
  const count = pending.length;
  const title = `🛒 *${list.name}*${count ? ` (${count} ${english ? (count === 1 ? 'item' : 'items') : 'ürün'})` : ''}`;
  if (!count) return `${title}\n${english ? 'Nothing left to buy.' : 'Alınacak bir şey kalmadı.'}`;
  const groups = groupShoppingItems(pending);
  const lines: string[] = [title];
  if (groups.length === 1) {
    lines.push('');
    pending.forEach((item) => lines.push(`- ${formatItemLine(item)}`));
  } else {
    groups.forEach((group) => {
      lines.push('', `*${shoppingGroupLabel(group.group, english)}*`);
      group.items.forEach((item) => lines.push(`- ${formatItemLine(item)}`));
    });
  }
  return lines.join('\n');
};

export const countPending = (list: ShoppingList) => list.items.reduce((sum, item) => sum + (item.checked ? 0 : 1), 0);

/** A list name that does not clash with existing ones ("Market", "Market 2"). */
export const uniqueListName = (lists: ShoppingList[], base: string) => {
  const name = collapseSpaces(base).slice(0, MAX_LIST_NAME_LENGTH) || 'Liste';
  const taken = new Set(lists.map((list) => itemNameKey(list.name)));
  if (!taken.has(itemNameKey(name))) return name;
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${name.slice(0, MAX_LIST_NAME_LENGTH - 3)} ${index}`;
    if (!taken.has(itemNameKey(candidate))) return candidate;
  }
  return name;
};
