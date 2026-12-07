import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, getRandomBytesAsync, randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Contact } from '../domain/contact';
import { checkBackupPassphrase, deriveBackupKey, readBackupArchive, saltBytes, writeBackupArchive } from './backupArchive';
import { forgetImages, hasImage, imageByteSize, isCacheFile, readImage, references, saveImage } from './media';

const nonceSize = 12;
const tagLength = 16;

function cipherFor(passphrase: string) {
  return async (salt: Uint8Array) => {
    const derived = await deriveBackupKey(passphrase, salt);
    let key: AESEncryptionKey;
    try {
      key = await AESEncryptionKey.import(derived);
    } finally {
      derived.fill(0);
    }
    return {
      seal: async (bytes: Uint8Array, additionalData: Uint8Array) => (await aesEncryptAsync(bytes, key, { nonce: { length: nonceSize }, tagLength, additionalData })).combined(),
      open: (bytes: Uint8Array, additionalData: Uint8Array) => aesDecryptAsync(AESSealedData.fromCombined(bytes, { ivLength: nonceSize, tagLength }), key, { output: 'bytes', additionalData }),
    };
  };
}

function deleteTemp(file: File) {
  try {
    if (isCacheFile(file.uri) && file.exists) file.delete();
  } catch {
    // The OS may release a selected document or clear cache before cleanup.
  }
}

export async function shareBackup(contacts: Contact[], passphrase: string): Promise<void> {
  checkBackupPassphrase(passphrase);
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const media = references(contacts).map(name => {
    if (!hasImage(name)) throw new Error('Download the contact photos to this device before creating the backup.');
    return { name, size: imageByteSize(name) };
  });
  const file = new File(Paths.cache, `CardAtlas-${randomUUID()}.cardatlas`);
  try {
    file.create();
    const sink = file.open(FileMode.WriteOnly);
    try {
      await writeBackupArchive({ write: bytes => sink.writeBytes(bytes) }, contacts, media, readImage, await getRandomBytesAsync(saltBytes), cipherFor(passphrase));
    } finally {
      sink.close();
    }
    await Sharing.shareAsync(file.uri, { mimeType: 'application/octet-stream', UTI: 'public.data', dialogTitle: 'Save CardAtlas backup' });
  } catch (error) {
    deleteTemp(file);
    throw error;
  }
  // Some Android share targets open the URI after the share sheet closes.
  // The file remains encrypted and is removed by cache cleanup at next launch.
}

export async function chooseBackup(passphrase: string): Promise<Contact[] | null> {
  checkBackupPassphrase(passphrase);
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: false, copyToCacheDirectory: true });
  if (result.canceled) return null;
  const file = new File(result.assets[0].uri);
  try {
    const source = file.open(FileMode.ReadOnly);
    try {
      return await readBackupArchive({ size: source.size ?? file.size, read: length => source.readBytes(length) }, cipherFor(passphrase), oldName => {
        const suffix = oldName.split('.').at(-1)!.toLowerCase();
        return `${randomUUID()}.${suffix}`;
      }, (name, bytes) => saveImage(bytes, name), forgetImages);
    } finally {
      try { source.close(); } catch { /* Imported bytes have already been read. */ }
    }
  } finally {
    deleteTemp(file);
  }
}
