import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import React, { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { QuickAccessSections } from '@/components/quickAccess/QuickAccessSections';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { DEFAULT_TAB_SLUGS, MAX_CUSTOM_TABS, STACK_TOOLS, TAB_SCREEN_TOOLS } from '@/constants/quickTools';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { toggleFavorite, useQuickAccess } from '@/utils/quickAccess';

// Tab screens (Takvim, AhmetGPT, Notlar, Çeviri) are listed too when they are not in the bottom bar.
const ALL_TOOLS = [...STACK_TOOLS, ...TAB_SCREEN_TOOLS];

export default function AraclarScreen() {
  const router = useRouter();
  const { t, tx } = useLanguage();
  const { favoriteSet, customTabs, recentSlugs } = useQuickAccess();
  // Whatever sits in the bottom bar is not repeated here; whatever leaves the bar shows up here.
  const barSlugs = new Set((customTabs ?? DEFAULT_TAB_SLUGS).slice(0, MAX_CUSTOM_TABS));
  // Most recently used first; never-used tools keep their original order after them.
  const recentRank = new Map(recentSlugs.map((slug, index) => [slug, index]));
  const tools = ALL_TOOLS.filter((tool) => !barSlugs.has(tool.slug))
    .map((tool, index) => ({ tool, index }))
    .sort((a, b) => {
      const ra = recentRank.get(a.tool.slug);
      const rb = recentRank.get(b.tool.slug);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.tool);

  useEffect(() => {
    router.prefetch('/tools/sinema');
    router.prefetch('/tools/kitaplik');
    router.prefetch('/tools/ayarlar' as Href);
  }, [router]);

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={styles.inner}>
        <AppHeader title={t('tools_title')} icon="apps-outline" />

        <TouchableOpacity
          style={styles.settingsRow}
          onPress={() => router.push('/tools/ayarlar' as Href)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={tx('Ayarlar', 'Settings')}
        >
          <View style={styles.settingsIcon}>
            <Ionicons name="settings-outline" size={22} color={uiColors.primary} />
          </View>
          <View style={styles.settingsText}>
            <Text style={styles.settingsTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Ayarlar', 'Settings')}</Text>
            <Text style={styles.settingsDesc} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {tx('Hesap, senkron, hızlı erişim ve alt menü', 'Account, sync, quick access and bottom bar')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={uiColors.textSecondary} />
        </TouchableOpacity>

        <QuickAccessSections />

        <View style={styles.toolGrid}>
          {tools.map((tool) => {
            const toolName = tx(tool.name.tr, tool.name.en);
            const pinned = favoriteSet.has(tool.slug);
            return (
              <TouchableOpacity
                key={tool.slug}
                style={styles.toolCard}
                onPress={() => router.push(tool.href as Href)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={toolName}
              >
                <View style={styles.toolCardTop}>
                  <View style={styles.toolIconWrap}>
                    <Ionicons name={tool.icon} size={26} color={uiColors.primary} />
                  </View>
                  <TouchableOpacity
                    style={styles.starBtn}
                    onPress={() => { void toggleFavorite(tool.slug); }}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: pinned }}
                    accessibilityLabel={pinned ? tx(`${toolName} favorilerden kaldır`, `Remove ${toolName} from favorites`) : tx(`${toolName} favorilere ekle`, `Add ${toolName} to favorites`)}
                  >
                    <Ionicons name={pinned ? 'star' : 'star-outline'} size={22} color={pinned ? '#F5C542' : uiColors.textSecondary} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.toolCardText} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {toolName}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: {
    paddingBottom: 24,
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: 12,
    marginBottom: 16,
  },
  settingsIcon: {
    width: 40,
    height: 40,
    borderRadius: uiRadius.md,
    backgroundColor: uiColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsText: { flex: 1, minWidth: 0 },
  settingsTitle: { color: uiColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  settingsDesc: { color: uiColors.textSecondary, fontSize: 12, marginTop: 2 },
  toolGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  toolCard: {
    width: '48.5%',
    minHeight: 104,
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: 14,
    marginBottom: 12,
    justifyContent: 'space-between',
  },
  toolCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  starBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolIconWrap: {
    width: 42,
    height: 42,
    borderRadius: uiRadius.md,
    backgroundColor: uiColors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  toolCardText: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.semibold,
    lineHeight: 19,
  },
});
