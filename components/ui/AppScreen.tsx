import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { uiColors, uiSpacing } from '@/constants/uiTheme';

interface AppScreenProps {
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}

export function AppScreen({ children, contentStyle }: AppScreenProps) {
  return (
    <SafeAreaView style={styles.container}>
      <View style={[styles.content, contentStyle]}>{children}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: uiColors.background,
  },
  content: {
    flex: 1,
    paddingHorizontal: uiSpacing.md,
    paddingTop: uiSpacing.sm,
  },
});
