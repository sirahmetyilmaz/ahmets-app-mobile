import React from 'react';
import { ActivityIndicator, StyleProp, StyleSheet, Text, TouchableOpacity, View, ViewStyle } from 'react-native';

import { uiColors, uiFonts, uiMaxFontSizeMultiplier, uiRadius, uiSpacing } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

type AppButtonVariant = 'primary' | 'secondary' | 'danger';
type AppButtonSize = 'md' | 'sm';

interface AppButtonProps {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: AppButtonVariant;
  size?: AppButtonSize;
  style?: StyleProp<ViewStyle>;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

export function AppButton({
  title,
  onPress,
  disabled = false,
  loading = false,
  variant = 'primary',
  size = 'md',
  style,
  leftIcon,
  rightIcon,
  accessibilityLabel,
  accessibilityHint,
}: AppButtonProps) {
  const { translateText } = useLanguage();
  const hasLeftIcon = Boolean(leftIcon);
  const isDisabled = disabled || loading;
  const translatedTitle = translateText(title);
  return (
    <TouchableOpacity
      style={[styles.base, sizeStyles[size], variantStyles[variant], isDisabled ? styles.disabled : null, style]}
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? translatedTitle}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
    >
      {loading ? <ActivityIndicator color={variantTextColors[variant]} /> : (
        <>
          {leftIcon ? <View style={styles.leftIcon}>{tintIcon(leftIcon, variant)}</View> : null}
          <Text
            style={[
              styles.title,
              { color: variantTextColors[variant] },
              size === 'sm' ? styles.titleSmall : null,
              !hasLeftIcon ? styles.titleNoIcon : null,
            ]}
            maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
          >
            {translatedTitle}
          </Text>
          {rightIcon ? <View style={styles.rightIcon}>{tintIcon(rightIcon, variant)}</View> : null}
        </>
      )}
    </TouchableOpacity>
  );
}

/**
 * Filled variants (primary, danger) force the icon colour to match the label, so callers that
 * still pass a white icon stay readable on the saffron fill. Secondary keeps the caller's colour.
 */
function tintIcon(icon: React.ReactNode, variant: AppButtonVariant): React.ReactNode {
  if (variant === 'secondary' || !React.isValidElement<{ color?: string }>(icon)) return icon;
  return React.cloneElement(icon, { color: variantTextColors[variant] });
}

const styles = StyleSheet.create({
  base: {
    minHeight: 46,
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: uiSpacing.md,
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.bold,
    marginLeft: 8,
  },
  titleSmall: {
    fontSize: 13,
    marginLeft: 6,
  },
  titleNoIcon: {
    marginLeft: 0,
  },
  leftIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightIcon: {
    marginLeft: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.55,
  },
});

const sizeStyles = StyleSheet.create({
  md: {
    minHeight: 46,
    paddingHorizontal: uiSpacing.md,
  },
  sm: {
    minHeight: 46,
    paddingHorizontal: uiSpacing.sm,
  },
});

const variantStyles = StyleSheet.create({
  primary: {
    backgroundColor: uiColors.primary,
  },
  secondary: {
    backgroundColor: uiColors.surfaceSecondary,
  },
  danger: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255, 107, 107, 0.45)',
  },
});

/** Label/spinner colour per variant. Exported so callers can tint their icons to match. */
export const variantTextColors: Record<AppButtonVariant, string> = {
  primary: uiColors.onPrimary,
  secondary: uiColors.textPrimary,
  danger: uiColors.danger,
};
