import { importContacts } from '../exchange';
import { emptyDraft, mergeDrafts, type ContactDraft, type TextField } from './contact';
import type { Recognition } from './recognition';

const contactFields = ['fullName', 'company', 'jobTitle', 'department', 'mobilePhone', 'officePhone', 'whatsapp',
  'email', 'website', 'address', 'country', 'city', 'linkedin', 'social'] as const;

export function applyQrDetails(recognition: Recognition, codes: string[]): Recognition {
  let draft = recognition.draft;
  const confidence = { ...recognition.confidence };
  for (const code of codes.slice(0, 10)) {
    const details = qrDetails(code);
    if (!details) continue;
    for (const field of contactFields) if (!draft[field] && details[field]) confidence[field] = 'review';
    draft = mergeDrafts(draft, details);
  }
  return { draft, confidence };
}

function qrDetails(code: string): ContactDraft | null {
  const text = code.trim();
  if (text.length > 12_000) return null;
  if (/^BEGIN:VCARD/i.test(text)) {
    try { return importContacts('vcf', text)[0] ?? null; }
    catch { return null; }
  }
  const draft = emptyDraft();
  if (/^MECARD:/i.test(text)) {
    const mappings: Record<string, TextField> = { N: 'fullName', ORG: 'company', TEL: 'mobilePhone', EMAIL: 'email', URL: 'website', ADR: 'address' };
    for (const match of text.slice(7).matchAll(/([a-z]+):((?:\\.|[^;\\])*)[;]?/giu)) {
      const field = mappings[match[1].toUpperCase()];
      if (!field || draft[field]) continue;
      const value = match[2].replace(/\\([;,\\])/g, '$1').trim();
      draft[field] = field === 'fullName' ? value.split(',').reverse().join(' ').trim() : value;
    }
    return draft;
  }
  if (/^https?:\/\//i.test(text) && !/\s/.test(text)) {
    try {
      const url = new URL(text);
      if (url.username || url.password || !url.hostname.includes('.')) return null;
      const host = url.hostname.toLowerCase();
      if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) draft.linkedin = text;
      else if (host === 'wa.me' && /^\/\d{7,15}$/.test(url.pathname)) draft.whatsapp = '+' + url.pathname.slice(1);
      else draft.website = text;
      return draft;
    } catch { return null; }
  }
  return null;
}
