import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { uiColors, uiRadius, uiSpacing } from '@/constants/uiTheme';

interface AppCardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function AppCard({ children, style }: AppCardProps) {
  return <View style={[styles.card, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: uiSpacing.md,
  },
});
