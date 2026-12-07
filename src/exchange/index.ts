import { read, utils, write, type CellObject, type WorkSheet } from '@e965/xlsx';
import { emptyDraft, type ContactDraft } from '../domain/contact';
import { contactRowsToDrafts, contactToRow, decodeCsv, encodeCsv, tableHeaders } from './table';
import { decodeVcard, encodeVcard } from './vcard';

export { exportContactBookCsv } from './table';

export type ContactFormat = 'csv' | 'xlsx' | 'vcf';

export const contactFormats = {
  csv: { extension: 'csv', mimeType: 'text/csv', label: 'CSV' },
  xlsx: { extension: 'xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Microsoft Excel (.xlsx)' },
  vcf: { extension: 'vcf', mimeType: 'text/vcard', label: 'vCard (.vcf)' },
} as const satisfies Record<ContactFormat, { extension: string; mimeType: string; label: string }>;

export function detectContactFormat(fileName: string): ContactFormat | undefined {
  const extension = fileName.trim().split('.').pop()?.toLowerCase();
  if (extension === 'vcard') return 'vcf';
  if (extension === 'csv' || extension === 'xlsx' || extension === 'vcf') return extension;
  return undefined;
}

const maxWorkbookBytes = 24 * 1024 * 1024;
const maxWorkbookExpandedBytes = 96 * 1024 * 1024;
const maxSpreadsheetColumns = 256;

function checkWorkbook(bytes: Uint8Array): void {
  if (bytes.length > maxWorkbookBytes) throw new Error('This workbook exceeds the 24 MB import limit.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const invalid = () => new Error('Choose a standard, unencrypted .xlsx workbook.');
  let footer = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      footer = offset;
      break;
    }
  }

  if (footer < 0 || view.getUint32(footer + 4, true)) throw invalid();
  const entries = view.getUint16(footer + 10, true);
  if (entries === 0 || entries > 2048 || view.getUint16(footer + 8, true) !== entries) throw invalid();
  const directorySize = view.getUint32(footer + 12, true);
  const directoryOffset = view.getUint32(footer + 16, true);
  if (directoryOffset + directorySize > footer) throw invalid();

  let offset = directoryOffset;
  let expandedBytes = 0;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > directoryOffset + directorySize || view.getUint32(offset, true) !== 0x02014b50) throw invalid();
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const expandedSize = view.getUint32(offset + 24, true);
    const localOffset = view.getUint32(offset + 42, true);
    if ((flags & 1) || localOffset + 30 + compressedSize > directoryOffset || view.getUint32(localOffset, true) !== 0x04034b50) throw invalid();
    if ((method !== 0 && method !== 8) || view.getUint16(localOffset + 6, true) !== flags || view.getUint16(localOffset + 8, true) !== method) throw invalid();
    const dataOffset = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (dataOffset + compressedSize > directoryOffset || (method === 0 && compressedSize !== expandedSize)) throw invalid();
    if (!(flags & 8) && (view.getUint32(localOffset + 18, true) !== compressedSize || view.getUint32(localOffset + 22, true) !== expandedSize)) throw invalid();
    expandedBytes += expandedSize;
    if (expandedBytes > maxWorkbookExpandedBytes) throw new Error('The workbook expands beyond the supported import size.');
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  if (offset !== directoryOffset + directorySize) throw invalid();
}

function worksheetRows(sheet: WorkSheet): string[][] {
  const populated = new Map<number, string[]>();
  for (const [address, cell] of Object.entries(sheet) as [string, CellObject][]) {
    if (!/^[A-Z]{1,3}[1-9][0-9]{0,6}$/u.test(address) || cell.f || cell.F || cell.t === 'e' || cell.v === undefined) continue;
    const { r, c } = utils.decode_cell(address);
    if (c >= maxSpreadsheetColumns) continue;
    const row = populated.get(r) ?? [];
    row[c] = cell.t === 's' ? String(cell.v) : cell.w ?? String(cell.v);
    populated.set(r, row);
  }
  return [...populated].sort(([a], [b]) => a - b).map(([, row]) => Array.from(row, (value) => value ?? ''));
}

export function exportContacts(format: 'csv' | 'vcf', contacts: readonly ContactDraft[]): string;
export function exportContacts(format: 'xlsx', contacts: readonly ContactDraft[]): Uint8Array;
export function exportContacts(format: ContactFormat, contacts: readonly ContactDraft[]): string | Uint8Array;
export function exportContacts(format: ContactFormat, contacts: readonly ContactDraft[]): string | Uint8Array {
  if (format === 'vcf') return encodeVcard(contacts);
  const rows = [tableHeaders, ...contacts.map(contactToRow)];
  if (format === 'csv') return encodeCsv(rows);

  if (rows.length > 1_048_576 || rows.some((row) => row.some((cell) => cell.length > 32_767))) {
    throw new Error('The export exceeds Excel worksheet limits. Choose CSV to keep the complete data.');
  }

  const book = utils.book_new();
  const sheet = utils.aoa_to_sheet(rows);
  sheet['!cols'] = tableHeaders.map((label) => ({ wch: label === 'Notes' ? 48 : Math.max(label.length + 3, 18) }));
  utils.book_append_sheet(book, sheet, 'Contacts');
  // SheetJS stores JavaScript strings as typed spreadsheet text cells, including +, = and leading 0.
  const data = write(book, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
  return new Uint8Array(data);
}

export function importContacts(format: ContactFormat, contents: string | Uint8Array): ContactDraft[] {
  if (format === 'xlsx') {
    const bytes = typeof contents === 'string' ? Uint8Array.from(atob(contents), (char) => char.charCodeAt(0)) : contents;
    checkWorkbook(bytes);
    const book = read(bytes, { type: 'array', cellFormula: true, cellHTML: false, bookVBA: false });
    const names = [...book.SheetNames].sort((a, b) => Number(/^contacts$/iu.test(b)) - Number(/^contacts$/iu.test(a)));
    for (const name of names) {
      const sheet = book.Sheets[name];
      if (!sheet) continue;
      const drafts = contactRowsToDrafts(worksheetRows(sheet), emptyDraft);
      if (drafts.length) return drafts;
    }
    return [];
  }

  const text = typeof contents === 'string' ? contents : new TextDecoder('utf-8').decode(contents);
  return format === 'csv' ? contactRowsToDrafts(decodeCsv(text), emptyDraft) : decodeVcard(text, emptyDraft);
}
