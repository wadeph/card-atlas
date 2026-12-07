export const textFields = [
  'fullName', 'company', 'jobTitle', 'department', 'mobilePhone', 'officePhone', 'whatsapp',
  'email', 'website', 'address', 'country', 'city', 'linkedin', 'social', 'industry',
  'customerType', 'productInterest', 'event', 'meetingDate', 'opportunity', 'notes',
  'stage', 'followUpDate', 'dealValue', 'currency', 'relationshipStatus', 'quotation', 'qrData', 'rawText',
] as const;
export type TextField = typeof textFields[number];

export const stages = [
  'new', 'discussion', 'presentation', 'sample', 'quotation', 'negotiation', 'confirmed', 'closed',
] as const;

export interface CardImage {
  id: string;
  side: 'front' | 'back';
  original: string;
  enhanced?: string;
}

export interface ContactActivity {
  id: string;
  kind: 'meeting' | 'note' | 'call' | 'quote';
  date: string;
  text: string;
}

export type ContactDraft = Record<TextField, string> & {
  cards: CardImage[];
  tags: string[];
  groups: string[];
  favorite: boolean;
  activities: ContactActivity[];
  alternates: Partial<Record<TextField, string[]>>;
};

export type Contact = ContactDraft & { id: string; createdAt: string; updatedAt: string };

export function emptyDraft(): ContactDraft {
  const strings = Object.fromEntries(textFields.map(field => [field, ''])) as Record<TextField, string>;
  return { ...strings, stage: 'new', currency: 'USD', cards: [], tags: [], groups: [], favorite: false, activities: [], alternates: {} };
}

const unique = (values: string[]) => [...new Set(values.map(value => value.trim()).filter(Boolean))];
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const assetPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:jpg|png|heic|heif|webp|gif|bmp|tif|dng|avif)$/i;

export function createContact(draft: ContactDraft, id: string, now: string, previous?: Contact): Contact {
  return { ...cleanDraft(draft), id, createdAt: previous?.createdAt ?? now, updatedAt: now };
}

export function cleanDraft(input: ContactDraft): ContactDraft {
  const result = emptyDraft();
  for (const key of textFields) {
    if (typeof input[key] === 'string') result[key] = input[key].trim();
    if (Array.isArray(input.alternates?.[key])) result.alternates[key] = unique(input.alternates[key]!.filter(value => typeof value === 'string'));
  }
  result.currency = result.currency.toUpperCase();
  result.tags = Array.isArray(input.tags) ? unique(input.tags.filter(value => typeof value === 'string')) : [];
  result.groups = Array.isArray(input.groups) ? unique(input.groups.filter(value => typeof value === 'string')) : [];
  result.cards = Array.isArray(input.cards) ? input.cards.filter(card => card && idPattern.test(card.id) &&
    ['front', 'back'].includes(card.side) && assetPattern.test(card.original) &&
    (!card.enhanced || assetPattern.test(card.enhanced))) : [];
  result.activities = Array.isArray(input.activities) ? input.activities.filter(activity => activity &&
    idPattern.test(activity.id) && ['meeting', 'note', 'call', 'quote'].includes(activity.kind) &&
    typeof activity.date === 'string' && typeof activity.text === 'string') : [];
  result.favorite = input.favorite === true;
  return result;
}

export function contactFromPayload(input: unknown, id: string): Contact {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !idPattern.test(id)) {
    throw new Error('The contact payload is invalid.');
  }
  const row = input as Contact;
  if (row.id !== id || !Number.isFinite(Date.parse(row.createdAt)) || !Number.isFinite(Date.parse(row.updatedAt))) {
    throw new Error('The contact identity or dates are invalid.');
  }
  return { ...cleanDraft(row), id, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

export const normalText = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const phoneKey = (value: string) => value.split(/(?:ext|x|分机)/i)[0].replace(/\D/g, '').replace(/^00/, '');
const comparable = (value: string) => normalText(value).replace(/[\p{P}\p{Z}]/gu, '');

export type Duplicate = { contact: Contact; reason: 'email' | 'phone' | 'nameCompany' };
export function findDuplicates(draft: ContactDraft, contacts: Contact[], currentId?: string): Duplicate[] {
  const email = normalText(draft.email);
  const phones = [draft.mobilePhone, draft.officePhone, draft.whatsapp].map(phoneKey).filter(value => value.length >= 7);
  const name = comparable(draft.fullName);
  const company = comparable(draft.company);
  return contacts.flatMap<Duplicate>(contact => {
    if (contact.id === currentId) return [];
    if (email && [contact.email, ...(contact.alternates.email ?? [])].some(value => normalText(value) === email)) {
      return [{ contact, reason: 'email' }];
    }
    const otherPhones = [contact.mobilePhone, contact.officePhone, contact.whatsapp,
      ...(['mobilePhone', 'officePhone', 'whatsapp'] as const).flatMap(key => contact.alternates[key] ?? [])];
    if (phones.length && otherPhones.some(value => phones.includes(phoneKey(value)))) return [{ contact, reason: 'phone' }];
    if (name && company && name === comparable(contact.fullName) && company === comparable(contact.company)) {
      return [{ contact, reason: 'nameCompany' }];
    }
    return [];
  });
}

export function mergeDrafts(preferred: ContactDraft, other: ContactDraft): ContactDraft {
  const result = cleanDraft(preferred);
  for (const field of textFields) {
    const secondary = other[field];
    if (!result[field] && secondary) result[field] = secondary;
    const values = unique([...(result.alternates[field] ?? []), secondary, ...(other.alternates[field] ?? [])]);
    if (values.length) result.alternates[field] = values.filter(value => value !== result[field]);
  }
  result.cards = [...new Map([...other.cards, ...preferred.cards].map(card => [card.id, card])).values()];
  result.activities = [...new Map([...other.activities, ...preferred.activities].map(activity => [activity.id, activity])).values()];
  result.tags = unique([...preferred.tags, ...other.tags]);
  result.groups = unique([...preferred.groups, ...other.groups]);
  result.favorite = preferred.favorite || other.favorite;
  return result;
}

export const filterFields = ['country', 'company', 'industry', 'jobTitle', 'customerType', 'productInterest', 'event', 'meetingDate', 'opportunity', 'tags', 'groups'] as const;
export type FilterField = typeof filterFields[number];
export type ContactFilters = Partial<Record<FilterField, string>> & { query?: string; favorites?: boolean; recent?: boolean };

export function filterContacts(contacts: Contact[], filters: ContactFilters): Contact[] {
  const words = normalText(filters.query ?? '').trim().split(/\s+/).filter(Boolean);
  return contacts.filter(contact => {
    if (filters.favorites && !contact.favorite) return false;
    if (!filterFields.every(key => !filters[key] ||
      (Array.isArray(contact[key]) ? contact[key] : [contact[key]]).some(value => normalText(value) === normalText(filters[key]!)))) return false;
    if (!words.length) return true;
    const values = [...textFields.map(key => contact[key]), ...contact.tags, ...contact.groups,
      ...Object.values(contact.alternates).flat(), ...contact.activities.map(activity => activity.text)];
    const haystack = normalText(values.join(' '));
    return words.every(word => haystack.includes(word));
  }).sort((left, right) => filters.recent
    ? right.createdAt.localeCompare(left.createdAt)
    : left.fullName.localeCompare(right.fullName) || left.company.localeCompare(right.company));
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function todayLocal(now = new Date()): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
}
