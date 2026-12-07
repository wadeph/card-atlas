import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { emptyDraft, type Contact } from '../domain/contact';
import { checkBackupPassphrase, deriveBackupKey, readBackupArchive, saltBytes, writeBackupArchive } from './backupArchive';

const first = '10000000-0000-4000-8000-000000000001.jpg';
const second = '10000000-0000-4000-8000-000000000002.png';
const time = '2026-12-07T00:00:00.000Z';
const fixture: Contact = {
  ...emptyDraft(), id: '10000000-0000-4000-8000-000000000000', createdAt: time, updatedAt: time,
  fullName: '梁月 / Lua Liang', company: 'Fictional Technology', notes: 'First meeting / 首次会面', tags: ['试用'],
  cards: [{ id: '10000000-0000-4000-8000-000000000003', side: 'front', original: first, enhanced: second }],
};
const photo = (name: string) => Uint8Array.of(name === first ? 1 : 4, 2, 3);
const salt = Uint8Array.from({ length: saltBytes }, (_, index) => index + 1);

const cipher = (passphrase: string) => (saltBytes: Uint8Array) => {
  const key = createHash('sha256').update(passphrase).update(saltBytes).digest();
  return Promise.resolve({
    seal(plain: Uint8Array, context: Uint8Array) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(context);
      return Promise.resolve(Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
    },
    async open(sealed: Uint8Array, context: Uint8Array) {
      const cipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)).setAAD(context).setAuthTag(sealed.subarray(-16));
      return Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()]);
    },
  });
};

async function archive() {
  const parts: Uint8Array[] = [];
  await writeBackupArchive({ write: bytes => parts.push(bytes) }, [fixture], [{ name: first, size: 3 }, { name: second, size: 3 }], name => Promise.resolve(photo(name)), salt, cipher('test archive'));
  return Buffer.concat(parts);
}

function source(bytes: Uint8Array) {
  let offset = 0;
  return { size: bytes.length, read(size: number) { const result = bytes.subarray(offset, offset + size); offset += result.length; return result; } };
}

function restore(bytes: Uint8Array, password = 'test archive', maxRead = bytes.length) {
  const images = new Map<string, Uint8Array>();
  const deleted: string[] = [];
  const stream = source(bytes);
  const result = readBackupArchive({ size: stream.size, read: size => stream.read(Math.min(size, maxRead)) }, cipher(password), name => 'restore-' + name, (name, bytes) => {
    images.set(name, new Uint8Array(bytes));
    return Promise.resolve();
  }, names => names.forEach(name => { images.delete(name); deleted.push(name); }));
  return { result, images, deleted };
}

test('backup archives round-trip multilingual contacts and both card files', async () => {
  const encrypted = await archive();
  assert.ok(!encrypted.includes(Buffer.from(fixture.fullName)));
  assert.ok(!encrypted.includes(Buffer.from(first)));
  const restored = restore(encrypted, 'test archive', 37);
  const [contact] = await restored.result;
  assert.deepEqual(contact, { ...fixture, cards: [{ ...fixture.cards[0], original: 'restore-' + first, enhanced: 'restore-' + second }] });
  assert.deepEqual(restored.images.get('restore-' + first), photo(first));
  assert.deepEqual(restored.images.get('restore-' + second), photo(second));
  assert.equal(restored.deleted.length, 0);
});

test('wrong passphrases, truncation, and trailing bytes leave no restored images', async () => {
  const original = await archive();
  const wrongPassword = restore(original, 'wrong');
  await assert.rejects(wrongPassword.result, /passphrase is incorrect/);
  assert.equal(wrongPassword.images.size, 0);
  for (const bad of [original.subarray(0, original.length - 1), Buffer.concat([original, Buffer.of(1)])]) {
    const restored = restore(bad);
    await assert.rejects(restored.result, /incomplete/);
    assert.equal(restored.images.size, 0);
  }
});

test('a corrupted later photo rolls back an earlier restored photo', async () => {
  const encrypted = await archive();
  encrypted[encrypted.length - 1] ^= 1;
  const restored = restore(encrypted);
  await assert.rejects(restored.result, /incomplete/);
  assert.equal(restored.images.size, 0);
  assert.deepEqual(restored.deleted, ['restore-' + first]);
});

test('the password KDF matches Node PBKDF2-HMAC-SHA256 and enforces input bounds', async () => {
  const password = 'CardAtlas backup ✨ 2026';
  const key = await deriveBackupKey(password, salt);
  assert.deepEqual(Buffer.from(key), pbkdf2Sync(password, salt, 600_000, 32, 'sha256'));
  assert.throws(() => checkBackupPassphrase('short'), /at least 12/);
  assert.throws(() => checkBackupPassphrase('🌏'.repeat(257)), /1,024 UTF-8 bytes/);
});
