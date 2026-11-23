import React from 'react';

import { LegalScreen } from '@/components/legal/LegalScreen';
import { TERMS_SECTIONS } from '@/constants/legalTexts';

export default function KosullarScreen() {
  return <LegalScreen title="Kullanım Koşulları" sections={TERMS_SECTIONS} />;
}
