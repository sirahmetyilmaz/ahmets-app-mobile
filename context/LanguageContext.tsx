import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { getStorageItem, setStorageItem } from '@/utils/storage';

type AppLanguage = 'tr' | 'en';

type Dictionary = Record<string, { tr: string; en: string }>;

const dictionary: Dictionary = {
  login_title: { tr: 'Giriş Yap', en: 'Sign In' },
  login_subtitle: { tr: 'Verilerini buluta kaydetmek için hesabınla devam et.', en: 'Continue with your account to save your data to cloud.' },
  email: { tr: 'E-posta', en: 'Email' },
  password: { tr: 'Şifre', en: 'Password' },
  forgot_password: { tr: 'Şifremi Unuttum', en: 'Forgot Password' },
  login_button: { tr: 'Giriş Yap', en: 'Sign In' },
  guest_button: { tr: 'Misafir Olarak Devam Et', en: 'Continue as Guest' },
  no_account: { tr: 'Hesabın yok mu?', en: "Don't have an account?" },
  register_link: { tr: 'Kayıt Ol', en: 'Register' },
  register_title: { tr: 'Kayıt Ol', en: 'Register' },
  register_subtitle: { tr: 'Hesap oluştur, verilerin uygulama silinse de kalsın.', en: 'Create an account and keep your data safe.' },
  confirm_password: { tr: 'Şifre Tekrar', en: 'Confirm Password' },
  register_button: { tr: 'Kayıt Ol', en: 'Register' },
  has_account: { tr: 'Zaten hesabın var mı?', en: 'Already have an account?' },
  login_link: { tr: 'Giriş Yap', en: 'Sign In' },
  tools_title: { tr: 'Araçlar', en: 'Tools' },
  account_title: { tr: 'Hesap', en: 'Account' },
  guest_session: { tr: 'Misafir Oturumu', en: 'Guest Session' },
  backup_now: { tr: 'Şimdi Buluta Yedekle', en: 'Back Up to Cloud Now' },
  backing_up: { tr: 'Yedekleniyor...', en: 'Backing up...' },
  account_menu: { tr: 'Hesap Menüsü', en: 'Account Menu' },
  change_password: { tr: 'Şifre Değiştir', en: 'Change Password' },
  logout: { tr: 'Çıkış Yap', en: 'Sign Out' },
  language: { tr: 'Dil', en: 'Language' },
};

const literalTranslations: Record<string, string> = {
  'Anasayfa': 'Home',
  'Not Defteri': 'Notes',
  'Takvim': 'Calendar',
  'Araçlar': 'Tools',
  'Sinema': 'Cinema',
  'Kitaplık': 'Library',
  'Çekiliş Yap': 'Run Draw',
  'Çekiliş': 'Draw',
  'Metin Analizi': 'Text Analysis',
  'Metin Okuma (TTS)': 'Text to Speech',
  'Kredi Kartı Asgari Ödeme': 'Minimum Credit Card Payment',
  'Kredi Kartı Gecikme': 'Credit Card Delay',
  'Taksitli Nakit Avans': 'Installment Cash Advance',
  'Çeviri': 'Translation',
  'Toplu Sil': 'Clear All',
  'Ara...': 'Search...',
  'Kaydet': 'Save',
  'Düzenle': 'Edit',
  'Sil': 'Delete',
  'İptal': 'Cancel',
  'Ekle': 'Add',
  'Tümü': 'All',
  'Film': 'Movie',
  'Dizi': 'Series',
  'Başlama': 'Start',
  'Bitiş': 'Finish',
  'Filtredekileri Sil': 'Delete Filtered',
  'Tümünü Sil': 'Delete All',
  'Yeni Kayıt Bölümünü Kapat': 'Close New Entry',
  'Kapak Öner': 'Suggest Cover',
  'Hesap Menüsü': 'Account Menu',
  'Şifre Değiştir': 'Change Password',
  'Çıkış Yap': 'Sign Out',
  'Şimdi Buluta Yedekle': 'Back Up to Cloud Now',
  'Yedekleniyor...': 'Backing up...',
  'İzleyeceğim': 'Watchlist',
  'İzliyorum': 'Watching',
  'İzledim': 'Watched',
  'Çeviri Sözlüğü': 'Translation Dictionary',
  'İngilizce → Türkçe': 'English → Turkish',
  'Türkçe → İngilizce': 'Turkish → English',
  'Aramak için kelime girin': 'Type a word to search',
  'DeepL API (Çevrimiçi)': 'DeepL API (Online)',
  'Yerel Sözlük': 'Local Dictionary',
  'Kaynak Belirleniyor...': 'Determining source...',
  'İngilizce kelime yazın...': 'Type an English word...',
  'Türkçe kelime yazın...': 'Type a Turkish word...',
  'Son Aramalar': 'Recent Searches',
  'Temizle': 'Clear',
  'Sonuç bulunamadı.': 'No results found.',
  'Aramak için kelime girin.': 'Type a word to search.',
  '⭐ Yıldızlanan Kelimelerim': '⭐ Starred Words',
  'Ayarlar': 'Settings',
  'İzin Gerekli': 'Permission Required',
  'Metin Bulunamadı': 'Text Not Found',
  'OCR Hatası': 'OCR Error',
  'Kaldırıldı': 'Removed',
  'Eklendi': 'Added',
  'Görsel Seçin': 'Select Image',
  'Kameradan Çek': 'Take Photo',
  'Galeriden Seç': 'Choose from Gallery',
  'Not yükleniyor...': 'Loading note...',
  'Yeni Not': 'New Note',
  'Not Detayı': 'Note Detail',
  'Başlık (Opsiyonel)': 'Title (Optional)',
  'Not İçeriği': 'Note Content',
  'karakter': 'characters',
  'Notunuzu buraya yazın...': 'Write your note here...',
  'Haftalık Checklist': 'Weekly Checklist',
  'Checklist Maddesi Ekle': 'Add Checklist Item',
  'Henüz checklist maddesi yok.': 'No checklist items yet.',
  'Hava Durumu': 'Weather',
  'Dışarı Çıkış Planı': 'Outing Plan',
  'Saatlik Tahminleri:': 'Hourly Forecast:',
  'Sinema Çekilişi': 'Cinema Draw',
  'Çekiliş Alanını Temizle': 'Clear Draw Area',
  'Kazanan Sayısı:': 'Winner Count:',
  'Yedek Kazanan Sayısı:': 'Backup Winner Count:',
  'ÇEKİLİŞİ YAP': 'RUN DRAW',
  'Kazananlar:': 'Winners:',
  'Yedekler:': 'Backups:',
  'ÇARKI ÇEVİR': 'SPIN WHEEL',
  'Sinema Çekilişi Kriterleri': 'Cinema Draw Criteria',
  'İçerik Türü': 'Content Type',
  'Film Süresi': 'Movie Duration',
  'Tür': 'Genre',
  'Çekilişe Aktar': 'Import to Draw',
  'Kredi Kartı Gecikme Faizi': 'Credit Card Late Interest',
  'Hesap Oluştur ve Buluta Kaydet': 'Create Account and Save to Cloud',
  'Vazgeç': 'Cancel',
  'Hata': 'Error',
  'Kaynak': 'Source',
  'Öneriler (Yerel):': 'Suggestions (Local):',
  'Resimden metin okunuyor...': 'Reading text from image...',
  'Yıllık Sabit Tarihlerim': 'My Fixed Annual Dates',
  'Bu Ay Yaklaşan Etkinlikler': 'Upcoming Events This Month',
  'Etkinlik Ekle': 'Add Event',
  'Yeni Sohbet Başlat': 'Start New Chat',
  'Sohbeti Sil': 'Delete Chat',
  'Çöp Kutusu': 'Trash',
  'Çöp Kutusu (30 gün)': 'Trash (30 days)',
  'Çöp Kutusu (' : 'Trash (',
  'Başlık': 'Title',
  'Kaydedildi': 'Saved',
  'Oluşturulma': 'Created',
  'Sabit': 'Pinned',
  'Veritabanı yükleniyor...': 'Database is loading...',
  'Okuma Hızını Seçin': 'Select Reading Speed',
  'Ortalama Hesaplama': 'Average Calculator',
  'Kredi Kartı Asgari Ödeme Hesaplama': 'Minimum Credit Card Payment Calculator',
  'Kredi Kartı Gecikme Faizi Hesaplama': 'Credit Card Late Interest Calculator',
  'Taksitli Nakit Avans Hesaplama': 'Installment Cash Advance Calculator',
  'Kitaplarım': 'My Books',
  'Yeni Kayıt': 'New Entry',
  'İçerik Tipi': 'Content Type',
  'Tür yok': 'No genre',
  'Sohbetler': 'Chats',
  'Mesajınızı yazın...': 'Type your message...',
  'Kopyalandı': 'Copied',
  'Mesaj panoya kopyalandı.': 'Message copied to clipboard.',
  'Bu sohbet': 'This chat',
  'silinecek. Emin misiniz?': 'will be deleted. Are you sure?',
  'Bugüne Özel!': 'Special for Today!',
  'Kişisel': 'Personal',
  'Yeni Geri Sayım': 'New Countdown',
  'Ayarla': 'Set',
  'Yıllık Sabit Tarihler': 'Fixed Annual Dates',
  'Her yıl tekrarlanan özel günlerinizi buradan yönetebilirsiniz.': 'You can manage your yearly recurring special days here.',
  'Yeni Sabit Gün Ekle': 'Add New Fixed Date',
  'Doğum Günü Ekle': 'Add Birthday',
  'Kendi Doğum Günüm': 'My Birthday',
  'Benim Doğum Günüm': 'My Birthday',
  'Kayıtlı Tarihler': 'Saved Dates',
  'Seçili Güne Ait Etkinlikler:': 'Events for Selected Day:',
  'Bu güne ait etkinlik bulunmamaktadır.': 'No events found for this day.',
  'Yeni Etkinlik Ekle': 'Add New Event',
  'Etkinlik Başlığı': 'Event Title',
  'Saat (opsiyonel, örn 14:30)': 'Time (optional, e.g. 14:30)',
  'Tarih': 'Date',
  'Gün': 'Day',
  'Ay': 'Month',
  'Yıl': 'Year',
  'Süre': 'Duration',
  'Tür Kategorisi': 'Genre Category',
  'Film/Dizi adı': 'Movie/Series name',
  'Yayın aralığı (2017-2020)': 'Release range (2017-2020)',
  'Sezon (3 sezon)': 'Season (3 seasons)',
  'Süre (1h 30min)': 'Duration (1h 30m)',
  'Tür (Komedi, Aksiyon)': 'Genre (Comedy, Action)',
  'Kapak URL (opsiyonel)': 'Cover URL (optional)',
  'Kapak URL': 'Cover URL',
  'Aranıyor...': 'Searching...',
  'Kapak/Detay Öner': 'Suggest Cover/Details',
  'PC’den Toplu Ekle': 'Bulk Import from PC',
  'Satır formatı: Ad | Film/Dizi | Yıl veya Aralık | Süre/Sezon | Tür | IMDb | Durum | KapakURL': 'Line format: Name | Movie/Series | Year or Range | Duration/Season | Genre | IMDb | Status | CoverURL',
  'Toplu Ekle': 'Bulk Add',
  'Eklenme': 'Added',
  'Kaydı Düzenle': 'Edit Entry',
  'Ad': 'Name',
  'Normal Çekiliş': 'Normal Draw',
  'Çarklı Çekiliş': 'Wheel Draw',
  'Manuel Kitap Ekle': 'Add Book Manually',
  'Kitap adı': 'Book title',
  'Yazar (opsiyonel)': 'Author (optional)',
  'Kategori (ör. Roman)': 'Category (e.g. Novel)',
  'Yayınevi (opsiyonel)': 'Publisher (optional)',
  'Kapak görseli URL (opsiyonel)': 'Cover image URL (optional)',
  'Türkçe': 'Turkish',
  'İngilizce': 'English',
  'Başlama/Bitiş Tarihini Temizle': 'Clear Start/Finish Dates',
  'Kitap Ekle': 'Add Book',
  'Her satır: Kitap Adı | Yazar | Tür | Yayınevi | URL': 'Each line: Book Title | Author | Genre | Publisher | URL',
  'Satırları Toplu Ekle': 'Bulk Add Lines',
  'Kitaplık içinde ara': 'Search in library',
  'Henüz bu filtreye uygun bir kitap yok.': 'No books match this filter yet.',
  'Daha Fazla Yükle': 'Load More',
  'Kitabı Düzenle': 'Edit Book',
  'Yayınevi': 'Publisher',
  'Hazır': 'Ready',
  'Notlar yüklenemedi.': 'Notes could not be loaded.',
  'Notlar kaydedilemedi!': 'Notes could not be saved!',
  'Not çöp kutusuna taşındı ✓': 'Note moved to trash ✓',
  'Not sabitlendi ✓': 'Note pinned ✓',
  'Not sabitlemesi kaldırıldı ✓': 'Note unpinned ✓',
  'Not geri yüklendi ✓': 'Note restored ✓',
  'Takvim Hatırlatmaları': 'Calendar Reminders',
  '📅 Bugünün Etkinlikleri': "📅 Today's Events",
  '📅 Yarının Etkinlikleri': "📅 Tomorrow's Events",
  'Tarih & Arşiv': 'History & Archives',
  'Siyaset & Sosyoloji': 'Politics & Sociology',
  'Felsefe & Düşünce': 'Philosophy & Thought',
  'Klasikler': 'Classics',
  'Bilim Kurgu & Fantastik': 'Science Fiction & Fantasy',
  'Roman & Edebiyat': 'Novels & Literature',
  'Türk Edebiyatı': 'Turkish Literature',
  'Biyografi & Anı': 'Biography & Memoir',
  'Bilim & Popüler Bilim': 'Science & Popular Science',
  'Psikoloji & Gelişim': 'Psychology & Self-Development',
  'Sanat & Kültür': 'Art & Culture',
  'Çocuk & Gençlik': 'Children & Youth',
  'Seyahat': 'Travel',
  'Seyahatname': 'Travelogue',
  'Polisiye': 'Crime',
  'Seyahat & Polisiye': 'Travel & Crime',
};

// Exact (trimmed) full-string lookup. Substring replacement used to mangle English
// output ("Adınız" -> "Nameınız", "Yeni Not Ekle" -> "New Note Add").
const literalTranslationMap = new Map<string, string>(
  Object.entries(literalTranslations).map(([tr, en]) => [tr.trim(), en]),
);

// Allows dynamic count suffixes such as "Çöp Kutusu (3)" -> "Trash (3)".
const COUNT_SUFFIX_PATTERN = /^(.*\S)(\s*\(\d+\))$/;

const translateLiteralToEnglish = (value: string): string => {
  const trimmed = value.trim();
  const exact = literalTranslationMap.get(trimmed);
  if (exact !== undefined) return exact;
  const countMatch = COUNT_SUFFIX_PATTERN.exec(trimmed);
  if (countMatch) {
    const base = literalTranslationMap.get(countMatch[1]);
    if (base !== undefined) return `${base}${countMatch[2]}`;
  }
  return value;
};

const LANGUAGE_STORAGE_KEY = '@Settings:language';
// Never block the UI for longer than this while reading the stored language.
const LANGUAGE_LOAD_TIMEOUT_MS = 1500;

const detectDeviceLanguage = (): AppLanguage => {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale.toLocaleLowerCase();
    return locale.startsWith('tr') ? 'tr' : 'en';
  } catch {
    return 'tr';
  }
};

type LanguageContextType = {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => Promise<void>;
  t: (key: string) => string;
  tx: (tr: string, en: string) => string;
  translateText: (value?: string | null) => string;
};

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>('tr');
  // Children are rendered only after the stored language is known, so English
  // users don't see a Turkish flash. A timeout + error fallback guarantees this
  // can never block the app.
  const [isReady, setIsReady] = useState(false);
  const userChoseLanguageRef = useRef(false);

  useEffect(() => {
    let active = true;
    const fallbackTimer = setTimeout(() => {
      if (active) setIsReady(true);
    }, LANGUAGE_LOAD_TIMEOUT_MS);

    const loadLanguage = async () => {
      let nextLanguage: AppLanguage = 'tr';
      try {
        const stored = await getStorageItem(LANGUAGE_STORAGE_KEY);
        nextLanguage = stored === 'tr' || stored === 'en' ? stored : detectDeviceLanguage();
      } catch (error) {
        console.warn('Dil tercihi okunamadı:', error);
        nextLanguage = 'tr';
      }
      clearTimeout(fallbackTimer);
      if (!active) return;
      if (!userChoseLanguageRef.current) setLanguageState(nextLanguage);
      setIsReady(true);
    };
    void loadLanguage();

    return () => {
      active = false;
      clearTimeout(fallbackTimer);
    };
  }, []);

  const setLanguage = useCallback(async (nextLanguage: AppLanguage) => {
    userChoseLanguageRef.current = true;
    setLanguageState(nextLanguage);
    await setStorageItem(LANGUAGE_STORAGE_KEY, nextLanguage);
  }, []);

  const value = useMemo<LanguageContextType>(() => {
    const t = (key: string) => {
      const entry = dictionary[key];
      if (!entry) return key;
      return entry[language];
    };
    const tx = (tr: string, en: string) => (language === 'en' ? en : tr);
    const translateText = (text?: string | null) => {
      if (!text) return '';
      if (language !== 'en') return text;
      return translateLiteralToEnglish(text);
    };
    return { language, setLanguage, t, tx, translateText };
  }, [language, setLanguage]);

  return <LanguageContext.Provider value={value}>{isReady ? children : null}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}
