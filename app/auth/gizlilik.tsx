import React from 'react';

import { LegalScreen } from '@/components/legal/LegalScreen';
import { PRIVACY_SECTIONS } from '@/constants/legalTexts';

export default function GizlilikScreen() {
  return <LegalScreen title="Aydınlatma Metni ve Gizlilik Politikası" sections={PRIVACY_SECTIONS} />;
}
