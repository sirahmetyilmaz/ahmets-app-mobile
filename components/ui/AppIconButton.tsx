import React from 'react';
import { StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';

import { uiColors, uiRadius } from '@/constants/uiTheme';

type AppIconButtonSize = 'md' | 'sm';
type AppIconButtonVariant = 'ghost' | 'surface';

interface AppIconButtonProps {
  onPress: () => void;
  onLongPress?: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
  size?: AppIconButtonSize;
  variant?: AppIconButtonVariant;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function AppIconButton({
  onPress,
  onLongPress,
  icon,
  disabled = false,
  size = 'md',
  variant = 'ghost',
  style,
  accessibilityLabel,
}: AppIconButtonProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[styles.base, sizeStyles[size], variantStyles[variant], disabled ? styles.disabled : null, style]}
    >
      <View style={styles.iconWrap}>{icon}</View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.5,
  },
});

const sizeStyles = StyleSheet.create({
  md: {
    width: 38,
    height: 38,
  },
  sm: {
    width: 32,
    height: 32,
  },
});

const variantStyles = StyleSheet.create({
  ghost: {
    backgroundColor: 'transparent',
  },
  surface: {
    backgroundColor: uiColors.surfaceSecondary,
  },
});
