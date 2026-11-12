import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { moveFavorite, toggleFavorite, useQuickAccess } from '@/utils/quickAccess';

interface Props {
  /** Araçlar: show reorder / remove controls on favourites and the empty hint. Home: compact chips. */
  manage?: boolean;
}

/** "Favoriler": manage = reorder/remove list (Ayarlar), otherwise a compact tap-to-open chip row (Araçlar). */
export function QuickAccessSections({ manage = false }: Props) {
  const router = useRouter();
  const { tx } = useLanguage();
  const { loaded, favoriteTools } = useQuickAccess();

  if (!loaded) return null;
  // The compact row stays hidden until there is something to show.
  if (!manage && favoriteTools.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Favoriler', 'Favorites')}</Text>
      {favoriteTools.length === 0 ? (
        manage ? <Text style={styles.hint}>{tx("Araçlarda ☆'a basarak sabitle", 'Tap ☆ on a tool to pin it')}</Text> : null
      ) : manage ? (
        <View style={styles.list}>
          {favoriteTools.map((tool, index) => {
            const name = tx(tool.name.tr, tool.name.en);
            return (
              <View key={tool.slug} style={styles.row}>
                <TouchableOpacity style={styles.rowMain} activeOpacity={0.7} onPress={() => router.push(tool.href as Href)} accessibilityRole="button" accessibilityLabel={name}>
                  <Ionicons name={tool.icon} size={20} color={uiColors.primary} />
                  <Text style={styles.rowText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{name}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.iconBtn, index === 0 ? styles.iconBtnDisabled : null]} disabled={index === 0} onPress={() => { void moveFavorite(tool.slug, -1); }} accessibilityRole="button" accessibilityLabel={tx(`${name} yukarı taşı`, `Move ${name} up`)}>
                  <Ionicons name="arrow-up" size={16} color={uiColors.textSecondary} />
                </TouchableOpacity>
                <TouchableOpacity style={[styles.iconBtn, index === favoriteTools.length - 1 ? styles.iconBtnDisabled : null]} disabled={index === favoriteTools.length - 1} onPress={() => { void moveFavorite(tool.slug, 1); }} accessibilityRole="button" accessibilityLabel={tx(`${name} aşağı taşı`, `Move ${name} down`)}>
                  <Ionicons name="arrow-down" size={16} color={uiColors.textSecondary} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={() => { void toggleFavorite(tool.slug); }} accessibilityRole="button" accessibilityLabel={tx(`${name} favorilerden kaldır`, `Remove ${name} from favorites`)}>
                  <Ionicons name="close" size={16} color={uiColors.textSecondary} />
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      ) : (
        <View style={styles.chips}>
          {favoriteTools.map((tool) => {
            const name = tx(tool.name.tr, tool.name.en);
            return (
              <TouchableOpacity key={tool.slug} style={styles.chip} activeOpacity={0.7} onPress={() => router.push(tool.href as Href)} accessibilityRole="button" accessibilityLabel={name}>
                <Ionicons name={tool.icon} size={16} color={uiColors.primary} />
                <Text style={styles.chipText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  title: { color: uiColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold, marginBottom: 8 },
  hint: { color: uiColors.textSecondary, fontSize: 13 },
  list: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: uiColors.surface, borderRadius: uiRadius.md, borderWidth: 1, borderColor: uiColors.border, paddingVertical: 6, paddingLeft: 10, paddingRight: 6 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, minWidth: 0 },
  rowText: { flex: 1, color: uiColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  iconBtn: { width: 34, height: 34, borderRadius: uiRadius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: uiColors.surfaceSecondary },
  iconBtnDisabled: { opacity: 0.35 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', backgroundColor: uiColors.surface, borderRadius: 999, borderWidth: 1, borderColor: uiColors.border, paddingVertical: 8, paddingHorizontal: 12 },
  chipText: { flexShrink: 1, color: uiColors.textPrimary, fontSize: 13, fontFamily: uiFonts.semibold },
});
