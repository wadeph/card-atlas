import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import { fetch } from 'expo/fetch';
import type { ContactRepository, RemoteRow } from './repository';
import { type ContactTransport } from './sync';
import { hasImage, imageByteSize, imageContentType, imageDataUri, readImage, references, saveImage } from './media';

const baseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publicKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const redirectUrl = 'cardatlas://auth/callback';
export const authStorageKey = 'sb-cardatlas-auth';

export function makeCloud(repository: ContactRepository): SupabaseClient | null {
  if (!baseUrl || !publicKey) return null;
  if (new URL(baseUrl).protocol !== 'https:') throw new Error('The cloud URL must use HTTPS.');
  if (!publicKey.startsWith('sb_publishable_')) throw new Error('Use a Supabase publishable key for the mobile app.');
  return createClient(baseUrl, publicKey, {
    auth: {
      storage: {
        getItem: key => repository.get(key),
        setItem: (key, value) => repository.set(key, value),
        removeItem: key => repository.deleteSetting(key),
      },
      storageKey: authStorageKey,
      flowType: 'pkce',
      autoRefreshToken: true, persistSession: true, detectSessionInUrl: false,
    },
  });
}

export async function oauthSignIn(client: SupabaseClient, provider: 'google' | 'apple'): Promise<void> {
  const { data, error } = await client.auth.signInWithOAuth({
    provider, options: { redirectTo: redirectUrl, skipBrowserRedirect: true },
  });
  if (error) throw error;
  if (!data.url) throw new Error('The sign-in provider returned no URL.');
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectUrl);
  if (result.type === 'success') await finishAuth(client, result.url);
}

const callbacks = new Map<string, Promise<void>>();
export function finishAuth(client: SupabaseClient, callback: string): Promise<void> {
  const url = new URL(callback);
  if (url.protocol !== 'cardatlas:' || url.hostname !== 'auth' || url.pathname !== '/callback') return Promise.resolve();
  const error = url.searchParams.get('error');
  if (error) return Promise.reject(new Error('Sign-in was declined or expired.'));
  const code = url.searchParams.get('code');
  if (!code) return Promise.resolve();
  const active = callbacks.get(code);
  if (active) return active;
  const exchange = client.auth.exchangeCodeForSession(code).then(({ error }) => {
    if (error) throw error;
  });
  callbacks.set(code, exchange);
  // The browser result and a Linking event can arrive for the same one-time code.
  const expire = () => setTimeout(() => callbacks.delete(code), 5_000);
  void exchange.then(expire, expire);
  return exchange;
}

export function makeTransport(client: SupabaseClient, userId: string): ContactTransport {
  const images = client.storage.from('card-images');
  const uploaded = new Set<string>();
  const path = (name: string) => userId + '/' + name;

  async function rpc(name: string, parameters: Record<string, unknown>): Promise<RemoteRow[]> {
    const { data, error } = await client.rpc(name, parameters);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('The sync server returned an invalid response.');
    return data as RemoteRow[];
  }

  return {
    push: async ({ contact, version, deleted }) => (await rpc('push_contact', {
      p_id: contact.id, p_payload: deleted ? null : contact, p_expected_version: version, p_deleted: deleted,
    }))[0] ?? null,
    get: async id => (await rpc('get_contact', { p_id: id }))[0] ?? null,
    pull: (after, limit) => rpc('pull_contacts', { p_after: after, p_limit: limit }),
    putImages: async contact => {
      for (const name of references([contact])) {
        if (uploaded.has(name)) continue;
        const scopedPath = path(name);
        const bytes = await readImage(name);
        const { error } = await images.upload(scopedPath, bytes.slice().buffer, {
          contentType: imageContentType(name), upsert: false, cacheControl: '0',
        });
        if (error) {
          const existing = await images.createSignedUrl(scopedPath, 30);
          if (existing.error) throw error;
        }
        uploaded.add(name);
      }
    },
    getImages: async contact => {
      for (const name of references([contact])) {
        if (hasImage(name)) continue;
        const { data, error } = await images.createSignedUrl(path(name), 60);
        if (error) throw error;
        const response = await fetch(data.signedUrl);
        if (!response.ok) throw new Error('A private card image could not be downloaded.');
        await saveImage(new Uint8Array(await response.arrayBuffer()), name);
        uploaded.add(name);
      }
    },
  };
}

export async function cloudRecognize(client: SupabaseClient, name: string): Promise<string> {
  const mime = imageContentType(name);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw new Error('Cloud OCR accepts JPEG, PNG and WebP.');
  if (imageByteSize(name) > 3 * 1024 * 1024) throw new Error('Cloud OCR accepts images up to 3 MB.');
  const base64 = (await imageDataUri(name)).split(',', 2)[1];
  const { data, error } = await client.functions.invoke('recognize-card', {
    body: { consent: true, provider: 'google-cloud-vision', imageBase64: base64 },
  });
  if (error) throw error;
  if (!data || typeof data.text !== 'string') throw new Error('Cloud OCR returned an invalid response.');
  return data.text;
}
