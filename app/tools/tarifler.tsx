import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import { addEntriesToStoredShoppingList, readStoredArray, SHOPPING_STORAGE_KEY, useStoredArrayGuard } from '@/components/screens/kitchen/kitchenStorage';
import {
  MAX_MINUTES,
  MAX_SERVINGS,
  MAX_TITLE_LENGTH,
  RECIPES_KEY,
  RECIPE_CATEGORIES,
  SCALE_PRESETS,
  countByCategory,
  createRecipeId,
  filterRecipes,
  formatFactor,
  formatMinutes,
  ingredientsToText,
  isRecipeCategory,
  isSafeHttpsUrl,
  normalizeRecipes,
  parseIngredientLines,
  parseStepsText,
  parseTagsText,
  parseWholeNumber,
  recipeCategoryLabel,
  recipeCategoryOf,
  scaleIngredients,
  shoppableIngredients,
  stepsToText,
  tidyUrlInput,
  totalMinutes,
  urlHost,
  type Recipe,
  type RecipeCategory,
  type RecipeIngredient,
  type RecipeSort,
} from '@/components/screens/kitchen/recipesCore';
import { formatAmount, formatEntryText, normalizeShoppingLists, parseEntryText, roundQuantity, type ShoppingList } from '@/components/screens/kitchen/shoppingCore';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import type { StorageKey } from '@/utils/storage';

// Synced with the web app ('/tarifler'): '@Recipes:items' = Recipe[] — see kitchen/recipesCore.ts.
// "Malzemeleri alışveriş listesine ekle" edits '@Shopping:lists' via kitchenStorage (read → append → write).

type Tx = (tr: string, en: string) => string;

const RECIPES_STORAGE_KEY = RECIPES_KEY as StorageKey;

const recipeMeta = (recipe: Recipe, tx: Tx, english: boolean) => {
  const parts = [recipeCategoryLabel(recipeCategoryOf(recipe), english)];
  const minutes = totalMinutes(recipe);
  if (minutes) parts.push(formatMinutes(minutes, english));
  if (recipe.servings) parts.push(tx(`${recipe.servings} kişilik`, `serves ${recipe.servings}`));
  return parts.join(' · ');
};

export default function TariflerScreen() {
  const { tx, language } = useLanguage();
  const english = language === 'en';
  const { showSnackbar } = useSnackbar();
  const store = usePersistentJson(RECIPES_STORAGE_KEY, normalizeRecipes);
  const guard = useStoredArrayGuard(RECIPES_STORAGE_KEY);
  const canEdit = store.hydrated && guard.checked && !guard.unreadable;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const recipes = store.value;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<RecipeCategory | 'all'>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sort, setSort] = useState<RecipeSort>('recent');
  const [viewId, setViewId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ recipe: Recipe | null } | null>(null);
  const [shopping, setShopping] = useState<{ recipe: Recipe; factor: number } | null>(null);

  const update = (producer: (current: Recipe[]) => Recipe[]) => {
    if (!canEditRef.current) return;
    store.update(producer);
  };

  const counts = useMemo(() => countByCategory(recipes), [recipes]);
  const favoriteCount = useMemo(() => recipes.filter((recipe) => recipe.favorite).length, [recipes]);
  const visible = useMemo(() => filterRecipes(recipes, { query, category, favoritesOnly, sort }), [recipes, query, category, favoritesOnly, sort]);
  const viewed = viewId ? recipes.find((recipe) => recipe.id === viewId) || null : null;

  const saveRecipe = (recipe: Recipe, isNew: boolean) => {
    update((current) => (current.some((item) => item.id === recipe.id) ? current.map((item) => (item.id === recipe.id ? recipe : item)) : [recipe, ...current]));
    setEditing(null);
    setViewId(recipe.id);
    haptic('success');
    showSnackbar({ message: isNew ? tx(`“${recipe.title}” eklendi.`, `“${recipe.title}” added.`) : tx('Tarif güncellendi.', 'Recipe updated.'), tone: 'success' });
  };

  const toggleFavorite = (id: string) => {
    haptic('selection');
    update((current) => current.map((item) => (item.id === id ? { ...item, favorite: !item.favorite } : item)));
  };

  const deleteRecipe = (recipe: Recipe) => {
    const index = recipes.findIndex((item) => item.id === recipe.id);
    if (index < 0 || !canEdit) return;
    update((current) => current.filter((item) => item.id !== recipe.id));
    setViewId(null);
    showSnackbar({
      message: tx(`“${recipe.title}” silindi.`, `“${recipe.title}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => update((current) => (current.some((item) => item.id === recipe.id) ? current : [...current.slice(0, index), recipe, ...current.slice(index)])),
      },
    });
  };

  const confirmDelete = (recipe: Recipe) => {
    Alert.alert(tx('Tarif silinsin mi?', 'Delete recipe?'), tx(`“${recipe.title}” silinecek. Hemen ardından “Geri al” ile geri alabilirsin.`, `“${recipe.title}” will be deleted. You can undo right after.`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteRecipe(recipe) },
    ]);
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Tarifler', 'Recipes')} icon="restaurant-outline" subtitle={tx('Tarif defterin; malzemeleri tek dokunuşla listene ekle.', 'Your recipe book; send ingredients to your shopping list.')} />

        {guard.unreadable ? (
          <Note tone="bad">{tx('Kayıtlı tarifler okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved recipes could not be read. To protect your data nothing is saved; wait for sync or restore from Backups.')}</Note>
        ) : null}

        <FinanceSection
          title={tx('Tarif defteri', 'Recipe book')}
          icon="book-outline"
          actions={<SmallButton label={tx('Tarif ekle', 'Add')} icon="add" onPress={() => setEditing({ recipe: null })} disabled={!canEdit} />}
        >
          {recipes.length ? (
            <>
              <AppInput value={query} onChangeText={setQuery} placeholder={tx('Tarif, malzeme ya da etiket ara', 'Search recipes, ingredients, tags')} accessibilityLabel={tx('Tariflerde ara', 'Search recipes')} returnKeyType="search" />
              <ChipRow>
                <Chip label={`${tx('Tümü', 'All')} · ${recipes.length}`} active={category === 'all'} onPress={() => setCategory('all')} />
                {RECIPE_CATEGORIES.filter((item) => counts[item.id] > 0 || category === item.id).map((item) => (
                  <Chip key={item.id} label={`${english ? item.labelEn : item.label} · ${counts[item.id]}`} active={category === item.id} onPress={() => setCategory(item.id)} />
                ))}
                <Chip label={`★ ${tx('Favoriler', 'Favourites')} · ${favoriteCount}`} active={favoritesOnly} onPress={() => setFavoritesOnly((value) => !value)} />
              </ChipRow>
              <ChipRow>
                <Chip label={tx('Son düzenlenen', 'Recent')} active={sort === 'recent'} onPress={() => setSort('recent')} />
                <Chip label={tx('Ada göre', 'By name')} active={sort === 'title'} onPress={() => setSort('title')} />
                <Chip label={tx('En hızlı', 'Quickest')} active={sort === 'quick'} onPress={() => setSort('quick')} />
              </ChipRow>
            </>
          ) : null}

          {store.hydrated && recipes.length === 0 ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Tarif defterin boş', 'Your recipe book is empty')}</FText>
              <FText style={fStyles.emptyText}>{tx('Sevdiğin tarifleri malzemeleri ve adımlarıyla kaydet. Porsiyonu büyütüp küçültebilir, malzemeleri alışveriş listene ekleyebilirsin.', 'Save recipes with ingredients and steps; scale servings and send ingredients to your shopping list.')}</FText>
              <AppButton title={tx('İlk tarifi ekle', 'Add the first recipe')} onPress={() => setEditing({ recipe: null })} disabled={!canEdit} leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />} />
            </View>
          ) : recipes.length && visible.length === 0 ? (
            <View style={styles.empty}>
              <FText style={fStyles.emptyText}>{tx('Aramana uygun tarif yok.', 'No recipes match.')}</FText>
              <SmallButton label={tx('Filtreleri temizle', 'Clear filters')} icon="close" onPress={() => { setQuery(''); setCategory('all'); setFavoritesOnly(false); }} />
            </View>
          ) : (
            visible.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} tx={tx} english={english} disabled={!canEdit} onOpen={() => setViewId(recipe.id)} onToggleFavorite={() => toggleFavorite(recipe.id)} />
            ))
          )}
        </FinanceSection>
      </ScrollView>

      {viewed && !editing && !shopping ? (
        <RecipeDetailModal
          recipe={viewed}
          tx={tx}
          english={english}
          disabled={!canEdit}
          onClose={() => setViewId(null)}
          onEdit={() => setEditing({ recipe: viewed })}
          onDelete={() => confirmDelete(viewed)}
          onToggleFavorite={() => toggleFavorite(viewed.id)}
          onAddToShopping={(factor) => setShopping({ recipe: viewed, factor })}
        />
      ) : null}

      {editing ? <RecipeFormModal initial={editing.recipe} tx={tx} english={english} onClose={() => setEditing(null)} onSave={(recipe) => saveRecipe(recipe, !editing.recipe)} /> : null}

      {shopping ? (
        <AddToShoppingModal
          recipe={shopping.recipe}
          factor={shopping.factor}
          tx={tx}
          onClose={() => setShopping(null)}
          onDone={(message) => {
            setShopping(null);
            haptic('success');
            showSnackbar({ message, tone: 'success' });
          }}
        />
      ) : null}
    </AppScreen>
  );
}

function RecipeImage({ url, style }: { url?: string; style: object }) {
  const [failed, setFailed] = useState(false);
  if (!isSafeHttpsUrl(url) || failed) return null;
  // expo-image keeps a disk cache, so pictures aren't downloaded again on every visit.
  return <ExpoImage source={{ uri: url }} style={style} contentFit="cover" transition={150} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
}

function RecipeCard({ recipe, tx, english, disabled, onOpen, onToggleFavorite }: { recipe: Recipe; tx: Tx; english: boolean; disabled: boolean; onOpen: () => void; onToggleFavorite: () => void }) {
  return (
    <View style={styles.card}>
      <Pressable onPress={onOpen} style={({ pressed }) => [styles.cardMain, pressed ? fStyles.pressed : null]} accessibilityRole="button" accessibilityLabel={recipe.title}>
        <RecipeImage url={recipe.imageUrl} style={styles.thumb} />
        <View style={styles.cardText}>
          <FText style={styles.cardTitle} numberOfLines={2}>{recipe.title}</FText>
          <FText style={fStyles.mutedText}>{recipeMeta(recipe, tx, english)}</FText>
          {recipe.tags.length ? <FText style={styles.tagsText} numberOfLines={1}>{recipe.tags.map((tag) => `#${tag}`).join(' ')}</FText> : null}
        </View>
      </Pressable>
      <Pressable
        onPress={onToggleFavorite}
        disabled={disabled}
        style={({ pressed }) => [styles.favButton, pressed ? fStyles.pressed : null]}
        accessibilityRole="button"
        accessibilityState={{ selected: recipe.favorite, disabled }}
        accessibilityLabel={recipe.favorite ? tx('Favorilerden çıkar', 'Remove from favourites') : tx('Favorilere ekle', 'Add to favourites')}
        hitSlop={6}
      >
        <Ionicons name={recipe.favorite ? 'star' : 'star-outline'} size={20} color={recipe.favorite ? homeColors.warning : homeColors.textSecondary} />
      </Pressable>
    </View>
  );
}

function IngredientRow({ item }: { item: RecipeIngredient }) {
  if (item.heading) return <FText style={styles.ingredientHeading}>{item.name}</FText>;
  const amount = formatAmount(item);
  return (
    <View style={styles.ingredientRow}>
      <FText style={styles.bullet}>•</FText>
      <FText style={styles.ingredientText} selectable>
        {amount ? <FText style={styles.amount}>{amount} </FText> : null}
        {item.name}
        {item.note ? <FText style={styles.ingredientNote}> ({item.note})</FText> : null}
      </FText>
    </View>
  );
}

function FullModal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <FText style={styles.modalTitle} accessibilityRole="header" numberOfLines={2}>{title}</FText>
            <Pressable onPress={onClose} style={({ pressed }) => [styles.closeButton, pressed ? fStyles.pressed : null]} accessibilityRole="button" accessibilityLabel="Kapat" hitSlop={8}>
              <Ionicons name="close" size={22} color={homeColors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function RecipeDetailModal({ recipe, tx, english, disabled, onClose, onEdit, onDelete, onToggleFavorite, onAddToShopping }: {
  recipe: Recipe;
  tx: Tx;
  english: boolean;
  disabled: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onToggleFavorite: () => void;
  onAddToShopping: (factor: number) => void;
}) {
  const [factor, setFactor] = useState(1);
  const ingredients = useMemo(() => scaleIngredients(recipe.ingredients, factor, roundQuantity), [recipe.ingredients, factor]);
  const hasQuantities = recipe.ingredients.some((item) => item.quantity !== undefined);
  const source = isSafeHttpsUrl(recipe.sourceUrl) ? recipe.sourceUrl : null;

  const openSource = () => {
    if (!source) return;
    Alert.alert(tx('Kaynak açılsın mı?', 'Open source?'), tx(`${urlHost(source)} tarayıcıda açılacak.`, `${urlHost(source)} will open in the browser.`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Aç', 'Open'), onPress: () => void Linking.openURL(source).catch(() => undefined) },
    ]);
  };

  return (
    <FullModal title={recipe.title} onClose={onClose}>
      <RecipeImage url={recipe.imageUrl} style={styles.detailImage} />
      <FText style={fStyles.mutedText}>
        {recipeMeta(recipe, tx, english)}
        {recipe.prepMinutes || recipe.cookMinutes ? ` (${tx('hazırlık', 'prep')} ${formatMinutes(recipe.prepMinutes || 0, english) || '—'}, ${tx('pişirme', 'cook')} ${formatMinutes(recipe.cookMinutes || 0, english) || '—'})` : ''}
      </FText>
      <ChipRow>
        <Chip label={recipe.favorite ? tx('★ Favori', '★ Favourite') : tx('☆ Favorilere ekle', '☆ Add to favourites')} active={recipe.favorite} onPress={onToggleFavorite} disabled={disabled} />
        {recipe.tags.map((tag) => <Chip key={tag} label={`#${tag}`} />)}
      </ChipRow>

      <FText style={styles.sectionTitle}>{tx('Malzemeler', 'Ingredients')}</FText>
      {hasQuantities ? (
        <ChipRow>
          {SCALE_PRESETS.map((preset) => <Chip key={preset} label={formatFactor(preset)} active={factor === preset} onPress={() => setFactor(preset)} />)}
        </ChipRow>
      ) : null}
      {factor !== 1 && recipe.servings ? (
        <FText style={fStyles.mutedText}>{tx(`${recipe.servings} kişilik tarif → yaklaşık ${Math.round(recipe.servings * factor * 10) / 10} kişilik miktarlar.`, `Serves ${recipe.servings} → amounts for about ${Math.round(recipe.servings * factor * 10) / 10}.`)}</FText>
      ) : null}
      {ingredients.length ? ingredients.map((item) => <IngredientRow key={item.id} item={item} />) : <FText style={fStyles.mutedText}>{tx('Malzeme eklenmemiş.', 'No ingredients.')}</FText>}
      {shoppableIngredients(recipe.ingredients).length ? (
        <AppButton title={tx('Malzemeleri alışveriş listesine ekle', 'Add ingredients to shopping list')} onPress={() => onAddToShopping(factor)} leftIcon={<Ionicons name="cart-outline" size={20} color={uiColors.textPrimary} />} />
      ) : null}

      <FText style={styles.sectionTitle}>{tx('Yapılışı', 'Method')}</FText>
      {recipe.steps.length ? (
        recipe.steps.map((step, index) => (
          <View key={index} style={styles.stepRow}>
            <View style={styles.stepNumber}><FText style={styles.stepNumberText}>{index + 1}</FText></View>
            <FText style={styles.stepText} selectable>{step}</FText>
          </View>
        ))
      ) : (
        <FText style={fStyles.mutedText}>{tx('Adım eklenmemiş.', 'No steps.')}</FText>
      )}

      {recipe.notes ? (
        <>
          <FText style={styles.sectionTitle}>{tx('Notlar', 'Notes')}</FText>
          <FText style={styles.stepText} selectable>{recipe.notes}</FText>
        </>
      ) : null}

      {source ? <SmallButton label={tx(`Kaynağı aç (${urlHost(source)})`, `Open source (${urlHost(source)})`)} icon="open-outline" onPress={openSource} /> : null}

      <View style={fStyles.buttonRow}>
        <AppButton title={tx('Sil', 'Delete')} variant="danger" onPress={onDelete} disabled={disabled} style={fStyles.buttonFlex} />
        <AppButton title={tx('Düzenle', 'Edit')} variant="secondary" onPress={onEdit} disabled={disabled} style={fStyles.buttonFlex} />
      </View>
    </FullModal>
  );
}

function RecipeFormModal({ initial, tx, english, onClose, onSave }: { initial: Recipe | null; tx: Tx; english: boolean; onClose: () => void; onSave: (recipe: Recipe) => void }) {
  const [title, setTitle] = useState(initial?.title || '');
  const [category, setCategory] = useState<string>(initial ? recipeCategoryOf(initial) : 'main');
  const [servings, setServings] = useState(initial?.servings ? String(initial.servings) : '');
  const [prep, setPrep] = useState(initial?.prepMinutes ? String(initial.prepMinutes) : '');
  const [cook, setCook] = useState(initial?.cookMinutes ? String(initial.cookMinutes) : '');
  const [ingredientsText, setIngredientsText] = useState(initial ? ingredientsToText(initial.ingredients, formatEntryText) : '');
  const [stepsText, setStepsText] = useState(initial ? stepsToText(initial.steps) : '');
  const [tagsText, setTagsText] = useState(initial ? initial.tags.join(', ') : '');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl || '');
  const [sourceUrl, setSourceUrl] = useState(initial?.sourceUrl || '');
  const [favorite, setFavorite] = useState(initial?.favorite || false);
  const [submitted, setSubmitted] = useState(false);

  const titleError = !title.trim() ? tx('Tarif adı gerekli.', 'A title is required.') : undefined;
  const servingsError = servings.trim() && parseWholeNumber(servings, MAX_SERVINGS) === undefined ? tx(`1 ile ${MAX_SERVINGS} arasında bir sayı gir.`, `Enter 1–${MAX_SERVINGS}.`) : undefined;
  const prepError = prep.trim() && parseWholeNumber(prep, MAX_MINUTES) === undefined ? tx('Dakika olarak tam sayı gir.', 'Whole minutes.') : undefined;
  const cookError = cook.trim() && parseWholeNumber(cook, MAX_MINUTES) === undefined ? tx('Dakika olarak tam sayı gir.', 'Whole minutes.') : undefined;
  const tidyImage = tidyUrlInput(imageUrl);
  const tidySource = tidyUrlInput(sourceUrl);
  const urlMessage = tx('Yalnızca https:// ile başlayan geçerli bir bağlantı.', 'Only a valid https:// link.');
  const imageError = tidyImage && !isSafeHttpsUrl(tidyImage) ? urlMessage : undefined;
  const sourceError = tidySource && !isSafeHttpsUrl(tidySource) ? urlMessage : undefined;
  const parsedCount = useMemo(() => parseIngredientLines(ingredientsText, parseEntryText).filter((item) => !item.heading).length, [ingredientsText]);

  const submit = () => {
    setSubmitted(true);
    if (titleError || servingsError || prepError || cookError || imageError || sourceError) return;
    const now = Date.now();
    const recipe: Recipe & Record<string, unknown> = {
      ...(initial || {}),
      id: initial?.id || createRecipeId(),
      title: title.trim().replace(/\s+/g, ' ').slice(0, MAX_TITLE_LENGTH),
      // An unknown stored category stays unless the user picked another one.
      category: initial && !isRecipeCategory(initial.category) && category === 'other' ? initial.category : category,
      ingredients: parseIngredientLines(ingredientsText, parseEntryText, initial?.ingredients),
      steps: parseStepsText(stepsText),
      tags: parseTagsText(tagsText),
      favorite,
      createdAt: initial?.createdAt || now,
      updatedAt: now,
    };
    const setOptional = (field: string, value: unknown) => {
      if (value === undefined || value === '') delete recipe[field];
      else recipe[field] = value;
    };
    setOptional('servings', parseWholeNumber(servings, MAX_SERVINGS));
    setOptional('prepMinutes', parseWholeNumber(prep, MAX_MINUTES));
    setOptional('cookMinutes', parseWholeNumber(cook, MAX_MINUTES));
    setOptional('notes', notes.trim() ? notes.trim().slice(0, 5000) : undefined);
    setOptional('imageUrl', tidyImage || undefined);
    setOptional('sourceUrl', tidySource || undefined);
    onSave(recipe);
  };

  const confirmClose = () => {
    Alert.alert(tx('Değişiklikler kaydedilmedi', 'Unsaved changes'), tx('Kaydetmeden çıkılsın mı?', 'Close without saving?'), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Çık', 'Close'), style: 'destructive', onPress: onClose },
    ]);
  };

  return (
    <FullModal title={initial ? tx('Tarifi düzenle', 'Edit recipe') : tx('Yeni tarif', 'New recipe')} onClose={confirmClose}>
      <Field label={tx('Tarif adı', 'Title')} error={submitted ? titleError : undefined} value={title} onChangeText={setTitle} maxLength={MAX_TITLE_LENGTH} placeholder={tx('Örn: Mercimek çorbası', 'Ex: Lentil soup')} />
      <View style={fStyles.field}>
        <FText style={fStyles.fieldLabel}>{tx('Kategori', 'Category')}</FText>
        <ChipRow>
          {RECIPE_CATEGORIES.map((item) => <Chip key={item.id} label={english ? item.labelEn : item.label} active={category === item.id} onPress={() => setCategory(item.id)} />)}
        </ChipRow>
      </View>
      <Field label={tx('Kaç kişilik (opsiyonel)', 'Servings (optional)')} error={servingsError} value={servings} onChangeText={setServings} keyboardType="number-pad" maxLength={3} placeholder={tx('Örn: 4', 'Ex: 4')} />
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={tx('Hazırlık (dk)', 'Prep (min)')} error={prepError} value={prep} onChangeText={setPrep} keyboardType="number-pad" maxLength={5} placeholder="15" />
        </View>
        <View style={fStyles.colFlex}>
          <Field label={tx('Pişirme (dk)', 'Cook (min)')} error={cookError} value={cook} onChangeText={setCook} keyboardType="number-pad" maxLength={5} placeholder="30" />
        </View>
      </View>
      <Field
        label={tx('Malzemeler (her satıra bir tane)', 'Ingredients (one per line)')}
        hint={tx(`“2 su bardağı un”, “1 adet soğan (doğranmış)”. İki noktayla biten satır başlık olur.${parsedCount ? ` · ${parsedCount} malzeme` : ''}`, `“2 cups flour”, “1 onion (chopped)”. A line ending in “:” is a heading.${parsedCount ? ` · ${parsedCount} items` : ''}`)}
        value={ingredientsText}
        onChangeText={setIngredientsText}
        multiline
        textAlignVertical="top"
        style={styles.multiline}
        placeholder={tx('1 su bardağı kırmızı mercimek\n1 adet soğan\nTuz', '1 cup red lentils\n1 onion\nSalt')}
      />
      <Field
        label={tx('Yapılışı (her satıra bir adım)', 'Method (one step per line)')}
        hint={tx('Başındaki “1.” gibi numaralar otomatik kaldırılır.', 'Leading numbers like “1.” are removed.')}
        value={stepsText}
        onChangeText={setStepsText}
        multiline
        textAlignVertical="top"
        style={styles.multiline}
      />
      <Field label={tx('Etiketler (virgülle)', 'Tags (comma separated)')} value={tagsText} onChangeText={setTagsText} placeholder={tx('Örn: kolay, vejetaryen', 'Ex: easy, vegetarian')} />
      <Field label={tx('Notlar (opsiyonel)', 'Notes (optional)')} value={notes} onChangeText={setNotes} multiline textAlignVertical="top" maxLength={5000} style={styles.multilineSmall} />
      <Field label={tx('Görsel bağlantısı (https, opsiyonel)', 'Image link (https, optional)')} error={imageError} value={imageUrl} onChangeText={setImageUrl} keyboardType="url" autoCapitalize="none" autoCorrect={false} maxLength={2000} placeholder="https://…" />
      <Field label={tx('Kaynak bağlantısı (https, opsiyonel)', 'Source link (https, optional)')} error={sourceError} value={sourceUrl} onChangeText={setSourceUrl} keyboardType="url" autoCapitalize="none" autoCorrect={false} maxLength={2000} placeholder="https://…" />
      <ChipRow>
        <Chip label={favorite ? tx('★ Favori', '★ Favourite') : tx('☆ Favorilere ekle', '☆ Add to favourites')} active={favorite} onPress={() => setFavorite((value) => !value)} />
      </ChipRow>
      <View style={fStyles.buttonRow}>
        <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={confirmClose} style={fStyles.buttonFlex} />
        <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
      </View>
    </FullModal>
  );
}

function AddToShoppingModal({ recipe, factor, tx, onClose, onDone }: { recipe: Recipe; factor: number; tx: Tx; onClose: () => void; onDone: (message: string) => void }) {
  const [state, setState] = useState<{ loading: boolean; unreadable: boolean; lists: ShoppingList[] }>({ loading: true, unreadable: false, lists: [] });
  const [target, setTarget] = useState<string>('new');
  const [newName, setNewName] = useState('Market');
  const ingredients = useMemo(() => shoppableIngredients(scaleIngredients(recipe.ingredients, factor, roundQuantity)), [recipe.ingredients, factor]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(ingredients.map((item) => item.id)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readStoredArray(SHOPPING_STORAGE_KEY).then((result) => {
      if (cancelled) return;
      const lists = result.ok ? normalizeShoppingLists(result.list) : [];
      setState({ loading: false, unreadable: !result.ok, lists });
      if (lists.length) {
        setTarget(lists[0].id);
        setNewName('');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    const chosen = ingredients.filter((item) => selected.has(item.id));
    if (!chosen.length) {
      setError(tx('En az bir malzeme seç.', 'Pick at least one ingredient.'));
      return;
    }
    if (target === 'new' && !newName.trim()) {
      setError(tx('Yeni listeye bir ad ver.', 'Name the new list.'));
      return;
    }
    setBusy(true);
    const outcome = await addEntriesToStoredShoppingList(
      target === 'new' ? null : target,
      newName,
      chosen.map((item) => ({ name: item.name, quantity: item.quantity, quantityMax: item.quantityMax, unit: item.unit, note: item.note })),
    );
    setBusy(false);
    if (outcome.status === 'ok') {
      onDone(tx(
        `“${outcome.listName}” listesine ${outcome.added} malzeme eklendi${outcome.merged ? `, ${outcome.merged} birleştirildi` : ''}.`,
        `${outcome.added} ingredients added to “${outcome.listName}”${outcome.merged ? `, ${outcome.merged} merged` : ''}.`,
      ));
    } else if (outcome.status === 'unreadable') {
      setState((current) => ({ ...current, unreadable: true }));
      setError(tx('Kayıtlı alışveriş listeleri okunamadı; verini korumak için hiçbir şey yazılmadı.', 'Saved shopping lists could not be read; nothing was written.'));
    } else if (outcome.status === 'missing') {
      setError(tx('Seçtiğin liste artık yok (başka cihazda silinmiş olabilir). Pencereyi kapatıp yeniden dene.', 'That list no longer exists. Close and try again.'));
    } else {
      setError(tx('Kaydedilemedi, tekrar dene.', 'Could not save, try again.'));
    }
  };

  return (
    <FullModal title={tx('Alışveriş listesine ekle', 'Add to shopping list')} onClose={onClose}>
      {state.loading ? (
        <FText style={fStyles.mutedText}>{tx('Listeler okunuyor…', 'Reading lists…')}</FText>
      ) : state.unreadable ? (
        <Note tone="bad">{tx('Kayıtlı alışveriş listeleri okunamadı. Verini korumak için ekleme yapılamıyor.', 'Saved shopping lists could not be read. Adding is disabled to protect your data.')}</Note>
      ) : (
        <>
          <View style={fStyles.field}>
            <FText style={fStyles.fieldLabel}>{tx('Hangi liste?', 'Which list?')}</FText>
            <ChipRow>
              {state.lists.map((list) => <Chip key={list.id} label={list.name} active={target === list.id} onPress={() => setTarget(list.id)} />)}
              <Chip label={tx('+ Yeni liste', '+ New list')} active={target === 'new'} onPress={() => setTarget('new')} />
            </ChipRow>
          </View>
          {target === 'new' ? <Field label={tx('Yeni liste adı', 'New list name')} value={newName} onChangeText={setNewName} maxLength={40} placeholder={tx('Örn: Market', 'Ex: Groceries')} /> : null}
          <View style={styles.selectHead}>
            <FText style={fStyles.fieldLabel}>{tx('Malzemeler', 'Ingredients')}{factor !== 1 ? ` (${formatFactor(factor)})` : ''}</FText>
            <SmallButton
              label={selected.size === ingredients.length ? tx('Hiçbirini seçme', 'Select none') : tx('Tümünü seç', 'Select all')}
              onPress={() => setSelected(selected.size === ingredients.length ? new Set() : new Set(ingredients.map((item) => item.id)))}
            />
          </View>
          {ingredients.map((item) => {
            const checked = selected.has(item.id);
            return (
              <Pressable
                key={item.id}
                onPress={() => toggle(item.id)}
                style={({ pressed }) => [styles.selectRow, pressed ? fStyles.pressed : null]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
              >
                <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? homeColors.accent : homeColors.textSecondary} />
                <FText style={styles.selectText}>
                  {formatEntryText(item)}
                  {item.note ? <FText style={styles.ingredientNote}> ({item.note})</FText> : null}
                </FText>
              </Pressable>
            );
          })}
          <FText style={fStyles.mutedText}>{tx('Evde olanların işaretini kaldır. Listede aynı adlı ürün varsa miktarlar birleştirilir.', 'Untick what you already have. Items with the same name are merged.')}</FText>
          {error ? <Note tone="bad">{error}</Note> : null}
          <View style={fStyles.buttonRow}>
            <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
            <AppButton title={`${tx('Ekle', 'Add')} (${selected.size})`} onPress={() => void submit()} loading={busy} disabled={busy} style={fStyles.buttonFlex} />
          </View>
        </>
      )}
    </FullModal>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  card: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder, overflow: 'hidden' },
  cardMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 },
  thumb: { width: 56, height: 56, borderRadius: uiRadius.md, backgroundColor: homeColors.surfaceSecondary },
  cardText: { flex: 1, minWidth: 0, gap: 3 },
  cardTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  tagsText: { color: homeColors.accentMuted, fontSize: 12 },
  favButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  detailImage: { width: '100%', height: 200, borderRadius: uiRadius.lg, backgroundColor: homeColors.surfaceSecondary },
  sectionTitle: { color: homeColors.primary, fontSize: 17, fontFamily: uiFonts.bold, marginTop: 4 },
  ingredientRow: { flexDirection: 'row', gap: 8 },
  ingredientHeading: { color: homeColors.textSecondary, fontSize: 13, fontFamily: uiFonts.extrabold, marginTop: 4 },
  bullet: { color: homeColors.textMuted, fontSize: 15, lineHeight: 21 },
  ingredientText: { flex: 1, color: homeColors.textPrimary, fontSize: 15, lineHeight: 21 },
  ingredientNote: { color: homeColors.textMuted },
  amount: { fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  stepRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  stepNumber: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: homeColors.chipActive, borderWidth: 1, borderColor: homeColors.chipActiveBorder },
  stepNumberText: { color: homeColors.chipActiveText, fontSize: 12, fontFamily: uiFonts.extrabold },
  stepText: { flex: 1, color: homeColors.textPrimary, fontSize: 15, lineHeight: 22 },
  multiline: { minHeight: 140 },
  multilineSmall: { minHeight: 80 },
  selectHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  selectRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 10, borderRadius: uiRadius.md, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  selectText: { flex: 1, color: homeColors.textPrimary, fontSize: 15, lineHeight: 20 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', paddingTop: 40, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '100%', borderTopLeftRadius: uiRadius.xl, borderTopRightRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 8 },
  modalTitle: { flex: 1, color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold },
  closeButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: homeColors.chip },
  modalContent: { gap: 12, paddingHorizontal: 18, paddingBottom: 32 },
});
