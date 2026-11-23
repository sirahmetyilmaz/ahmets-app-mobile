// Account deletion: removes every Firestore document this app keeps under users/{uid}.
// Kept BYTE-IDENTICAL with recto/utils/accountDeletionCore.ts (check with Get-FileHash).
// Reads come from the server (never the offline cache) so nothing is missed; offline it throws.
import { collection, doc, getDocsFromServer, writeBatch } from 'firebase/firestore';
import type { DocumentReference, Firestore } from 'firebase/firestore';

export type AccountDataLocations = {
  /** Sub-collections under users/{uid} whose documents are deleted directly. */
  collectionIds: string[];
  /** keyVersions/{id} documents whose "versions" sub-collection is deleted. */
  keyVersionDocIds: string[];
};

const BATCH_LIMIT = 400;

export const deleteUserCloudData = async (
  firestore: Firestore,
  uid: string,
  locations: AccountDataLocations,
  onProgress?: (deleted: number, total: number) => void
) => {
  const userRef = doc(firestore, 'users', uid);
  const refs: DocumentReference[] = [];

  const plainCollections = await Promise.all(
    [...new Set(locations.collectionIds)].map((collectionId) => getDocsFromServer(collection(userRef, collectionId)))
  );
  plainCollections.forEach((snapshot) => snapshot.forEach((docSnap) => refs.push(docSnap.ref)));

  const backups = await getDocsFromServer(collection(userRef, 'backups'));
  const backupItems = await Promise.all(backups.docs.map((backupDoc) => getDocsFromServer(collection(backupDoc.ref, 'items'))));
  backupItems.forEach((snapshot) => snapshot.forEach((docSnap) => refs.push(docSnap.ref)));
  backups.forEach((backupDoc) => refs.push(backupDoc.ref));

  const listedKeyVersionDocs = await getDocsFromServer(collection(userRef, 'keyVersions'));
  const keyVersionDocIds = [...new Set([...locations.keyVersionDocIds, ...listedKeyVersionDocs.docs.map((docSnap) => docSnap.id)])];
  const versions = await Promise.all(
    keyVersionDocIds.map((id) => getDocsFromServer(collection(userRef, 'keyVersions', id, 'versions')))
  );
  versions.forEach((snapshot) => snapshot.forEach((docSnap) => refs.push(docSnap.ref)));
  listedKeyVersionDocs.forEach((docSnap) => refs.push(docSnap.ref));

  // The profile document goes last, so a half-finished run can simply be repeated.
  refs.push(userRef);

  let deleted = 0;
  for (let start = 0; start < refs.length; start += BATCH_LIMIT) {
    const batch = writeBatch(firestore);
    const chunk = refs.slice(start, start + BATCH_LIMIT);
    chunk.forEach((ref) => batch.delete(ref));
    await batch.commit();
    deleted += chunk.length;
    onProgress?.(deleted, refs.length);
  }
  return deleted;
};
