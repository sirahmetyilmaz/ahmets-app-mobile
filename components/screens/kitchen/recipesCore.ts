// Tarif defteri: model, normalizing, search and scaling helpers.
// Pure logic, no imports. Byte-identical copies: ahmet-web src/pages/kitchen/recipesCore.ts and
// recto components/screens/kitchen/recipesCore.ts — edit both together.
// Quantity parsing/formatting lives in shoppingCore.ts; functions here that need it take it as a parameter.
//
// Storage '@Recipes:items' (synced) = Recipe[]:
//   { id, title, category, servings?, prepMinutes?, cookMinutes?, ingredients: RecipeIngredient[],
//     steps: string[], tags: string[], favorite, notes?, imageUrl?, sourceUrl?, createdAt, updatedAt }
//   RecipeIngredient = { id, name, quantity?, quantityMax?, unit?, note?, heading? }
//   (heading: a section line such as "Hamuru için:", never scaled or added to a shopping list)
// Unknown fields are kept. URLs are stored as typed but only used when they pass isSafeHttpsUrl.

export const RECIPES_KEY = '@Recipes:items';

export type RecipeCategory = 'soup' | 'main' | 'dessert' | 'breakfast' | 'drink' | 'other';

export const RECIPE_CATEGORIES: { id: RecipeCategory; label: string; labelEn: string }[] = [
  { id: 'soup', label: 'Çorba', labelEn: 'Soup' },
  { id: 'main', label: 'Ana yemek', labelEn: 'Main dish' },
  { id: 'dessert', label: 'Tatlı', labelEn: 'Dessert' },
  { id: 'breakfast', label: 'Kahvaltı', labelEn: 'Breakfast' },
  { id: 'drink', label: 'İçecek', labelEn: 'Drink' },
  { id: 'other', label: 'Diğer', labelEn: 'Other' },
];

export type RecipeIngredient = {
  id: string;
  name: string;
  quantity?: number;
  quantityMax?: number;
  unit?: string;
  note?: string;
  heading?: boolean;
};

export type Recipe = {
  id: string;
  title: string;
  /** A RecipeCategory id; an unknown value (other app version) is kept and shown as "Diğer". */
  category: string;
  servings?: number;
  prepMinutes?: number;
  cookMinutes?: number;
  ingredients: RecipeIngredient[];
  steps: string[];
  tags: string[];
  favorite: boolean;
  notes?: string;
  imageUrl?: string;
  sourceUrl?: string;
  createdAt: number;
  updatedAt: number;
};

/** Parsed ingredient line, as returned by shoppingCore.parseEntryText. */
export type IngredientEntry = { name: string; quantity?: number; quantityMax?: number; unit?: string; note?: string };

export const MAX_TITLE_LENGTH = 120;
export const MAX_SERVINGS = 100;
export const MAX_MINUTES = 10000;
export const MAX_URL_LENGTH = 2000;
export const MAX_TAGS = 12;
export const MAX_TAG_LENGTH = 30;

export const isRecipeCategory = (value: unknown): value is RecipeCategory => typeof value === 'string' && RECIPE_CATEGORIES.some((item) => item.id === value);

export const recipeCategoryOf = (recipe: { category?: unknown }): RecipeCategory => (isRecipeCategory(recipe.category) ? recipe.category : 'other');

export const recipeCategoryLabel = (id: RecipeCategory, english = false) => {
  const category = RECIPE_CATEGORIES.find((item) => item.id === id) || RECIPE_CATEGORIES[RECIPE_CATEGORIES.length - 1];
  return english ? category.labelEn : category.label;
};

let idCounter = 0;
export const createRecipeId = (prefix = 'rcp') => {
  idCounter = (idCounter + 1) % 1000;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}${idCounter.toString(36)}`;
};

const collapseSpaces = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Lowercase (Turkish aware without Intl) and strip diacritics. */
export const foldRecipeText = (value: string) =>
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
    .replace(/[ûù]/g, 'u');

// ---------- URLs ----------

/**
 * Only plain https links with a real host are used (images, "Kaynağı aç"). No credentials, spaces,
 * control characters or other schemes (javascript:, data:, http:).
 */
export const isSafeHttpsUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url || url.length > MAX_URL_LENGTH) return false;
  if (/[\s<>"'`\\]/.test(url)) return false;
  for (let index = 0; index < url.length; index += 1) {
    const code = url.charCodeAt(index);
    if (code < 32 || code === 127) return false;
  }
  const match = url.match(/^https:\/\/([^/?#]+)(?:[/?#].*)?$/i);
  if (!match) return false;
  const host = match[1];
  if (host.includes('@')) return false;
  const hostname = host.replace(/:\d{1,5}$/, '');
  if (!/^[a-z0-9¡-￿]([a-z0-9¡-￿-]*[a-z0-9¡-￿])?(\.[a-z0-9¡-￿]([a-z0-9¡-￿-]*[a-z0-9¡-￿])?)+$/i.test(hostname)) return false;
  return true;
};

/** Typed link -> stored value: "" when empty; "www.x.com/..." gets https://. Invalid text is returned as typed. */
export const tidyUrlInput = (value: string) => {
  const url = value.trim();
  if (!url) return '';
  if (/^www\./i.test(url)) return `https://${url}`;
  return url;
};

/** Host shown next to a link ("www.nefisyemektarifleri.com" -> "nefisyemektarifleri.com"). */
export const urlHost = (value: string) => {
  const match = value.trim().match(/^https?:\/\/([^/?#:]+)/i);
  return match ? match[1].replace(/^www\./i, '').toLowerCase() : '';
};

// ---------- Normalizing ----------

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const positiveNumber = (value: unknown, max: number) => (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max ? value : undefined);

const toTimestamp = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

const normalizeIngredient = (raw: unknown, index: number, recipeId: string): RecipeIngredient | null => {
  if (typeof raw === 'string') {
    const name = collapseSpaces(raw);
    return name ? { id: `${recipeId}-ing-${index}`, name } : null;
  }
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === 'string' ? collapseSpaces(raw.name) : '';
  if (!name) return null;
  const ingredient: RecipeIngredient & Record<string, unknown> = {
    ...raw,
    id: typeof raw.id === 'string' && raw.id ? raw.id : `${recipeId}-ing-${index}`,
    name,
  };
  const quantity = positiveNumber(raw.quantity, 100000);
  if (quantity !== undefined) ingredient.quantity = quantity;
  else delete ingredient.quantity;
  const quantityMax = quantity !== undefined ? positiveNumber(raw.quantityMax, 100000) : undefined;
  if (quantityMax !== undefined && quantity !== undefined && quantityMax > quantity) ingredient.quantityMax = quantityMax;
  else delete ingredient.quantityMax;
  if (typeof raw.unit === 'string' && raw.unit.trim()) ingredient.unit = collapseSpaces(raw.unit);
  else delete ingredient.unit;
  if (typeof raw.note === 'string' && raw.note.trim()) ingredient.note = raw.note.trim();
  else delete ingredient.note;
  if (raw.heading === true) ingredient.heading = true;
  else delete ingredient.heading;
  return ingredient;
};

/** Stored value -> recipes. Non-object entries are ignored; unknown fields are kept. */
export const normalizeRecipes = (raw: unknown): Recipe[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const recipes: Recipe[] = [];
  raw.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    let id = typeof entry.id === 'string' && entry.id ? entry.id : typeof entry.id === 'number' ? String(entry.id) : `recipe-${index}`;
    if (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    const ingredientIds = new Set<string>();
    const ingredients = (Array.isArray(entry.ingredients) ? entry.ingredients : [])
      .map((item, itemIndex) => normalizeIngredient(item, itemIndex, id))
      .filter((item): item is RecipeIngredient => item !== null)
      .map((item, itemIndex) => {
        if (!ingredientIds.has(item.id)) {
          ingredientIds.add(item.id);
          return item;
        }
        const unique = { ...item, id: `${item.id}-${itemIndex}` };
        ingredientIds.add(unique.id);
        return unique;
      });
    const steps = (Array.isArray(entry.steps) ? entry.steps : [])
      .map((step) => (typeof step === 'string' ? step.trim() : isRecord(step) && typeof step.text === 'string' ? step.text.trim() : ''))
      .filter(Boolean);
    const tags = (Array.isArray(entry.tags) ? entry.tags : []).filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim())).map((tag) => collapseSpaces(tag));
    const recipe: Recipe & Record<string, unknown> = {
      ...entry,
      id,
      title: typeof entry.title === 'string' && entry.title.trim() ? collapseSpaces(entry.title) : 'Adsız tarif',
      category: typeof entry.category === 'string' && entry.category ? entry.category : 'other',
      ingredients,
      steps,
      tags,
      favorite: entry.favorite === true,
      createdAt: toTimestamp(entry.createdAt, 0),
      updatedAt: toTimestamp(entry.updatedAt, toTimestamp(entry.createdAt, 0)),
    };
    const servings = positiveNumber(entry.servings, MAX_SERVINGS);
    if (servings !== undefined) recipe.servings = servings;
    else delete recipe.servings;
    const prep = typeof entry.prepMinutes === 'number' && entry.prepMinutes >= 0 ? positiveNumber(entry.prepMinutes, MAX_MINUTES) : undefined;
    if (prep !== undefined) recipe.prepMinutes = prep;
    else delete recipe.prepMinutes;
    const cook = typeof entry.cookMinutes === 'number' && entry.cookMinutes >= 0 ? positiveNumber(entry.cookMinutes, MAX_MINUTES) : undefined;
    if (cook !== undefined) recipe.cookMinutes = cook;
    else delete recipe.cookMinutes;
    if (typeof entry.notes === 'string' && entry.notes.trim()) recipe.notes = entry.notes;
    else delete recipe.notes;
    if (typeof entry.imageUrl === 'string' && entry.imageUrl.trim()) recipe.imageUrl = entry.imageUrl.trim();
    else delete recipe.imageUrl;
    if (typeof entry.sourceUrl === 'string' && entry.sourceUrl.trim()) recipe.sourceUrl = entry.sourceUrl.trim();
    else delete recipe.sourceUrl;
    recipes.push(recipe);
  });
  return recipes;
};

// ---------- Text <-> structure (edit form) ----------

/** "Hamuru için:" style section line. */
export const isHeadingLine = (line: string) => {
  const text = line.trim();
  return text.length > 1 && text.length <= 60 && text.endsWith(':') && !/^\d/.test(text);
};

/**
 * Free-text ingredient lines -> ingredients. `parseLine` is shoppingCore.parseEntryText. Existing ids
 * are reused for unchanged names so edits keep identity.
 */
export const parseIngredientLines = (text: string, parseLine: (line: string) => IngredientEntry | null, previous: RecipeIngredient[] = []): RecipeIngredient[] => {
  const pool = new Map<string, string[]>();
  previous.forEach((item) => {
    const key = foldRecipeText(item.name);
    pool.set(key, [...(pool.get(key) || []), item.id]);
  });
  const used = new Set<string>();
  const takeId = (name: string) => {
    const ids = pool.get(foldRecipeText(name)) || [];
    const id = ids.find((candidate) => !used.has(candidate));
    const result = id || createRecipeId('ing');
    used.add(result);
    return result;
  };
  const result: RecipeIngredient[] = [];
  text.split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    if (isHeadingLine(line)) {
      const name = collapseSpaces(line.trim().replace(/:+$/, '')).slice(0, MAX_TITLE_LENGTH);
      if (name) result.push({ id: takeId(name), name, heading: true });
      return;
    }
    const entry = parseLine(line);
    if (!entry) return;
    const ingredient: RecipeIngredient = { id: takeId(entry.name), name: entry.name };
    if (entry.quantity !== undefined) ingredient.quantity = entry.quantity;
    if (entry.quantityMax !== undefined) ingredient.quantityMax = entry.quantityMax;
    if (entry.unit) ingredient.unit = entry.unit;
    if (entry.note) ingredient.note = entry.note;
    result.push(ingredient);
  });
  return result;
};

/** Ingredients -> editable text. `formatLine` is shoppingCore.formatEntryText. */
export const ingredientsToText = (ingredients: RecipeIngredient[], formatLine: (entry: IngredientEntry) => string) =>
  ingredients.map((item) => (item.heading ? `${item.name}:` : `${formatLine(item)}${item.note ? ` (${item.note})` : ''}`)).join('\n');

/**
 * Steps text -> steps. One step per line (or per paragraph when the text uses blank lines between
 * multi-line steps). Leading numbering ("1.", "2)", "-") is removed.
 */
export const parseStepsText = (text: string): string[] => {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const blocks = /\n\s*\n/.test(normalized) ? normalized.split(/\n\s*\n/).map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean).join(' ')) : normalized.split('\n');
  return blocks
    .map((step) => step.trim().replace(/^(?:\d{1,2}\s*[.)\-–:]\s*|[-–•*]\s+|adım\s*\d+\s*[.):-]?\s*)/i, '').trim())
    .filter(Boolean);
};

export const stepsToText = (steps: string[]) => steps.join('\n');

/** "kolay, hızlı #vegan" -> ["kolay", "hızlı", "vegan"] (deduplicated, case-insensitive). */
export const parseTagsText = (text: string): string[] => {
  const seen = new Set<string>();
  const tags: string[] = [];
  text.split(/[,#\n]+/).forEach((part) => {
    const tag = collapseSpaces(part).slice(0, MAX_TAG_LENGTH);
    const key = foldRecipeText(tag);
    if (!tag || seen.has(key) || tags.length >= MAX_TAGS) return;
    seen.add(key);
    tags.push(tag);
  });
  return tags;
};

// ---------- Display ----------

export const totalMinutes = (recipe: { prepMinutes?: number; cookMinutes?: number }) => (recipe.prepMinutes || 0) + (recipe.cookMinutes || 0);

/** 75 -> "1 sa 15 dk", 40 -> "40 dk". */
export const formatMinutes = (minutes: number, english = false) => {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  const h = english ? 'h' : 'sa';
  const m = english ? 'min' : 'dk';
  if (!hours) return `${rest} ${m}`;
  return rest ? `${hours} ${h} ${rest} ${m}` : `${hours} ${h}`;
};

/** Whole-number text field -> value (undefined when empty / invalid / out of range). */
export const parseWholeNumber = (text: string, max: number) => {
  const trimmed = text.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value > 0 && value <= max ? value : undefined;
};

// ---------- Search / filter ----------

export type RecipeSort = 'recent' | 'title' | 'quick';

export type RecipeFilter = {
  query?: string;
  category?: RecipeCategory | 'all';
  favoritesOnly?: boolean;
  sort?: RecipeSort;
};

const recipeSearchText = (recipe: Recipe) =>
  foldRecipeText([recipe.title, ...recipe.tags, ...recipe.ingredients.map((item) => item.name), recipe.notes || ''].join(' \u0001 '));

/** Every word of the query must appear in the title, tags, ingredients or notes. */
export const recipeMatchesQuery = (recipe: Recipe, query: string) => {
  const words = foldRecipeText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = recipeSearchText(recipe);
  return words.every((word) => haystack.includes(word));
};

export const filterRecipes = (recipes: Recipe[], filter: RecipeFilter) => {
  const category = filter.category && filter.category !== 'all' ? filter.category : null;
  const list = recipes.filter(
    (recipe) => (!category || recipeCategoryOf(recipe) === category) && (!filter.favoritesOnly || recipe.favorite) && recipeMatchesQuery(recipe, filter.query || ''),
  );
  const sort = filter.sort || 'recent';
  const byTitle = (a: Recipe, b: Recipe) => foldRecipeText(a.title).localeCompare(foldRecipeText(b.title));
  return [...list].sort((a, b) => {
    if (sort === 'title') return byTitle(a, b);
    if (sort === 'quick') {
      const ta = totalMinutes(a) || Number.MAX_SAFE_INTEGER;
      const tb = totalMinutes(b) || Number.MAX_SAFE_INTEGER;
      return ta - tb || byTitle(a, b);
    }
    return b.updatedAt - a.updatedAt || byTitle(a, b);
  });
};

export const countByCategory = (recipes: Recipe[]) => {
  const counts: Record<RecipeCategory, number> = { soup: 0, main: 0, dessert: 0, breakfast: 0, drink: 0, other: 0 };
  recipes.forEach((recipe) => {
    counts[recipeCategoryOf(recipe)] += 1;
  });
  return counts;
};

// ---------- Scaling ----------

export const SCALE_PRESETS = [0.5, 1, 1.5, 2, 3];

/** Ingredients for `factor` × the recipe. `round` is shoppingCore.roundQuantity. Headings are untouched. */
export const scaleIngredients = (ingredients: RecipeIngredient[], factor: number, round: (value: number, unit?: string) => number): RecipeIngredient[] => {
  if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return ingredients;
  return ingredients.map((item) => {
    if (item.heading || item.quantity === undefined) return item;
    const scaled: RecipeIngredient = { ...item, quantity: round(item.quantity * factor, item.unit) };
    if (item.quantityMax !== undefined) {
      const max = round(item.quantityMax * factor, item.unit);
      if (max > (scaled.quantity as number)) scaled.quantityMax = max;
      else delete scaled.quantityMax;
    }
    return scaled;
  });
};

/** Scale factor text: 0.5 -> "×0,5". */
export const formatFactor = (factor: number) => `×${String(Math.round(factor * 100) / 100).replace('.', ',')}`;

/** Ingredients that can go to a shopping list (no section headings). */
export const shoppableIngredients = (ingredients: RecipeIngredient[]) => ingredients.filter((item) => !item.heading);
