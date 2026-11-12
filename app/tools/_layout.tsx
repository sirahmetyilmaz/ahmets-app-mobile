import { Stack, usePathname } from 'expo-router';
import React, { useEffect } from 'react';

import { uiColors } from '@/constants/uiTheme';
import { recordRecentPathname } from '@/utils/quickAccess';

// Tool screens render their own in-page AppHeader (with an automatic back button),
// so the native stack header is hidden to avoid a duplicate "tools/<name>" title bar.
export default function ToolsLayout() {
  const pathname = usePathname();

  // Recently used (device-local, not synced).
  useEffect(() => {
    void recordRecentPathname(pathname);
  }, [pathname]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: uiColors.background },
      }}
    />
  );
}
