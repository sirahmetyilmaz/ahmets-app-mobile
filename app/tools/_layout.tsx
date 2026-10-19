import { Stack } from 'expo-router';
import React from 'react';

import { uiColors } from '@/constants/uiTheme';

// Tool screens render their own in-page AppHeader (with an automatic back button),
// so the native stack header is hidden to avoid a duplicate "tools/<name>" title bar.
export default function ToolsLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: uiColors.background },
      }}
    />
  );
}
