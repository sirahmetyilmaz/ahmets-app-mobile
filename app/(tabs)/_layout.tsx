import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';

import { Colors } from '@/constants/Colors';
import { useLanguage } from '@/context/LanguageContext';
import { useColorScheme } from '@/hooks/useColorScheme';

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const { translateText } = useLanguage();

  return (
    <Tabs
      screenOptions={{
        lazy: true,
        freezeOnBlur: true,
        tabBarActiveTintColor: Colors[colorScheme ?? 'light'].tint,
        headerShown: false,
        tabBarStyle: {
          backgroundColor: '#1C1C1E',
          borderTopWidth: 0,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: translateText('Anasayfa'),
          tabBarIcon: ({ color }) => (
            <Ionicons name="home" size={26} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="takvim"
        options={{
          title: translateText('Takvim'),
          tabBarIcon: ({ color }) => (
            <Ionicons name="calendar" size={26} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="ahmetgpt"
        options={{
          title: 'AhmetGPT',
          tabBarIcon: ({ color }) => (
            <Ionicons name="sparkles-outline" size={26} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="notdefteri"
        options={{
          title: translateText('Not Defteri'),
          tabBarIcon: ({ color }) => (
            <Ionicons name="reader" size={26} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="ceviri"
        options={{
          title: translateText('Çeviri'),
          tabBarIcon: ({ color }) => (
            <Ionicons name="language-outline" size={26} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="araclar"
        options={{
          title: translateText('Araçlar'),
          tabBarIcon: ({ color }) => (
            <Ionicons name="apps" size={26} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
