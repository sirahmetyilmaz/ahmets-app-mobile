import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { isRunningInExpoGo } from 'expo';
import { useFonts } from 'expo-font';
import { SplashScreen, Stack, useRootNavigationState, useRouter, useSegments } from 'expo-router'; // SplashScreen'i expo-router'dan import ediyoruz.
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { Alert, LogBox } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { MenuProvider } from 'react-native-popup-menu'; // MenuProvider import edildi

import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { useColorScheme } from '@/hooks/useColorScheme';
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

function RootNavigator() {
  const { user, isGuest, loading } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const rootNavigationState = useRootNavigationState();

  useEffect(() => {
    if (loading || !rootNavigationState?.key) return;
    const inAuthFlow = segments[0] === 'auth';
    const hasSession = Boolean(user) || isGuest;
    if (!hasSession && !inAuthFlow) {
      router.replace('/auth/login');
      return;
    }
    if (Boolean(user) && inAuthFlow) {
      router.replace('/(tabs)');
    }
  }, [loading, segments, user, isGuest, router, rootNavigationState?.key]);

  if (loading) {
    return null;
  }

  return (
    <Stack>
      <Stack.Screen name="auth" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="+not-found" />
    </Stack>
  );
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    // Diğer fontlarınızı ve ikon fontlarınızı buraya ekleyebilirsiniz (bir önceki yanıttaki gibi).
  });

  // Font yüklemesi veya güncelleme kontrolü gibi işlemler için useEffect
  useEffect(() => {
    // Font yüklenirken bir hata olursa, hatayı fırlat (geliştirme sırasında görmek için)
    if (error) throw error;

    // Fontlar başarıyla yüklendiyse...
    if (loaded) {
      const getLocalizedText = async (trText: string, enText: string) => {
        const storedLanguage = await getStorageItem('@Settings:language');
        return storedLanguage === 'en' ? enText : trText;
      };
      // 1. Splash Screen'i gizle. Artık uygulamayı gösterebiliriz.
      SplashScreen.hideAsync();

      // 2. Güncelleme mesajını kontrol et.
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

      // 3. Yeni bir güncelleme olup olmadığını kontrol et.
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
    }
  }, [loaded, error]); // useEffect'in bağımlılıklarına 'loaded' ve 'error' ekliyoruz.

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

  // Fontlar veya diğer başlangıç verileri yüklenene kadar hiçbir şey render etme.
  // preventAutoHideAsync() sayesinde Splash Screen görünmeye devam edecek.
  if (!loaded) {
    return null;
  }

  // Her şey yüklendi, uygulamayı render et.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <LanguageProvider>
        <AuthProvider>
          <MenuProvider>
            <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
              <RootNavigator />
              <StatusBar style="auto" />
            </ThemeProvider>
          </MenuProvider>
        </AuthProvider>
      </LanguageProvider>
    </GestureHandlerRootView>
  );
}
