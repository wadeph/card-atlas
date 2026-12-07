import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, digestStringAsync, CryptoDigestAlgorithm, randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import type { ContactDraft } from '../domain/contact';
import { getDeviceKey } from './device';

const types: Record<string, string> = {
  jpg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp',
  gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', dng: 'image/x-adobe-dng', avif: 'image/avif',
};

const photoLimit = 25 * 1024 * 1024;
const safeName = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:jpg|png|heic|heif|webp|gif|bmp|tif|dng|avif)$/i;
const cardDirectory = () => new Directory(Paths.document, 'encrypted-cards');

async function mediaKey() {
  const keyMaterial = await digestStringAsync(CryptoDigestAlgorithm.SHA256, 'CardAtlas: card image encryption:v1:' + await getDeviceKey());
  return AESEncryptionKey.import(keyMaterial, 'hex');
}

export const imageContentType = (name: string) => types[name.split('.').at(-1) ?? ''] ?? 'application/octet-stream';
export const isCacheFile = (uri: string) => uri.startsWith(Paths.cache.uri.replace(/\/+$/, '') + '/');

export function references(contacts: ContactDraft[]): string[] {
  return [...new Set(contacts.flatMap(contact => contact.cards.flatMap(card => card.enhanced ? [card.original, card.enhanced] : [card.original])))];
}

function stored(name: string): File {
  if (!safeName.test(name)) throw new Error('An image reference is invalid.');
  return new File(cardDirectory(), name + '.enc');
}

export async function readImage(name: string): Promise<Uint8Array> {
  const bytes = await stored(name).bytes();
  return aesDecryptAsync(AESSealedData.fromCombined(bytes), await mediaKey(), { output: 'bytes', additionalData: nameBytes(name) });
}

function nameBytes(name: string): Uint8Array {
  return Uint8Array.from(name, character => character.charCodeAt(0));
}

export async function imageDataUri(name: string): Promise<string> {
  const bytes = await stored(name).bytes();
  const base64 = await aesDecryptAsync(AESSealedData.fromCombined(bytes), await mediaKey(), { output: 'base64', additionalData: nameBytes(name) });
  return 'data:' + imageContentType(name) + ';base64,' + base64;
}

export function hasImage(name: string): boolean { return stored(name).exists; }
export function imageByteSize(name: string): number { return Math.max(0, stored(name).size - 28); }

export function forgetImages(names: string[]) {
  for (const name of names) {
    try {
      const file = stored(name);
      if (file.exists) file.delete();
    } catch {
      // Deleting an unreferenced file can safely be retried during local data removal.
    }
  }
}

export async function saveImage(bytes: Uint8Array, name: string): Promise<void> {
  if (!bytes.byteLength || bytes.byteLength > photoLimit) throw new Error('Card photos must be between 1 byte and 25 MB.');
  const file = stored(name);
  if (file.exists) return;
  const completed = await (await aesEncryptAsync(bytes, await mediaKey(), { additionalData: nameBytes(name) })).combined();
  const directory = cardDirectory();
  directory.create({ idempotent: true, intermediates: true });
  const stagingName = randomUUID() + '.tmp';
  const staging = new File(directory, stagingName);
  staging.create();
  try {
    staging.write(completed);
    if (!file.exists) {
      try { await staging.move(file); }
      catch (error) { if (!file.exists) throw error; }
    }
  } finally {
    // move changes the File URI, so use the staging filename to avoid deleting completed data.
    const temporary = new File(directory, stagingName);
    if (temporary.exists) temporary.delete();
  }
}

export async function retainImage(uri: string, mime?: string | null, filename?: string | null): Promise<string> {
  const source = new File(uri);
  if (source.size > photoLimit) throw new Error('Choose a card photo under 25 MB.');
  const suffix = (filename || source.name).split('.').at(-1)?.toLowerCase().replace(/^jpeg$/, 'jpg').replace(/^tiff$/, 'tif');
  const extension = Object.keys(types).find(key => types[key] === mime) ?? (suffix && types[suffix] ? suffix : 'jpg');
  const name = randomUUID() + '.' + extension;
  await saveImage(await source.bytes(), name);
  return name;
}

export function clearImages() {
  const directory = cardDirectory();
  if (directory.exists) directory.delete();
}

export function pruneImages(contacts: ContactDraft[]) {
  const directory = cardDirectory();
  if (!directory.exists) return;
  const keep = new Set(references(contacts));
  for (const item of directory.list()) {
    if (!(item instanceof File)) continue;
    const name = item.name.replace(/\.enc$/, '');
    if ((safeName.test(name) && !keep.has(name)) || /^[\da-f-]+\.tmp$/i.test(name)) item.delete();
  }
}
