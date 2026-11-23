import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/manrope';
import { DarkTheme, ThemeProvider, type Theme } from '@react-navigation/native';
import { isRunningInExpoGo } from 'expo';
import { SplashScreen, Stack, useRootNavigationState, useRouter, useSegments, type Href } from 'expo-router'; // SplashScreen'i expo-router'dan import ediyoruz.
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

import * as Updates from 'expo-updates';
import type { NotificationRequest, NotificationResponse } from 'expo-notifications';
import { useEffect, useRef, useState } from 'react';
import { Alert, LogBox } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { MenuProvider } from 'react-native-popup-menu'; // MenuProvider import edildi

import { SnackbarProvider } from '@/components/ui/Snackbar';
import { uiColors } from '@/constants/uiTheme';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { getStorageItem, removeStorageItem, setStorageItem } from '@/utils/storage';

// --- YENİ ---
// Splash Screen'in, biz hazır olana kadar ekranda kalmasını sağlıyoruz.
SplashScreen.preventAutoHideAsync();
LogBox.ignoreLogs([
  '`expo-notifications` functionality is not fully supported in Expo Go',
  'Expo Go does not support remote push notifications',
  'SafeAreaView has been deprecated',
]);

const UPDATE_APPLIED_KEY = '@MyApp:updateApplied';
// Safety net: the splash is hidden at the latest after this delay, even if something hangs.
const SPLASH_MAX_VISIBLE_MS = 4000;

// The app always paints a black UI, so navigation chrome is always dark too
// (independent of the system light/dark setting).
const AppDarkTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: uiColors.background,
    card: uiColors.surface,
    primary: uiColors.primary,
    text: uiColors.textPrimary,
    border: uiColors.border,
  },
};

const hideSplash = () => {
  SplashScreen.hideAsync().catch(() => {
    // Already hidden or not registered; nothing to do.
  });
};

/** Rendered inside LanguageProvider, so it mounts once the stored language is loaded. */
function SplashHider() {
  useEffect(() => {
    hideSplash();
  }, []);
  return null;
}

// --- Bildirim dokunuşları (notification taps) ---
const handledNotificationResponseKeys = new Set<string>();

const getNotificationResponseKey = (response: NotificationResponse) =>
  `${response.notification.request.identifier}|${response.notification.date}|${response.actionIdentifier}`;

const ROUTE_HINT_KEYS = ['route', 'screen', 'path', 'url'] as const;

/** Maps a tapped notification to an in-app route. Unknown notifications return null (do nothing). */
const resolveNotificationRoute = (request: NotificationRequest): string | null => {
  const data = (request.content?.data ?? {}) as Record<string, unknown>;

  for (const key of ROUTE_HINT_KEYS) {
    const hint = data[key];
    // Only internal absolute paths (never external URLs or protocol-relative paths).
    if (typeof hint === 'string' && hint.startsWith('/') && !hint.startsWith('//')) {
      return hint;
    }
  }

  // Screen names attached by the schedulers (takvim.tsx, notificationSync.ts, index.tsx, ceviri.tsx).
  const screenName = typeof data.screen === 'string' ? data.screen.toLowerCase() : '';
  if (screenName === 'takvim') return '/(tabs)/takvim';
  if (screenName === 'ceviri') return '/(tabs)/ceviri';
  if (screenName === 'home') return '/(tabs)';

  const type = typeof data.type === 'string' ? data.type.toLowerCase() : '';
  if (type === 'calendar' || type === 'event' || 'eventId' in data) return '/(tabs)/takvim';
  if (type === 'word' || type === 'learned-word' || 'wordId' in data) return '/(tabs)/ceviri';
  if (type === 'countdown' || 'countdownId' in data) return '/(tabs)';

  const identifier = String(request.identifier || '');
  // Calendar reminders (takvim.tsx / utils/calendar/notificationSync.ts) carry no data,
  // but their identifiers start with "calendar-".
  if (identifier.startsWith('calendar-')) return '/(tabs)/takvim';
  if (identifier.startsWith('learned_word_')) return '/(tabs)/ceviri';

  return null;
};

function RootNavigator() {
  const { user, isGuest, loading } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const rootNavigationState = useRootNavigationState();
  const [pendingNotificationRoute, setPendingNotificationRoute] = useState<string | null>(null);

  useEffect(() => {
    if (loading || !rootNavigationState?.key) return;
    const inAuthFlow = segments[0] === 'auth';
    const hasSession = Boolean(user) || isGuest;
    if (!hasSession && !inAuthFlow) {
      router.replace('/auth/login');
      return;
    }
    // Legal screens live under /auth so they work logged out; keep them reachable when logged in too.
    const inLegalScreen = inAuthFlow && ['gizlilik', 'kosullar'].includes(String(segments[1]));
    if (Boolean(user) && inAuthFlow && !inLegalScreen) {
      router.replace('/(tabs)');
    }
  }, [loading, segments, user, isGuest, router, rootNavigationState?.key]);

  // Listen for notification taps (warm) and the tap that launched the app (cold start).
  useEffect(() => {
    if (isRunningInExpoGo()) return;

    let active = true;
    let subscription: { remove: () => void } | null = null;

    const setupNotificationResponses = async () => {
      try {
        const notifications = await import('expo-notifications');
        if (!active) return;

        const handleResponse = (response: NotificationResponse | null) => {
          if (!response || !active) return;
          if (response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER) return;
          const key = getNotificationResponseKey(response);
          if (handledNotificationResponseKeys.has(key)) return;
          handledNotificationResponseKeys.add(key);
          const route = resolveNotificationRoute(response.notification.request);
          if (route) setPendingNotificationRoute(route);
          // Don't re-handle the same tap after a JS reload (e.g. OTA restart).
          notifications.clearLastNotificationResponseAsync().catch(() => {});
        };

        subscription = notifications.addNotificationResponseReceivedListener(handleResponse);
        const lastResponse = await notifications.getLastNotificationResponseAsync();
        handleResponse(lastResponse);
      } catch (error) {
        console.warn('Bildirim yanıt dinleyicisi kurulamadı:', error);
      }
    };

    void setupNotificationResponses();

    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);

  // Navigate only once auth has resolved, the navigator is ready and the user is inside the app.
  useEffect(() => {
    if (!pendingNotificationRoute) return;
    if (loading || !rootNavigationState?.key) return;
    const hasSession = Boolean(user) || isGuest;
    if (!hasSession || segments[0] === 'auth') return;
    const route = pendingNotificationRoute;
    setPendingNotificationRoute(null);
    try {
      router.navigate(route as Href);
    } catch (error) {
      console.warn('Bildirim rotasına gidilemedi:', route, error);
    }
  }, [pendingNotificationRoute, loading, rootNavigationState?.key, user, isGuest, segments, router]);

  if (loading) {
    return null;
  }

  return (
    <Stack screenOptions={{ contentStyle: { backgroundColor: uiColors.background } }}>
      <Stack.Screen name="auth" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="tools" options={{ headerShown: false }} />
      <Stack.Screen name="+not-found" />
    </Stack>
  );
}

export default function RootLayout() {
  const updateCheckStartedRef = useRef(false);
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });

  // Splash safety net + update checks (run once after mount).
  useEffect(() => {
    const splashTimer = setTimeout(hideSplash, SPLASH_MAX_VISIBLE_MS);

    if (updateCheckStartedRef.current) {
      return () => clearTimeout(splashTimer);
    }
    updateCheckStartedRef.current = true;

    const getLocalizedText = async (trText: string, enText: string) => {
      const storedLanguage = await getStorageItem('@Settings:language');
      return storedLanguage === 'en' ? enText : trText;
    };

    // 1. Güncelleme mesajını kontrol et.
    const checkUpdateMessage = async () => {
      try {
        const updateApplied = await getStorageItem(UPDATE_APPLIED_KEY);
        if (updateApplied === 'true') {
          Alert.alert(await getLocalizedText('Başarılı!', 'Success!'), await getLocalizedText('Uygulama en son sürüme güncellendi.', 'The app has been updated to the latest version.'));
          await removeStorageItem(UPDATE_APPLIED_KEY);
        }
      } catch (e) {
        console.error('AsyncStorage okunurken hata:', e);
      }
    };
    checkUpdateMessage();

    // 2. Yeni bir güncelleme olup olmadığını kontrol et.
    // Bu kod bloğu, sadece app.json'da 'updates' doğru yapılandırıldıysa çalışır.
    if (!__DEV__) {
      const onFetchUpdate = async () => {
        try {
          const update = await Updates.checkForUpdateAsync();
          if (update.isAvailable) {
            await Updates.fetchUpdateAsync();
            await setStorageItem(UPDATE_APPLIED_KEY, 'true');
            Alert.alert(
              await getLocalizedText('Güncelleme Mevcut', 'Update Available'),
              await getLocalizedText('Uygulamanın yeni versiyonu indirildi. Aktif olması için yeniden başlatılacak.', 'A new app version has been downloaded. It will restart to apply updates.'),
              [{ text: await getLocalizedText('Şimdi Yeniden Başlat', 'Restart Now'), onPress: () => Updates.reloadAsync() }]
            );
          }
        } catch (error) {
          // Bu hata, app.json yapılandırılmadığında logcat'te gördüğünüz hatadır.
          console.error(`Güncelleme kontrol hatası: ${String(error)}`);
        }
      };
      onFetchUpdate();
    }

    return () => clearTimeout(splashTimer);
  }, []);

  useEffect(() => {
    if (isRunningInExpoGo()) return;

    let active = true;
    const setupNotificationHandler = async () => {
      const notifications = await import('expo-notifications');
      if (!active) return;
      notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldPlaySound: true,
          shouldSetBadge: false,
          shouldShowBanner: true,
          shouldShowList: true,
        }),
      });
    };

    void setupNotificationHandler();

    return () => {
      active = false;
    };
  }, []);

  // Hold the tree (splash stays up, capped by the safety timer) until Manrope is ready.
  // On a load error we still render with the system font rather than blocking the app.
  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: uiColors.background }}>
      <LanguageProvider>
        <SplashHider />
        <AuthProvider>
          <MenuProvider>
            <ThemeProvider value={AppDarkTheme}>
              <SnackbarProvider>
                <RootNavigator />
              </SnackbarProvider>
              <StatusBar style="light" />
            </ThemeProvider>
          </MenuProvider>
        </AuthProvider>
      </LanguageProvider>
    </GestureHandlerRootView>
  );
}
