import React from 'react';
import { StyleSheet, TextInput, TextInputProps } from 'react-native';

import { uiColors, uiFonts, uiMaxFontSizeMultiplier, uiRadius } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

export function AppInput(props: TextInputProps) {
  const { translateText } = useLanguage();
  return (
    <TextInput
      placeholderTextColor={uiColors.textMuted}
      selectionColor={uiColors.primary}
      maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
      {...props}
      placeholder={translateText(typeof props.placeholder === 'string' ? props.placeholder : '')}
      style={[styles.input, props.style]}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    backgroundColor: uiColors.surfaceSecondary,
    color: uiColors.textPrimary,
    borderRadius: uiRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontFamily: uiFonts.medium,
  },
});
