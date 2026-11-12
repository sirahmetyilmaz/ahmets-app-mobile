import { Ionicons } from '@expo/vector-icons';
import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useRouter, type Href } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getQuickTool, MAX_CUSTOM_TABS, type QuickTool } from '@/constants/quickTools';
import { uiColors, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useQuickAccess } from '@/utils/quickAccess';

type BarItem = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconFilled: keyof typeof Ionicons.glyphMap;
  /** Tab screen route name (focus + navigate) or a stack href (router.push). */
  routeName?: string;
  href?: string;
};

/**
 * Bottom bar. With no customization stored it renders React Navigation's own BottomTabBar, so the
 * default look is untouched. Otherwise: Ana sayfa + up to MAX_CUSTOM_TABS chosen slots + Araçlar. Every tab screen
 * stays registered in the Tabs navigator, so routes like '/(tabs)/takvim' keep working when hidden.
 */
export function QuickTabBar(props: BottomTabBarProps) {
  const { customTabs } = useQuickAccess();
  if (!customTabs) return <BottomTabBar {...props} />;
  return <CustomBar {...props} slugs={customTabs} />;
}

function CustomBar({ state, navigation, slugs }: BottomTabBarProps & { slugs: string[] }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { tx } = useLanguage();
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const middle: BarItem[] = slugs
    .map((slug) => getQuickTool(slug))
    .filter((tool): tool is QuickTool => Boolean(tool))
    .slice(0, MAX_CUSTOM_TABS)
    .map((tool) => ({
      key: tool.slug,
      label: tx(tool.name.tr, tool.name.en),
      icon: tool.icon,
      iconFilled: tool.iconFilled ?? tool.icon,
      ...(tool.kind === 'tab' ? { routeName: tool.slug } : { href: tool.href }),
    }));

  const items: BarItem[] = [
    { key: 'index', label: tx('Ana Sayfa', 'Home'), icon: 'home-outline', iconFilled: 'home', routeName: 'index' },
    ...middle,
    { key: 'araclar', label: tx('Araçlar', 'Tools'), icon: 'apps-outline', iconFilled: 'apps', routeName: 'araclar' },
  ];

  if (keyboardVisible) return null;

  const activeRouteName = state.routes[state.index]?.name;

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom }]}>
      {items.map((item) => {
        const focused = item.routeName !== undefined && item.routeName === activeRouteName;
        const color = focused ? uiColors.primary : uiColors.textMuted;
        const onPress = () => {
          if (item.href) {
            router.push(item.href as Href);
            return;
          }
          const route = state.routes.find((candidate) => candidate.name === item.routeName);
          if (!route) return;
          const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
        };
        return (
          <TouchableOpacity
            key={item.key}
            style={styles.item}
            activeOpacity={0.7}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityState={focused ? { selected: true } : {}}
            accessibilityLabel={item.label}
          >
            <Ionicons name={focused ? item.iconFilled : item.icon} size={26} color={color} />
            <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{item.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: uiColors.surface,
    borderTopWidth: 0,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 49,
    paddingTop: 4,
    paddingHorizontal: 2,
  },
  label: {
    fontSize: 10,
    fontFamily: uiFonts.medium,
    marginTop: 1,
  },
});
