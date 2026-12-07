import type { ContactDraft } from '../domain/contact';
import { appendAdditionalValues, applicationFields, hasContactData, restoreMetadata } from './table';

const escapeText = (value: string) => value.replace(/\\/gu, '\\\\').replace(/\r\n|\r|\n/gu, '\\n').replace(/[,;]/gu, '\\$&');
const unescapeText = (value: string) => value.replace(/\\([nN,;:\\])/gu, (_, char: string) => /[nN]/u.test(char) ? '\n' : char);
const uriValue = (value: string) => value.replace(/\r/gu, '%0D').replace(/\n/gu, '%0A');
const customProperty = (label: string) => `X-CARDATLAS-${label.toUpperCase().replace(/[^A-Z0-9]+/gu, '-')}`;

function fold(line: string): string {
  let bytes = 0;
  let result = '';
  for (const char of line) {
    const point = char.codePointAt(0)!;
    const width = point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
    if (bytes + width > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += width;
  }
  return result;
}

export function encodeVcard(contacts: readonly ContactDraft[]): string {
  return contacts.map((draft) => {
    const name = escapeText(draft.fullName || draft.company || draft.email || draft.officePhone || draft.mobilePhone || draft.whatsapp);
    const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:;${name};;;`, `FN:${name}`, `X-CARDATLAS-FULL-NAME:${escapeText(draft.fullName)}`];
    const text = (property: string, value: string) => {
      if (value) lines.push(`${property}:${escapeText(value)}`);
    };
    const uri = (property: string, value: string) => {
      if (value) lines.push(`${property}:${uriValue(value)}`);
    };
    if (draft.company || draft.department) lines.push(`ORG:${escapeText(draft.company)};${escapeText(draft.department)}`);
    text('TITLE', draft.jobTitle);
    text('TEL;TYPE=CELL', draft.mobilePhone);
    text('TEL;TYPE=WORK,VOICE', draft.officePhone);
    text('X-WHATSAPP', draft.whatsapp);
    text('EMAIL;TYPE=INTERNET,WORK', draft.email);
    uri('URL', draft.website);
    if (draft.address || draft.city || draft.country) {
      lines.push(`ADR;TYPE=WORK:;;${escapeText(draft.address)};${escapeText(draft.city)};;;${escapeText(draft.country)}`);
    }
    uri('X-SOCIALPROFILE;TYPE=linkedin', draft.linkedin);
    if (draft.tags.length) lines.push(`CATEGORIES:${draft.tags.map(escapeText).join(',')}`);
    if (draft.groups.length) lines.push(`X-CARDATLAS-GROUPS:${draft.groups.map(escapeText).join(',')}`);
    text('NOTE', draft.notes);
    text('X-CARDATLAS-SOCIAL', draft.social);
    text('X-CARDATLAS-INDUSTRY', draft.industry);
    text('X-CARDATLAS-CUSTOMER-TYPE', draft.customerType);
    text('X-CARDATLAS-PRODUCT-INTEREST', draft.productInterest);
    text('X-CARDATLAS-EVENT', draft.event);
    text('X-CARDATLAS-MEETING-DATE', draft.meetingDate);
    text('X-CARDATLAS-OPPORTUNITY', draft.opportunity);
    if (draft.favorite) lines.push('X-CARDATLAS-FAVORITE:TRUE');
    if (Object.keys(draft.alternates).length) text('X-CARDATLAS-ALTERNATES', JSON.stringify(draft.alternates));
    if (draft.activities.length) text('X-CARDATLAS-ACTIVITIES', JSON.stringify(draft.activities));
    for (const [field, label] of applicationFields) text(customProperty(label), draft[field]);
    lines.push('END:VCARD');
    return lines.map(fold).join('\r\n') + '\r\n';
  }).join('');
}

type VcardProperty = { name: string; group: string; params: string; value: string };

function unfold(text: string): string[] {
  const result: string[] = [];
  for (const line of text.replace(/^\uFEFF/u, '').split(/\r\n|\n|\r/u)) {
    const previous = result[result.length - 1];
    const quotedPrintable = previous && /;ENCODING=QUOTED-PRINTABLE/i.test(previous.slice(0, previous.indexOf(':')));
    if (quotedPrintable && previous.endsWith('=')) result[result.length - 1] = previous.slice(0, -1) + line.replace(/^\s/u, '');
    else if (previous !== undefined && /^[ \t]/u.test(line)) result[result.length - 1] = previous + line.slice(1);
    else result.push(line);
  }
  return result;
}

function parseProperty(line: string): VcardProperty | undefined {
  const match = /^(?:(?<group>[\w-]+)\.)?(?<name>[\w-]+)(?<params>(?:"[^"]*"|[^:"])*):(?<value>.*)$/su.exec(line)?.groups;
  if (!match) return undefined;
  return { group: match.group ?? '', name: match.name.toUpperCase(), params: match.params, value: match.value };
}

function splitText(value: string, delimiter: ',' | ';'): string[] {
  const parts: string[] = [];
  let item = '';
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === '\\' && index + 1 < value.length) item += char + value[++index];
    else if (char === delimiter) {
      parts.push(item);
      item = '';
    } else item += char;
  }
  parts.push(item);
  return parts;
}

function propertyText(property: VcardProperty | undefined, value = property?.value ?? ''): string {
  if (!property || !/;ENCODING=QUOTED-PRINTABLE/i.test(property.params)) return unescapeText(value);
  return unescapeText(value.replace(/(?:=[\dA-F]{2})+/giu, (group) => {
    if (!/;CHARSET=(?:ISO-8859-1|LATIN-1)/iu.test(property.params)) {
      try {
        return decodeURIComponent(group.replace(/=/gu, '%'));
      } catch {
        // Legacy vCard 2.1 exports sometimes omit their single-byte character set.
      }
    }
    return group.replace(/=([\dA-F]{2})/giu, (_, byte: string) => String.fromCharCode(Number.parseInt(byte, 16)));
  }));
}

function structured(property: VcardProperty | undefined, delimiter: ',' | ';' = ';'): string[] {
  return splitText(property?.value ?? '', delimiter).map((value) => propertyText(property, value));
}

function parseCard(properties: VcardProperty[], draft: ContactDraft): ContactDraft {
  const labels = new Map(properties.filter(({ name }) => name === 'X-ABLABEL').map((property) => [property.group, propertyText(property)]));
  const field = (property: string) => properties.find(({ name }) => name === property);
  const value = (property: string) => propertyText(field(property));
  const label = (property: VcardProperty) => `${property.params} ${labels.get(property.group) ?? ''}`;
  const ownFormat = !!field('X-CARDATLAS-FULL-NAME');
  const [last, first, middle] = structured(field('N'));
  draft.fullName = ownFormat ? value('X-CARDATLAS-FULL-NAME') : value('FN') || [first, middle, last].filter(Boolean).join(' ');
  const [organization, ...departments] = structured(field('ORG'));
  draft.company = organization;
  draft.department = departments.filter(Boolean).join(' / ');
  draft.jobTitle = value('TITLE') || value('ROLE');

  const phones = properties.filter(({ name }) => name === 'TEL').map((property) => [label(property), propertyText(property).replace(/^tel:/iu, '')] as const);
  const emails = properties.filter(({ name }) => name === 'EMAIL').map((property) => [label(property), propertyText(property).replace(/^mailto:/iu, '')] as const);
  const websites = properties.filter(({ name }) => name === 'URL').map((property) => [label(property), propertyText(property)] as const);
  draft.mobilePhone = phones.find(([type]) => /cell|mobile/iu.test(type))?.[1] ?? '';
  draft.whatsapp = value('X-WHATSAPP') || phones.find(([type]) => /whatsapp/iu.test(type))?.[1] || '';
  draft.officePhone = phones.find(([type, phone]) => /work|office|business/iu.test(type) && !/fax/iu.test(type) && (ownFormat || (phone !== draft.mobilePhone && phone !== draft.whatsapp)))?.[1]
    ?? phones.find(([type, phone]) => !/fax/iu.test(type) && phone !== draft.mobilePhone && phone !== draft.whatsapp)?.[1] ?? '';
  draft.email = emails.find(([type]) => /work|pref/iu.test(type))?.[1] ?? emails[0]?.[1] ?? '';
  draft.linkedin = propertyText(properties.find((property) => property.name === 'X-SOCIALPROFILE' && /linkedin/i.test(label(property))))
    || websites.find(([, url]) => /(?:^|\.)linkedin\.com$/iu.test(url.replace(/^https?:\/\//iu, '').split('/')[0]))?.[1] || '';
  draft.website = websites.find(([, url]) => ownFormat || url !== draft.linkedin)?.[1] ?? '';

  const addresses = properties.filter(({ name }) => name === 'ADR');
  const [poBox, extended, street, city, region, postalCode, country] = structured(addresses.find((property) => /work/iu.test(label(property))) ?? addresses[0]);
  const descriptiveAddress = [poBox, extended, street, city, region, postalCode, country].filter(Boolean).join(', ');
  draft.address = value('LABEL') || (ownFormat ? street : descriptiveAddress) || '';
  draft.city = city ?? '';
  draft.country = country ?? '';
  draft.social = value('X-CARDATLAS-SOCIAL') || properties.filter((property) => property.name === 'X-SOCIALPROFILE' && !/linkedin/i.test(label(property))).map((property) => propertyText(property)).join('\n');
  draft.industry = value('X-CARDATLAS-INDUSTRY');
  draft.customerType = value('X-CARDATLAS-CUSTOMER-TYPE');
  draft.productInterest = value('X-CARDATLAS-PRODUCT-INTEREST');
  draft.event = value('X-CARDATLAS-EVENT');
  draft.meetingDate = value('X-CARDATLAS-MEETING-DATE');
  draft.opportunity = value('X-CARDATLAS-OPPORTUNITY');
  draft.tags = properties.filter(({ name }) => name === 'CATEGORIES').flatMap((entry) => structured(entry, ',').filter(Boolean));
  draft.groups = structured(field('X-CARDATLAS-GROUPS'), ',').filter(Boolean);
  draft.favorite = /^true$/iu.test(value('X-CARDATLAS-FAVORITE'));
  draft.notes = appendAdditionalValues(value('NOTE'), [
    ...phones.map(([, phone]) => ['Additional phone', phone] as const),
    ...emails.map(([, email]) => ['Additional email', email] as const),
    ...websites.map(([, url]) => ['Additional website', url] as const),
  ], [draft.mobilePhone, draft.officePhone, draft.whatsapp, draft.email, draft.website, draft.linkedin]);
  for (const [key, customLabel] of applicationFields) draft[key] = value(customProperty(customLabel)) || draft[key];
  restoreMetadata(draft, value('X-CARDATLAS-ALTERNATES'), value('X-CARDATLAS-ACTIVITIES'));
  return draft;
}

export function decodeVcard(text: string, createDraft: () => ContactDraft): ContactDraft[] {
  const drafts: ContactDraft[] = [];
  let active: VcardProperty[] | undefined;
  for (const line of unfold(text)) {
    if (/^BEGIN:VCARD\s*$/iu.test(line)) active = [];
    else if (active && /^END:VCARD\s*$/iu.test(line)) {
      const draft = parseCard(active, createDraft());
      if (hasContactData(draft)) drafts.push(draft);
      active = undefined;
    } else if (active) {
      const property = parseProperty(line);
      if (property) active.push(property);
    }
  }
  return drafts;
}
