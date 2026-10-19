import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

/** '@TtsScreen:text' is a synced document (~900KB limit), so very large files are refused. */
export const MAX_IMPORT_BYTES = 1024 * 1024;

export type ImportResult =
  | { status: 'ok'; text: string; name: string; legacyEncoding: boolean }
  | { status: 'canceled' }
  | { status: 'error'; message: string };

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const decodeBase64 = (input: string): Uint8Array => {
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (let i = 0; i < clean.length; i += 1) {
    buffer = (buffer << 6) | BASE64_ALPHABET.indexOf(clean[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index] = (buffer >> bits) & 0xff;
      index += 1;
    }
  }
  return bytes.subarray(0, index);
};

// Windows-1254 (Turkish ANSI) 0x80–0x9F; 0xA0–0xFF equals Latin-1 except the six Turkish letters below.
const CP1254_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008D\u008E\u008F\u0090‘’“”•–—˜™š›œ\u009D\u009EŸ';
const CP1254_TURKISH: Record<number, string> = { 0xd0: 'Ğ', 0xdd: 'İ', 0xde: 'Ş', 0xf0: 'ğ', 0xfd: 'ı', 0xfe: 'ş' };

const decodeWindows1254 = (bytes: Uint8Array) => {
  let result = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte < 0x80) result += String.fromCharCode(byte);
    else if (byte < 0xa0) result += CP1254_HIGH[byte - 0x80];
    else result += CP1254_TURKISH[byte] || String.fromCharCode(byte);
  }
  return result;
};

/** Lets the user pick a .txt file and reads it (UTF-8, falling back to Windows-1254 for old Turkish files). */
export async function pickTextFile(): Promise<ImportResult> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['text/plain', 'text/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.[0]) return { status: 'canceled' };
    const asset = result.assets[0];
    if (typeof asset.size === 'number' && asset.size > MAX_IMPORT_BYTES) {
      return { status: 'error', message: `Dosya çok büyük (${Math.round(asset.size / 1024)} KB).` };
    }
    // iOS throws (instead of inserting U+FFFD like Android) when the file is not valid UTF-8,
    // so a failed UTF-8 read also falls back to the Windows-1254 decode below.
    let text = '';
    let utf8Failed = false;
    try {
      text = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 });
    } catch {
      utf8Failed = true;
    }
    let legacyEncoding = false;
    if (utf8Failed) {
      // Throws to the outer catch ("Dosya okunamadı.") when the file cannot be read at all.
      const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
      text = decodeWindows1254(decodeBase64(base64));
      legacyEncoding = true;
    } else if (text.includes('�')) {
      try {
        const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
        const decoded = decodeWindows1254(decodeBase64(base64));
        if (decoded.trim()) {
          text = decoded;
          legacyEncoding = true;
        }
      } catch {
        // keep the UTF-8 result
      }
    }
    text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    return { status: 'ok', text, name: asset.name || 'metin.txt', legacyEncoding };
  } catch {
    return { status: 'error', message: 'Dosya okunamadı.' };
  }
}
