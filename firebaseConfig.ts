import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import { getFirestore, initializeFirestore } from 'firebase/firestore';
import { Platform } from 'react-native';

const firebaseConfig = {
  apiKey: (process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '').trim(),
  authDomain: (process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '').trim(),
  projectId: (process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '').trim(),
  storageBucket: (process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '').trim(),
  messagingSenderId: (process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '').trim(),
  appId: (process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '').trim(),
};

const firebaseEnabled = Object.values(firebaseConfig).every((value) => !!value);

const app = (() => {
  try {
    return getApps().length > 0
      ? getApp()
      : firebaseEnabled
      ? initializeApp(firebaseConfig)
      : (null as unknown as ReturnType<typeof getApp>);
  } catch {
    return null as unknown as ReturnType<typeof getApp>;
  }
})();
const firebaseReady = firebaseEnabled && !!app;
const { browserLocalPersistence, getAuth, initializeAuth, setPersistence } = FirebaseAuth;
const getReactNativePersistence = (
  FirebaseAuth as unknown as {
    getReactNativePersistence?: (storage: typeof AsyncStorage) => unknown;
  }
).getReactNativePersistence;

const auth = (() => {
  try {
    if (!firebaseEnabled || !app) return ({ currentUser: null } as unknown) as FirebaseAuth.Auth;
    if (Platform.OS === 'web') {
      const webAuth = getAuth(app);
      setPersistence(webAuth, browserLocalPersistence).catch((error) => {
        console.error('Web auth persistence ayarlanamadı:', error);
      });
      return webAuth;
    }
    if (getReactNativePersistence) {
      return initializeAuth(app, {
        persistence: getReactNativePersistence(AsyncStorage) as FirebaseAuth.Persistence,
      });
    }
    return initializeAuth(app);
  } catch {
    try {
      return getAuth(app);
    } catch {
      return ({ currentUser: null } as unknown) as FirebaseAuth.Auth;
    }
  }
})();

const firestoreDB = (() => {
  try {
    if (!firebaseEnabled || !app) return (null as unknown) as ReturnType<typeof getFirestore>;
    if (Platform.OS === 'web') return getFirestore(app);
    try {
      return initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
      });
    } catch {
      return getFirestore(app);
    }
  } catch {
    return (null as unknown) as ReturnType<typeof getFirestore>;
  }
})();

export { auth, firebaseEnabled, firebaseReady, firestoreDB };
