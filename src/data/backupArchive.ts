import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { contactFromPayload, type Contact } from '../domain/contact';

const utf8 = new TextEncoder();
const magic = utf8.encode('CATLAS01');
export const saltBytes = 32;
const saltOffset = magic.length;
const lengthOffset = saltOffset + saltBytes;
const headerSize = lengthOffset + 4;
const sealedOverhead = 12 + 16;
const manifestLimit = 16 * 1024 * 1024;
const imageLimit = 25 * 1024 * 1024;
const archiveLimit = 1024 * 1024 * 1024;
const assetName = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:jpg|png|heic|heif|webp|gif|bmp|tif|dng|avif)$/i;

type ByteSource = { size: number; read: (size: number) => Uint8Array };
type ByteSink = { write: (bytes: Uint8Array) => void };
type Cipher = {
  seal: (bytes: Uint8Array, context: Uint8Array) => Promise<Uint8Array>;
  open: (bytes: Uint8Array, context: Uint8Array) => Promise<Uint8Array>;
};
type CipherForSalt = (salt: Uint8Array) => Promise<Cipher>;
type MediaEntry = { name: string; size: number };
type Manifest = { contacts: Contact[]; media: MediaEntry[] };

export function checkBackupPassphrase(passphrase: string) {
  if (passphrase.length > 1024 || [...passphrase.trim()].length < 12 || utf8.encode(passphrase).length > 1024) {
    throw new Error('Choose a backup passphrase with at least 12 characters and at most 1,024 UTF-8 bytes.');
  }
}

export async function deriveBackupKey(passphrase: string, salt: Uint8Array): Promise<Uint8Array> {
  checkBackupPassphrase(passphrase);
  if (salt.length !== saltBytes) throw invalidArchive();
  const password = utf8.encode(passphrase);
  try {
    // Version 1 fixes its KDF work factor so an untrusted header cannot set it.
    return await pbkdf2Async(sha256, password, salt, { c: 600_000, dkLen: 32, asyncTick: 10 });
  } finally {
    password.fill(0);
  }
}

const invalidArchive = () => new Error('The file is incomplete or is not a supported CardAtlas backup.');

function archiveHeader(salt: Uint8Array, manifestSize: number): Uint8Array {
  if (salt.length !== saltBytes) throw invalidArchive();
  const header = new Uint8Array(headerSize);
  header.set(magic);
  header.set(salt, saltOffset);
  new DataView(header.buffer).setUint32(lengthOffset, manifestSize);
  return header;
}

function entryContext(header: Uint8Array, entry: MediaEntry, index: number): Uint8Array {
  const label = utf8.encode(`image:${index}:${entry.name}:${entry.size}`);
  const context = new Uint8Array(header.length + label.length);
  context.set(header);
  context.set(label, header.length);
  return context;
}

function mediaReferences(contacts: Contact[]): Set<string> {
  return new Set(contacts.flatMap(({ cards }) => cards.flatMap(({ original, enhanced }) => enhanced ? [original, enhanced] : [original])));
}

function wholeArchiveSize(manifestSize: number, media: MediaEntry[]) {
  const total = media.reduce((size, item) => size + item.size + sealedOverhead, headerSize + manifestSize);
  if (total > archiveLimit) throw new Error('A CardAtlas backup can contain up to 1 GiB of data.');
  return total;
}

function checkedManifest(value: unknown): Manifest {
  if (!value || typeof value !== 'object' || !('contacts' in value) || !('media' in value) || !Array.isArray(value.contacts) || !Array.isArray(value.media)) {
    throw invalidArchive();
  }
  const ids = new Set<string>();
  const contacts = value.contacts.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || !('id' in raw) || typeof raw.id !== 'string' || !('cards' in raw) || !Array.isArray(raw.cards)) throw invalidArchive();
    const id = raw.id.toLowerCase();
    if (ids.has(id)) throw invalidArchive();
    ids.add(id);
    const contact = contactFromPayload(raw, raw.id);
    if (raw.cards.length !== contact.cards.length) throw invalidArchive();
    return contact;
  });
  const references = mediaReferences(contacts);
  const media = value.media.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || !('name' in raw) || typeof raw.name !== 'string' || !assetName.test(raw.name) || !references.delete(raw.name) ||
      !('size' in raw) || typeof raw.size !== 'number' || !Number.isSafeInteger(raw.size) || raw.size < 1 || raw.size > imageLimit) throw invalidArchive();
    return { name: raw.name, size: raw.size };
  });
  if (references.size) throw invalidArchive();
  return { contacts, media };
}

function readExactly(source: ByteSource, size: number): Uint8Array {
  const first = source.read(size);
  if (first.length === size) return first;
  if (!first.length || first.length > size) throw invalidArchive();
  const bytes = new Uint8Array(size);
  bytes.set(first);
  for (let offset = first.length; offset < size;) {
    const chunk = source.read(size - offset);
    if (!chunk.length || chunk.length > size - offset) throw invalidArchive();
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function writeBackupArchive(
  sink: ByteSink, contacts: Contact[], media: MediaEntry[], readImage: (name: string) => Promise<Uint8Array>, salt: Uint8Array, cipherFor: CipherForSalt,
) {
  const manifest = utf8.encode(JSON.stringify(checkedManifest({ contacts, media })));
  try {
    if (manifest.length > manifestLimit) throw new Error('Contact details in a single backup can occupy up to 16 MiB.');
    const manifestSize = manifest.length + sealedOverhead;
    wholeArchiveSize(manifestSize, media);
    const header = archiveHeader(salt, manifestSize);
    const cipher = await cipherFor(salt);
    const sealed = await cipher.seal(manifest, header);
    if (sealed.length !== manifestSize) throw invalidArchive();
    sink.write(header);
    sink.write(sealed);
    for (const [index, entry] of media.entries()) {
      const plaintext = await readImage(entry.name);
      try {
        if (plaintext.length !== entry.size) throw new Error('A photo changed while the backup was being created. Try again.');
        const encrypted = await cipher.seal(plaintext, entryContext(header, entry, index));
        if (encrypted.length !== entry.size + sealedOverhead) throw invalidArchive();
        sink.write(encrypted);
      } finally {
        plaintext.fill(0);
      }
    }
  } finally {
    manifest.fill(0);
  }
}

export async function readBackupArchive(
  source: ByteSource, cipherFor: CipherForSalt, allocateImage: (oldName: string) => string,
  saveImage: (name: string, bytes: Uint8Array) => Promise<void>, forgetImages: (names: string[]) => void,
): Promise<Contact[]> {
  if (source.size > archiveLimit) throw new Error('A CardAtlas backup can contain up to 1 GiB of data.');
  if (!Number.isSafeInteger(source.size) || source.size < headerSize + sealedOverhead) throw invalidArchive();
  const header = readExactly(source, headerSize);
  if (!magic.every((byte, index) => header[index] === byte)) throw invalidArchive();
  const manifestSize = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(lengthOffset);
  if (manifestSize < sealedOverhead || manifestSize > manifestLimit + sealedOverhead || manifestSize > source.size - headerSize) throw invalidArchive();
  const cipher = await cipherFor(header.slice(saltOffset, lengthOffset));
  const encryptedManifest = readExactly(source, manifestSize);
  const manifestBytes = await cipher.open(encryptedManifest, header).catch(() => { throw new Error('The passphrase is incorrect or the backup is damaged.'); });
  let manifest: Manifest;
  try {
    manifest = checkedManifest(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)));
  } catch {
    throw invalidArchive();
  } finally {
    manifestBytes.fill(0);
  }
  if (wholeArchiveSize(manifestSize, manifest.media) !== source.size) throw invalidArchive();

  const renamed = new Map<string, string>();
  const staged: string[] = [];
  try {
    for (const [index, entry] of manifest.media.entries()) {
      const encrypted = readExactly(source, entry.size + sealedOverhead);
      const bytes = await cipher.open(encrypted, entryContext(header, entry, index)).catch(() => { throw invalidArchive(); });
      try {
        if (bytes.length !== entry.size) throw invalidArchive();
        const name = allocateImage(entry.name);
        staged.push(name);
        await saveImage(name, bytes);
        renamed.set(entry.name, name);
      } finally {
        bytes.fill(0);
      }
    }

    return manifest.contacts.map(contact => ({ ...contact, cards: contact.cards.map(card => ({
      ...card, original: renamed.get(card.original)!, ...(card.enhanced ? { enhanced: renamed.get(card.enhanced)! } : {}),
    })) }));
  } catch (error) {
    forgetImages(staged);
    throw error;
  }
}
