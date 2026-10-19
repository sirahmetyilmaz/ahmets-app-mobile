import React from 'react';
import { Text, type TextProps } from 'react-native';

import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';

/** Text with the shared font-scaling cap, used by every Home section. */
export function HText(props: TextProps) {
  return <Text maxFontSizeMultiplier={uiMaxFontSizeMultiplier} {...props} />;
}
