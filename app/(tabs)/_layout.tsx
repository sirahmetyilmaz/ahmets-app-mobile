import { Ionicons } from '@expo/vector-icons';
import { Tabs, usePathname } from 'expo-router';
import React, { useEffect } from 'react';

import { QuickTabBar } from '@/components/quickAccess/QuickTabBar';
import { uiColors } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { recordRecentPathname } from '@/utils/quickAccess';

type IoniconName = keyof typeof Ionicons.glyphMap;

const renderTabIcon = (filled: IoniconName, outline: IoniconName) => {
  const TabIcon = ({ color, focused }: { color: string; focused: boolean }) => (
    <Ionicons name={focused ? filled : outline} size={26} color={color} />
  );
  return TabIcon;
};

export default function TabLayout() {
  const { tx } = useLanguage();
  const pathname = usePathname();

  // Recently used (device-local): tab screens opened from the bar, notifications or links.
  useEffect(() => {
    void recordRecentPathname(pathname);
  }, [pathname]);

  return (
    <Tabs
      tabBar={(props) => <QuickTabBar {...props} />}
      screenOptions={{
        lazy: true,
        freezeOnBlur: true,
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: uiColors.primary,
        tabBarInactiveTintColor: uiColors.textMuted,
        tabBarStyle: {
          backgroundColor: uiColors.surface,
          borderTopWidth: 0,
        },
        sceneStyle: { backgroundColor: uiColors.background },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: tx('Ana Sayfa', 'Home'),
          tabBarIcon: renderTabIcon('home', 'home-outline'),
        }}
      />
      <Tabs.Screen
        name="takvim"
        options={{
          title: tx('Takvim', 'Calendar'),
          tabBarIcon: renderTabIcon('calendar', 'calendar-outline'),
        }}
      />
      <Tabs.Screen
        name="ahmetgpt"
        options={{
          title: 'AhmetGPT',
          tabBarIcon: renderTabIcon('sparkles', 'sparkles-outline'),
        }}
      />
      <Tabs.Screen
        name="notdefteri"
        options={{
          title: tx('Notlar', 'Notes'),
          tabBarIcon: renderTabIcon('reader', 'reader-outline'),
        }}
      />
      <Tabs.Screen
        name="ceviri"
        options={{
          title: tx('Çeviri', 'Translate'),
          tabBarIcon: renderTabIcon('language', 'language-outline'),
        }}
      />
      <Tabs.Screen
        name="araclar"
        options={{
          title: tx('Araçlar', 'Tools'),
          tabBarIcon: renderTabIcon('apps', 'apps-outline'),
        }}
      />
    </Tabs>
  );
}
