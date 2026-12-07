import { cleanDraft, type ContactDraft } from '../domain/contact';

const columns = [
  ['fullName', 'Full Name', 'Name', 'Display Name', 'Contact Name', '姓名', '氏名'],
  ['company', 'Company', 'Organization', 'Company Name', 'Organization Name', 'Organization 1 - Name', '公司', '公司名称', '会社名'],
  ['jobTitle', 'Job Title', 'Position', 'Designation', 'Organization Title', 'Organization 1 - Title', '职位', '职务', '役職'],
  ['department', 'Department', 'Organization Department', 'Organization 1 - Department', '部门', '部署'],
  ['mobilePhone', 'Mobile Phone', 'Mobile', 'Mobile Number', 'Cell Phone', 'Cell', '手机', '手机号码', '手机号', '携帯電話'],
  ['officePhone', 'Office Phone', 'Business Phone', 'Work Phone', 'Office Tel', 'Telephone', 'Phone', 'Tel', '办公电话', '电话', '電話番号'],
  ['whatsapp', 'WhatsApp', 'WhatsApp Number', 'WhatsApp Phone'],
  ['email', 'Email', 'Email Address', 'E-mail Address', 'E-mail', '电子邮件', '邮箱', 'メールアドレス'],
  ['website', 'Website', 'Web Page', 'Web Address', 'URL', '网址', 'ウェブサイト'],
  ['address', 'Address', 'Office Address', 'Business Address', 'Work Address', 'Formatted Address', '地址', '公司地址', '住所'],
  ['country', 'Country', 'Country/Region', 'Business Country/Region', 'Business Country', '国家', '国家地区', '国'],
  ['city', 'City', 'Business City', 'Work City', '城市', '市区町村'],
  ['linkedin', 'LinkedIn', 'LinkedIn URL', 'LinkedIn Profile'],
  ['social', 'Social Profiles', 'Social', 'Social Media'],
  ['industry', 'Industry', '行业', '業種'],
  ['customerType', 'Customer Type', '客户类型'],
  ['productInterest', 'Product Interest', '感兴趣的产品'],
  ['event', 'Event', 'Exhibition', '来源展会'],
  ['meetingDate', 'Meeting Date', '会面日期'],
  ['opportunity', 'Opportunity', 'Business Opportunity', '商机'],
  ['notes', 'Notes', 'Note', 'Remarks', 'Comments', '备注', 'メモ'],
] as const satisfies readonly (readonly [keyof ContactDraft, string, ...string[]])[];

export const applicationFields = [
  ['stage', 'Pipeline Stage'],
  ['followUpDate', 'Follow-up Date'],
  ['dealValue', 'Deal Value'],
  ['currency', 'Currency'],
  ['relationshipStatus', 'Relationship Status'],
  ['quotation', 'Quotation'],
  ['qrData', 'QR Data'],
  ['rawText', 'OCR Text'],
] as const satisfies readonly (readonly [keyof ContactDraft, string])[];

export const tableHeaders = [...columns.map(([, label]) => label), ...applicationFields.map(([, label]) => label), 'Tags', 'Groups', 'Favorite', 'Alternate Values', 'Activity History'];

type AdditionalValue = readonly [label: string, value: string];
type ContactBook = 'google' | 'outlook';
type CreateDraft = () => ContactDraft;

const extraHeaders = ['Tags', 'Groups', 'Favorite', 'Labels', 'Categories', 'First Name', 'Last Name', 'Middle Name', 'Given Name', 'Family Name', '名', '姓'];
const normalizedHeader = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const recognizedHeaders = new Set([...columns.flatMap(([, ...names]) => names), ...extraHeaders, 'Organization 1 - Name', 'Company Name', 'E-mail 1 - Value', 'Phone 1 - Value'].map(normalizedHeader));

function cellGetter(headers: readonly string[], row: readonly string[]) {
  const data = new Map<string, string>();
  headers.forEach((header, i) => {
    if (row[i]?.trim()) data.set(header, row[i]);
  });
  return (...names: readonly string[]) => names.map((name) => data.get(normalizedHeader(name))).find((value) => value !== undefined) ?? '';
}

function readList(value: string): string[] {
  if (value.trimStart().startsWith('[')) {
    try {
      const items: unknown = JSON.parse(value);
      if (Array.isArray(items) && items.every((item) => typeof item === 'string')) return items;
    } catch {
      // An external category may start with a literal bracket.
    }
  }
  return value.split(/\s*:::\s*|[,;]/u).map((item) => item.trim()).filter(Boolean);
}

export function appendAdditionalValues(notes: string, entries: AdditionalValue[], used: string[]): string {
  const seen = new Set(used.filter(Boolean));
  const lines = [];
  for (const [label, value] of entries) {
    if (value && !seen.has(value)) lines.push(`${label}: ${value}`);
    seen.add(value);
  }
  return [notes, ...lines].filter(Boolean).join('\n');
}

export function hasContactData(draft: ContactDraft): boolean {
  return columns.some(([field]) => !!draft[field].trim()) || !!draft.qrData.trim();
}

export function restoreMetadata(draft: ContactDraft, alternates: string, activities: string): void {
  try { if (alternates) draft.alternates = JSON.parse(alternates) as ContactDraft['alternates']; } catch { /* Other applications may use the same column for free text. */ }
  try { if (activities) draft.activities = JSON.parse(activities) as ContactDraft['activities']; } catch { /* Other applications may use the same column for free text. */ }
  const cleaned = cleanDraft(draft);
  draft.alternates = cleaned.alternates;
  draft.activities = cleaned.activities;
}

export function contactToRow(draft: ContactDraft): string[] {
  return [
    ...columns.map(([field]) => draft[field]),
    ...applicationFields.map(([field]) => draft[field]),
    draft.tags.length ? JSON.stringify(draft.tags) : '',
    draft.groups.length ? JSON.stringify(draft.groups) : '',
    draft.favorite ? 'Yes' : '',
    Object.keys(draft.alternates).length ? JSON.stringify(draft.alternates) : '',
    draft.activities.length ? JSON.stringify(draft.activities) : '',
  ];
}

export function contactRowsToDrafts(rows: readonly (readonly string[])[], createDraft: CreateDraft): ContactDraft[] {
  const headerIndex = rows.findIndex((row, i) => i < 25 && row.some((cell) => recognizedHeaders.has(normalizedHeader(cell))));
  if (headerIndex < 0) return [];
  const headers = rows[headerIndex].map(normalizedHeader);
  const titleIsSafe = !headers.includes('firstname') && !headers.includes('lastname') && !headers.includes('givenname');

  return rows.slice(headerIndex + 1).flatMap((row) => {
    const get = cellGetter(headers, row);
    const draft = createDraft();
    for (const [field, ...aliases] of columns) draft[field] = get(...aliases);
    for (const [field, label] of applicationFields) draft[field] = get(label) || draft[field];

    const firstName = get('First Name', 'Given Name', '名');
    const lastName = get('Last Name', 'Family Name', '姓');
    const middleName = get('Middle Name', 'Additional Name');
    const easternNames = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;
    draft.fullName ||= firstName && lastName && easternNames.test(firstName + lastName)
      ? lastName + firstName
      : [firstName, middleName, lastName].filter(Boolean).join(' ');
    if (titleIsSafe) draft.jobTitle ||= get('Title');

    const emails: AdditionalValue[] = [];
    const phones: AdditionalValue[] = [];
    const websites: AdditionalValue[] = [];
    headers.forEach((header, i) => {
      const value = row[i];
      if (!value) return;
      const indexed = /^(email|phone|website)(\d+)value$/u.exec(header);
      if (indexed) {
        const [, kind, index] = indexed;
        const kindLabel = kind === 'email' ? 'Email' : kind === 'phone' ? 'Phone' : 'Website';
        const label = get(`${kind} ${index} label`, `${kind} ${index} type`);
        const entry: AdditionalValue = [label ? `${kindLabel} (${label})` : `${kindLabel} ${index}`, value];
        if (kind === 'email') emails.push(entry);
        if (kind === 'phone') phones.push(entry);
        if (kind === 'website') websites.push(entry);
      } else if (/^(?:email\d+address|alternateemail|otheremail)$/u.test(header)) {
        emails.push(['Additional email', value]);
      } else if (/^(?:businessphone\d+|homephone\d*|otherphone|primaryphone|additionalphone|businessfax|homefax|fax)$/u.test(header)) {
        phones.push(['Additional phone', value]);
      }
    });

    draft.email ||= emails[0]?.[1] ?? '';
    draft.whatsapp ||= phones.find(([label]) => /whatsapp/i.test(label))?.[1] ?? '';
    draft.mobilePhone ||= phones.find(([label]) => /mobile|cell|handy|手机|携帯/iu.test(label))?.[1] ?? '';
    draft.officePhone ||= phones.find(([label, value]) => value !== draft.mobilePhone && value !== draft.whatsapp && /work|office|business|电话|勤務/iu.test(label))?.[1]
      ?? phones.find(([, value]) => value !== draft.mobilePhone && value !== draft.whatsapp)?.[1] ?? '';
    draft.linkedin ||= websites.find(([, value]) => /(?:^|\.)linkedin\.com$/iu.test(value.replace(/^https?:\/\//iu, '').split('/')[0]))?.[1] ?? '';
    draft.website ||= websites.find(([, value]) => value !== draft.linkedin)?.[1] ?? '';

    const addressIndices = headers.flatMap((header) => /^address(\d+)(?:label|type|formatted|street|city|country)$/u.exec(header)?.[1] ?? []);
    const businessIndex = addressIndices.find((i) => /work|office|business/iu.test(get(`Address ${i} Label`, `Address ${i} Type`))) ?? addressIndices[0] ?? '1';
    draft.city ||= get(`Address ${businessIndex} City`);
    draft.country ||= get(`Address ${businessIndex} Country`);
    const street = [
      get('Business Street', 'Street', `Address ${businessIndex} Street`),
      get('Business Street 2', `Address ${businessIndex} Extended Address`),
      get('Business Street 3', `Address ${businessIndex} PO Box`),
    ].filter(Boolean);
    const region = get('Business State', 'Province', 'State', `Address ${businessIndex} Region`);
    const postalCode = get('Business Postal Code', 'Postcode', 'Postal Code', 'ZIP', `Address ${businessIndex} Postal Code`);
    draft.address ||= get(`Address ${businessIndex} Formatted`);
    if (street.length || region || postalCode) {
      draft.address ||= [...street, draft.city, region, postalCode, draft.country].filter(Boolean).join(', ');
    }
    draft.tags = readList(get('Tags', 'Categories'));
    draft.groups = readList(get('Groups', 'Labels', 'Group Membership')).filter((name) => name !== '* myContacts');
    draft.favorite = /^(yes|true|1|starred)$/iu.test(get('Favorite', 'Starred').trim());
    draft.notes = appendAdditionalValues(draft.notes, [...emails, ...phones, ...websites], [draft.email, draft.mobilePhone, draft.officePhone, draft.whatsapp, draft.website, draft.linkedin]);
    restoreMetadata(draft, get('Alternate Values'), get('Activity History'));
    return hasContactData(draft) ? [draft] : [];
  });
}

const startsFormula = (value: string) => /^[=+\-@]/u.test(value.normalize('NFKC').trimStart()) || /^[\t\r\n\0]/u.test(value);

export function encodeCsv(rows: readonly (readonly string[])[]): string {
  const cell = (value: string) => `"${(startsFormula(value) ? '\t' + value : value).replace(/"/gu, '""')}"`;
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function delimiterFor(source: string): string {
  const delimiters = [',', ';', '\t'];
  const counts = [0, 0, 0];
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === '\r' || char === '\n') {
      if (counts.some(Boolean)) break;
    }
    const index = delimiters.indexOf(char);
    if (index >= 0) counts[index]++;
  }
  return delimiters[counts.indexOf(Math.max(...counts))];
}

export function decodeCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/u, '');
  const delimiter = delimiterFor(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  let afterQuote = false;

  const finishCell = () => {
    row.push(value.startsWith('\t') && startsFormula(value.slice(1)) ? value.slice(1) : value);
    value = '';
    afterQuote = false;
  };

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char !== '"') value += char;
      else if (source[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = false;
        afterQuote = true;
      }
    } else if (char === delimiter) {
      finishCell();
    } else if (char === '\r' || char === '\n') {
      finishCell();
      rows.push(row);
      row = [];
      if (char === '\r' && source[index + 1] === '\n') index++;
    } else if (char === '"' && !value && !afterQuote) {
      quoted = true;
    } else if (afterQuote) {
      if (char.trim()) throw new Error('Invalid CSV value after closing quote.');
    } else {
      value += char;
    }
  }

  if (quoted) throw new Error('Unclosed quoted CSV field.');
  if (row.length || value || afterQuote) {
    finishCell();
    rows.push(row);
  }
  return rows;
}

export function exportContactBookCsv(target: ContactBook, contacts: readonly ContactDraft[]): string {
  if (target === 'google') {
    return encodeCsv([
      ['First Name', 'Organization Name', 'Organization Title', 'Organization Department', 'Email 1 - Label', 'Email 1 - Value',
        'Phone 1 - Label', 'Phone 1 - Value', 'Phone 2 - Label', 'Phone 2 - Value', 'Phone 3 - Label', 'Phone 3 - Value',
        'Address 1 - Label', 'Address 1 - Street', 'Address 1 - City', 'Address 1 - Country', 'Website 1 - Label', 'Website 1 - Value',
        'Website 2 - Label', 'Website 2 - Value', 'Labels', 'Notes'],
      ...contacts.map((card) => [
        card.fullName, card.company, card.jobTitle, card.department, card.email && 'Work', card.email,
        card.mobilePhone && 'Mobile', card.mobilePhone, card.officePhone && 'Work', card.officePhone, card.whatsapp && 'WhatsApp', card.whatsapp,
        card.address && 'Work', card.address, card.city, card.country, card.website && 'Work', card.website,
        card.linkedin && 'LinkedIn', card.linkedin, card.groups.join(' ::: '), card.notes,
      ]),
    ]);
  }

  return encodeCsv([
    ['First Name', 'Company', 'Job Title', 'Department', 'E-mail Address', 'Mobile Phone', 'Business Phone', 'Business Street',
      'Business City', 'Business Country/Region', 'Web Page', 'Categories', 'Notes'],
    ...contacts.map((card) => [
      card.fullName, card.company, card.jobTitle, card.department, card.email, card.mobilePhone, card.officePhone,
      card.address, card.city, card.country, card.website, card.tags.join(';'),
      appendAdditionalValues(card.notes, [['WhatsApp', card.whatsapp], ['LinkedIn', card.linkedin]], []),
    ]),
  ]);
}
