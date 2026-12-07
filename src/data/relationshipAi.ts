import type { SupabaseClient } from '@supabase/supabase-js';
import { File } from 'expo-file-system';
import type { Contact, TextField } from '../domain/contact';
import type { SearchPlan } from '../domain/insights';

export type CompanyResearch = {
  overview: string; headquarters: string; industry: string; products: string[]; size: string;
  officialWebsite: string; linkedin: string; news: string[]; opportunities: string[];
  sources: { title: string; url: string; retrievedAt: string }[];
  references: { field: string; index: number | null; urls: string[] }[];
};
export type MeetingAnalysis = {
  summary: string; highlights: string[]; requirements: string[]; opportunities: string[];
  actions: { item: string; owner: string; dueDate: string }[];
};
export type FollowupDraft = { subject: string; body: string };

async function invoke<T>(client: SupabaseClient, body: Record<string, unknown> | FormData): Promise<T> {
  const { data, error } = await client.functions.invoke<{ result: T }>('relationship-ai', { body });
  if (error || !data?.result) throw new Error('The AI service request failed. Check the server setup and try again.');
  return data.result;
}

export const researchCompany = (client: SupabaseClient, contact: Contact, language: 'en' | 'zh') =>
  invoke<CompanyResearch>(client, { action: 'company', consent: true, company: contact.company, website: contact.website, language });

export const summarizeMeeting = (client: SupabaseClient, transcript: string, language: 'en' | 'zh') =>
  invoke<MeetingAnalysis>(client, { action: 'meeting', consent: true, transcript, language });

export const classifyCard = (client: SupabaseClient, ocrText: string) =>
  invoke<Partial<Record<TextField, string>>>(client, { action: 'classify', consent: true, ocrText: ocrText.slice(0, 12_000) });

export const planSearch = (client: SupabaseClient, question: string, language: 'en' | 'zh') =>
  invoke<SearchPlan>(client, { action: 'search', consent: true, question, language });

export function draftFollowup(client: SupabaseClient, contact: Contact, language: 'en' | 'zh') {
  const activity = [...contact.activities].reverse().find(item => item.kind === 'meeting');
  const context = [contact.fullName, contact.company, contact.opportunity, activity?.text ?? contact.notes].filter(Boolean).join('\n').slice(0, 12_000);
  return invoke<FollowupDraft>(client, { action: 'followup', consent: true, context, language });
}

export async function transcribe(client: SupabaseClient, uri: string, name: string, mime?: string | null): Promise<string> {
  const file = new File(uri);
  const data = new FormData();
  data.append('action', 'transcribe');
  data.append('consent', 'true');
  // Expo's fetch serializes file bytes but does not accept RN's URI-only form part.
  data.append('audio', { name, type: mime || 'audio/mp4', bytes: () => file.bytes() } as unknown as Blob);
  return (await invoke<{ transcript: string }>(client, data)).transcript;
}
