import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Picker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { contactFormats, detectContactFormat, exportContactBookCsv, exportContacts, importContacts, type ContactFormat } from '../exchange';
import type { Contact } from '../domain/contact';
import { isCacheFile } from './media';

export type ExportFormat = ContactFormat | 'google' | 'outlook';

export async function shareContacts(contacts: Contact[], format: ExportFormat): Promise<void> {
  if (!await Sharing.isAvailableAsync()) throw new Error('This device does not have a share sheet.');
  const isProfile = format === 'google' || format === 'outlook';
  const { extension, mimeType } = contactFormats[isProfile ? 'csv' : format];
  const file = new File(Paths.cache, 'CardAtlas-' + new Date().toISOString().slice(0, 10) + '-' + randomUUID().slice(0, 8) + '.' + extension);
  file.create();
  try {
    file.write(isProfile ? exportContactBookCsv(format, contacts) : exportContacts(format, contacts));
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: 'CardAtlas' });
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
  // Some Android share targets claim the URI after the share sheet closes.
  // Keep the file until the next launch, when clearExports removes it.
}

export function clearExports() {
  for (const entry of Paths.cache.list()) {
    if (entry instanceof File && (/^CardAtlas-\d{4}-\d{2}-\d{2}-[\da-f]{8}\.(csv|xlsx|vcf)$/i.test(entry.name) ||
      /^CardAtlas-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.cardatlas$/i.test(entry.name))) entry.delete();
  }
}

export async function chooseContacts() {
  const result = await Picker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const [asset] = result.assets;
  const format = detectContactFormat(asset.name);
  const file = new File(asset.uri);
  try {
    if (!format) throw new Error('Choose a CSV, Excel, or vCard contact file.');
    if ((asset.size ?? file.size) > 16 * 1024 * 1024) throw new Error('Choose a contact file under 16 MB.');
    return importContacts(format, format === 'xlsx' ? await file.bytes() : await file.text());
  } finally {
    if (file.exists && isCacheFile(file.uri)) file.delete();
  }
}
