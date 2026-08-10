import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  InteractionManager,
  Keyboard,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useLanguage } from '@/context/LanguageContext';
import { appendArchiveItems, createArchiveItem } from '@/utils/archive';
import { getStorageJson, setStorageJson } from '@/utils/storage';

export const BOOKS_STORAGE_KEY = '@Kitaplik:books';
export const BOOKS_PAGE_SIZE = 16;
export const STORAGE_WRITE_DELAY_MS = 120;

export type BookStatus = 'Okuyacağım' | 'Okuyorum' | 'Okudum';
export type StatusFilter = 'Tümü' | BookStatus;
export type SortMode = 'newest' | 'oldest' | 'title' | 'author' | 'favoriteFirst' | 'rereadFirst';
export type DatePickerMode = 'manualStart' | 'manualEnd' | 'bookStart' | 'bookEnd' | null;
export type CoverLanguageFilter = 'all' | 'tur' | 'eng';
export type EntryFormMode = 'quick' | 'detail' | 'bulk';
export type CoverSuggestion = {
  id: string;
  url: string;
  title: string;
  subtitle: string;
  author?: string;
  publisher?: string;
  category?: string;
};
export type OpenLibraryDoc = {
  cover_i?: number;
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  publisher?: string[];
  subject?: string[];
};

export interface BookItem {
  id: string;
  title: string;
  author?: string;
  category: string;
  publisher?: string;
  status: BookStatus;
  coverUrl?: string;
  personalRating?: number;
  isFavorite?: boolean;
  wouldRevisit?: boolean;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export type BookChipOption = {
  key: string;
  label: string;
};

export const BOOK_STATUSES: BookStatus[] = ['Okuyacağım', 'Okuyorum', 'Okudum'];
export const STATUS_FILTERS: StatusFilter[] = ['Tümü', ...BOOK_STATUSES];
export const PRESET_BOOK_CATEGORIES = [
  'Tarih & Arşiv',
  'Siyaset & Sosyoloji',
  'Felsefe & Düşünce',
  'Klasikler',
  'Bilim Kurgu & Fantastik',
  'Roman & Edebiyat',
  'Türk Edebiyatı',
  'Biyografi & Anı',
  'Bilim & Popüler Bilim',
  'Psikoloji & Gelişim',
  'Sanat & Kültür',
  'Çocuk & Gençlik',
  'Seyahatname',
  'Polisiye',
] as const;

export const repairLegacyMojibake = (value: string) =>
  value
    .replace(/\u00c4\u0178/g, 'ğ')
    .replace(/\u00c4\u00b1/g, 'ı')
    .replace(/\u00c4\u00b0/g, 'İ')
    .replace(/\u00c5\u0178/g, 'ş')
    .replace(/\u00c5\u017d/g, 'Ş')
    .replace(/\u00c3\u00bc/g, 'ü')
    .replace(/\u00c3\u0153/g, 'Ü')
    .replace(/\u00c3\u00b6/g, 'ö')
    .replace(/\u00c3\u2013/g, 'Ö')
    .replace(/\u00c3\u00a7/g, 'ç')
    .replace(/\u00c3\u2021/g, 'Ç');

export const normalizeStatus = (status?: string): BookStatus => {
  const repairedStatus = repairLegacyMojibake(status || '');
  if (repairedStatus === 'Okuyorum' || repairedStatus === 'Okudum') return repairedStatus;
  return 'Okuyacağım';
};

export const formatDateTime = (timestamp?: number) => {
  if (!timestamp) return '-';
  return new Date(timestamp).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const normalizePersonalRating = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const normalized = Math.round(value);
    return normalized >= 1 && normalized <= 10 ? normalized : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const numeric = Number(trimmed.replace(',', '.'));
    if (!Number.isFinite(numeric)) return undefined;
    const normalized = Math.round(numeric);
    return normalized >= 1 && normalized <= 10 ? normalized : undefined;
  }
  return undefined;
};

export const getNextStatus = (status: BookStatus): BookStatus => {
  const currentIndex = BOOK_STATUSES.indexOf(status);
  return BOOK_STATUSES[(currentIndex + 1) % BOOK_STATUSES.length];
};

export const getBookStatusLabel = (status: BookStatus, tx: (tr: string, en: string) => string) =>
  tx(status, status === 'Okuyacağım' ? 'To Read' : status === 'Okuyorum' ? 'Reading' : 'Read');

export const normalizeCoverUrl = (coverUrl?: string) => {
  if (typeof coverUrl !== 'string') return undefined;
  const trimmed = coverUrl.trim().replace(/^`+|`+$/g, '').replace(/^"+|"+$/g, '').replace(/^'+|'+$/g, '');
  if (!trimmed) return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed.replace('http://', 'https://');
};

export const normalizeDate = (value?: number) =>
  typeof value === 'number' && !Number.isNaN(value) && value > 0 ? value : undefined;

export const getFirstString = (value?: string[]) => {
  if (!Array.isArray(value)) return undefined;
  const first = value.find((item) => typeof item === 'string' && item.trim().length > 0);
  return first?.trim();
};

export const dedupeCoverSuggestions = (rows: CoverSuggestion[]) => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.url}|${row.title.toLocaleLowerCase('tr-TR')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export type ParsedBulkBookLine = {
  title: string;
  author?: string;
  category?: string;
  publisher?: string;
  coverUrl?: string;
};

export const parseBulkBookLine = (rawLine: string): ParsedBulkBookLine | null => {
  const line = rawLine.trim();
  if (!line) return null;

  const parts = line.split(/\s*[|\t;]\s*/).map((part) => part.trim());
  if (parts.length === 0) return null;

  const title = parts[0] || '';
  if (!title) return null;

  const author = parts[1] || undefined;
  const category = parts[2] || undefined;
  const publisher = parts[3] || undefined;
  const coverUrl = parts[4] || undefined;

  return {
    title,
    author,
    category,
    publisher,
    coverUrl,
  };
};

export const normalizeCategoryKey = (value: string) =>
  value
    .toLocaleLowerCase('tr-TR')
    .replace(/&/g, ' ve ')
    .replace(/[^a-z0-9çğıöşü\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const PRESET_CATEGORY_INDEX = new Map<string, string>(
  PRESET_BOOK_CATEGORIES.map((category) => [normalizeCategoryKey(category), category])
);

export const CATEGORY_ALIAS_INDEX = new Map<string, string>([
  ['history archives', 'Tarih & Arşiv'],
  ['politics sociology', 'Siyaset & Sosyoloji'],
  ['philosophy thought', 'Felsefe & Düşünce'],
  ['classics', 'Klasikler'],
  ['science fiction fantasy', 'Bilim Kurgu & Fantastik'],
  ['novels literature', 'Roman & Edebiyat'],
  ['turkish literature', 'Türk Edebiyatı'],
  ['biography memoir', 'Biyografi & Anı'],
  ['science popular science', 'Bilim & Popüler Bilim'],
  ['psychology self development', 'Psikoloji & Gelişim'],
  ['art culture', 'Sanat & Kültür'],
  ['children youth', 'Çocuk & Gençlik'],
  ['travelogue', 'Seyahatname'],
  ['travel', 'Seyahatname'],
  ['crime', 'Polisiye'],
  ['seyahat', 'Seyahatname'],
  ['seyahatname', 'Seyahatname'],
  ['polisiye', 'Polisiye'],
]);

export const resolvePresetCategory = (value?: string) => {
  if (!value || !value.trim()) return undefined;
  const normalized = normalizeCategoryKey(value);
  return PRESET_CATEGORY_INDEX.get(normalized) || CATEGORY_ALIAS_INDEX.get(normalized);
};

export const resolvePresetCategories = (value?: string, fallback?: string) => {
  const valuesToParse = [value, fallback].filter((item): item is string => Boolean(item && item.trim()));
  const resolved = new Set<string>();

  valuesToParse.forEach((candidate) => {
    const directMatch = resolvePresetCategory(candidate);
    if (directMatch) {
      resolved.add(directMatch);
      return;
    }

    candidate
      .split('/')
      .map((segment) => segment.trim())
      .filter(Boolean)
      .forEach((segment) => {
        const segmentDirect = resolvePresetCategory(segment);
        if (segmentDirect) {
          resolved.add(segmentDirect);
          return;
        }

        let segmentMatched = false;
        const ampPieces = segment.split(/\s+&\s+/).map((part) => part.trim()).filter(Boolean);
        if (ampPieces.length > 1) {
          ampPieces.forEach((piece) => {
            const pieceMatch = resolvePresetCategory(piece);
            if (pieceMatch) {
              resolved.add(pieceMatch);
              segmentMatched = true;
            }
          });
        }

        if (!segmentMatched) {
          const normalizedSegment = normalizeCategoryKey(segment);
          PRESET_BOOK_CATEGORIES.forEach((presetCategory) => {
            if (normalizedSegment.includes(normalizeCategoryKey(presetCategory))) {
              resolved.add(presetCategory);
              segmentMatched = true;
            }
          });
        }
      });
  });

  return [...resolved];
};

export const splitCategoryTokens = (value?: string) =>
  (value || '')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);

export const inferDatesByStatus = (status: BookStatus, startedAt?: number, finishedAt?: number) => {
  if (status === 'Okudum') {
    const normalizedStart = startedAt || finishedAt || Date.now();
    const normalizedFinish = finishedAt || Date.now();
    return {
      startedAt: normalizedStart,
      finishedAt: normalizedFinish >= normalizedStart ? normalizedFinish : normalizedStart,
    };
  }
  if (status === 'Okuyorum') {
    return {
      startedAt: startedAt || Date.now(),
      finishedAt: undefined,
    };
  }
  return {
    startedAt,
    finishedAt: undefined,
  };
};

export const normalizeBook = (book: Partial<BookItem>): BookItem | null => {
  const title = typeof book.title === 'string' ? book.title.trim() : '';
  if (!title) return null;
  const author = typeof book.author === 'string' ? book.author.trim() : '';
  const category = typeof book.category === 'string' && book.category.trim().length > 0
    ? repairLegacyMojibake(book.category.trim())
    : 'Genel';
  const publisher = typeof book.publisher === 'string' ? book.publisher.trim() : '';
  const createdAt =
    typeof book.createdAt === 'number' && !Number.isNaN(book.createdAt)
      ? book.createdAt
      : Date.now();
  const startedAt = normalizeDate(book.startedAt);
  const finishedAt = normalizeDate(book.finishedAt);
  const inferredDates = inferDatesByStatus(normalizeStatus(book.status), startedAt, finishedAt);

  return {
    id: typeof book.id === 'string' ? book.id : `${Date.now()}-${Math.random()}`,
    title,
    author: author || undefined,
    category,
    publisher: publisher || undefined,
    status: normalizeStatus(book.status),
    coverUrl: normalizeCoverUrl(book.coverUrl),
    personalRating: normalizeStatus(book.status) === 'Okuyacağım' ? undefined : normalizePersonalRating(book.personalRating),
    isFavorite: Boolean(book.isFavorite),
    wouldRevisit: normalizeStatus(book.status) === 'Okuyacağım' ? false : Boolean(book.wouldRevisit),
    createdAt,
    startedAt: inferredDates.startedAt,
    finishedAt: inferredDates.finishedAt,
  };
};


