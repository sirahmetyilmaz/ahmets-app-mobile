import * as FileSystem from 'expo-file-system/legacy';
import { Platform, Share } from 'react-native';

export type SaveTextFileResult = 'saved' | 'shared' | 'cancelled';

/**
 * Writes `content` to a real file and lets the user keep it:
 * - Android: asks for a folder (Storage Access Framework) and saves the file there.
 * - iOS: opens the share sheet with the file (Save to Files, AirDrop, Mail…).
 * Large contents are fine (no clipboard / message size limits).
 */
export async function saveTextFile(options: { fileName: string; content: string; mimeType: string }): Promise<SaveTextFileResult> {
  const { fileName, content, mimeType } = options;
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, '-');

  if (Platform.OS === 'android') {
    const saf = FileSystem.StorageAccessFramework;
    const permission = await saf.requestDirectoryPermissionsAsync();
    if (!permission.granted) return 'cancelled';
    const targetUri = await saf.createFileAsync(permission.directoryUri, safeName, mimeType);
    await FileSystem.writeAsStringAsync(targetUri, content, { encoding: FileSystem.EncodingType.UTF8 });
    return 'saved';
  }

  const baseDir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
  if (!baseDir) throw new Error('Dosya klasörüne erişilemedi.');
  const fileUri = `${baseDir}${safeName}`;
  await FileSystem.writeAsStringAsync(fileUri, content, { encoding: FileSystem.EncodingType.UTF8 });
  const result = await Share.share({ url: fileUri, title: safeName });
  return result.action === Share.dismissedAction ? 'cancelled' : 'shared';
}

/** Shares plain text through the system sheet (good for short notes; large texts may be cut by some apps). */
export async function shareText(message: string, title?: string): Promise<boolean> {
  const result = await Share.share(title ? { title, message } : { message });
  return result.action !== Share.dismissedAction;
}
