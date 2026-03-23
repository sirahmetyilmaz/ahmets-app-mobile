import { LogBox } from 'react-native';

LogBox.ignoreLogs([
  'SafeAreaView has been deprecated',
]);

const originalWarn = console.warn;
console.warn = (...args) => {
  const message = args.map((arg) => String(arg)).join(' ');
  if (message.includes('SafeAreaView has been deprecated')) {
    return;
  }
  originalWarn(...args);
};

import 'expo-router/entry';
