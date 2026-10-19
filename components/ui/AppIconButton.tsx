import React from 'react';
import { Insets, StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';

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
  /** Strongly recommended: icon-only buttons need a label for screen readers. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  hitSlop?: number | Insets;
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
  accessibilityHint,
  hitSlop = 8,
}: AppIconButtonProps) {
  return (
    <TouchableOpacity
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      style={[styles.base, sizeStyles[size], variantStyles[variant], disabled ? styles.disabled : null, style]}
    >
      <View style={styles.iconWrap}>{icon}</View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  base: {
    minWidth: 44,
    minHeight: 44,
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

// minWidth/minHeight (44) in `base` keep the touch target accessible for both sizes;
// hitSlop extends it further without changing layout.
const sizeStyles = StyleSheet.create({
  md: {
    width: 44,
    height: 44,
  },
  sm: {
    width: 44,
    height: 44,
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
