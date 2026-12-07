import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { type Session, type SupabaseClient } from '@supabase/supabase-js';
import * as LocalAuthentication from 'expo-local-authentication';
import type { Contact } from '../domain/contact';
import { authStorageKey, makeCloud, makeTransport, finishAuth } from './cloud';
import { openRepository } from './device';
import { clearExports } from './exchangeFiles';
import { pruneImages } from './media';
import { type Conflict, type ContactRepository } from './repository';
import { synchronize } from './sync';
import type { Lang } from '../ui/design';
import type { Appearance } from '../ui/settings';

export function useWorkspace() {
  const [repo, setRepo] = useState<ContactRepository | null>(null);
  const [cloud, setCloud] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [language, setLanguage] = useState<Lang>('en');
  const [appearance, setAppearance] = useState<Appearance>('system');
  const [biometric, setBiometric] = useState(false);
  const [locked, setLocked] = useState(false);
  const [bootError, setBootError] = useState('');
  const [cloudError, setCloudError] = useState('');
  const [sync, setSync] = useState(false);
  const [syncOwner, setSyncOwner] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'done' | 'failed'>('idle');
  const [stageIds, setStageIds] = useState<string[]>([]);
  const [retention, setRetention] = useState(0);
  const runningSync = useRef<Promise<void> | null>(null);
  const syncAllowed = useRef(false);
  const privacy = useRef(false);
  const authenticating = useRef(false);
  const runRef = useRef<() => void>(() => {});

  const refresh = useCallback(async (repository = repo) => {
    if (!repository) return;
    const [items, issues] = await Promise.all([repository.list(), repository.conflicts()]);
    setContacts(items);
    setConflicts(issues);
  }, [repo]);

  const open = useCallback(async () => {
    setBootError('');
    try {
      const repository = await openRepository();
      const [lang, mode, useLock, enabled, owner, stages, keepDays] = await Promise.all([
        repository.get('language'), repository.get('appearance'), repository.get('bio'), repository.get('sync'),
        repository.get('syncOwner'), repository.get('stages'), repository.get('retention'),
      ]);
      setLanguage(lang === 'zh' ? 'zh' : 'en');
      setAppearance(mode === 'dark' || mode === 'light' ? mode : 'system');
      setBiometric(useLock === 'on');
      setLocked(useLock === 'on');
      privacy.current = useLock === 'on';
      setSync(enabled === 'on');
      setSyncOwner(owner);
      if (stages) setStageIds(JSON.parse(stages) as string[]);
      setRetention(Number(keepDays) || 0);
      await repository.expireClosed(Number(keepDays));
      await refresh(repository);
      try { setCloud(makeCloud(repository)); }
      catch { setCloudError('Cloud configuration requires an HTTPS URL and a Supabase publishable key.'); }
      try { clearExports(); } catch { /* An OS cache policy may remove these first. */ }
      try { pruneImages(await repository.retained()); } catch { /* Retry at next launch. */ }
      setRepo(repository);
    } catch (error) {
      setBootError(error instanceof Error ? error.message : 'Encrypted storage could not be opened.');
    }
  // Boot is independent of a subsequent repository state assignment.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void open(); }, [open]);

  useEffect(() => {
    if (!cloud) return;
    const subscription = cloud.auth.onAuthStateChange((_event, value) => setSession(value));
    const receive = ({ url }: { url: string }) => {
      void finishAuth(cloud, url).catch(() => setCloudError('Sign-in could not be completed.'));
    };
    const listener = Linking.addEventListener('url', receive);
    void Linking.getInitialURL().then(url => { if (url) receive({ url }); });
    return () => { subscription.data.subscription.unsubscribe(); listener.remove(); };
  }, [cloud]);

  const allowed = Boolean(sync && session && syncOwner === session.user.id && !locked);
  syncAllowed.current = allowed;

  const runSync = useCallback(() => {
    if (!repo || !cloud || !session || !allowed || !syncAllowed.current || runningSync.current || AppState.currentState === 'background') return;
    const uid = session.user.id;
    setSyncStatus('syncing');
    const work = synchronize(repo, makeTransport(cloud, uid)).then(() => {
      setSyncStatus('done');
    }, () => {
      setSyncStatus('failed');
    }).finally(async () => {
      runningSync.current = null;
      await refresh().catch(() => undefined);
    });
    runningSync.current = work;
  }, [repo, cloud, session, allowed, refresh]);

  runRef.current = runSync;

  useEffect(() => {
    if (!allowed) return;
    const unsubscribe = NetInfo.addEventListener(state => {
      if (state.isConnected && state.isInternetReachable !== false) runRef.current();
    });
    const timer = setInterval(() => runRef.current(), 30_000);
    return () => { unsubscribe(); clearInterval(timer); };
  }, [allowed]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background' && privacy.current && !authenticating.current) {
        syncAllowed.current = false;
        setLocked(true);
      }
      if (state === 'active') {
        if (cloud) void cloud.auth.startAutoRefresh();
        runRef.current();
      } else if (cloud) void cloud.auth.stopAutoRefresh();
    });
    return () => listener.remove();
  }, [cloud]);

  async function unlock(label: string): Promise<boolean> {
    if (authenticating.current) return false;
    authenticating.current = true;
    try {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: label, disableDeviceFallback: false });
      if (result.success) setLocked(false);
      return result.success;
    } finally { authenticating.current = false; }
  }

  async function toggleBiometric(prompt: string) {
    if (!repo) return;
    if (!biometric && (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync())) {
      throw new Error('Set up biometrics on this device first.');
    }
    if (!await unlock(prompt)) return;
    const next = !biometric;
    await repo.set('bio', next ? 'on' : 'off');
    privacy.current = next;
    setBiometric(next);
  }

  async function changeLanguage(value: Lang) {
    await repo?.set('language', value);
    setLanguage(value);
  }

  async function changeAppearance(value: Appearance) {
    await repo?.set('appearance', value);
    setAppearance(value);
  }

  async function changeStages(value: string[]) {
    await repo?.set('stages', JSON.stringify(value));
    setStageIds(value);
  }

  async function changeRetention(days: number) {
    if (!repo) return;
    await repo.set('retention', String(days));
    setRetention(days);
    const expired = await repo.expireClosed(days);
    if (expired) { await refresh(); runSync(); }
  }

  async function pauseSync() {
    syncAllowed.current = false;
    setSync(false);
    await runningSync.current;
    await repo?.set('sync', 'off');
    setSyncStatus('idle');
  }

  async function enableSync() {
    if (!repo || !session) return;
    await repo.bindOwner(session.user.id);
    await repo.set('sync', 'on');
    setSyncOwner(session.user.id);
    setSync(true);
  }

  async function signOut() {
    await pauseSync();
    if (!repo || !cloud) return;
    await cloud.auth.stopAutoRefresh();
    const { error } = await cloud.auth.signOut({ scope: 'local' });
    if (error) {
      await repo.deleteSetting(authStorageKey);
      await repo.deleteSetting(authStorageKey + '-code-verifier');
      setCloud(makeCloud(repo));
    }
    setSession(null);
  }

  async function resetSettings() {
    setLanguage('en');
    setAppearance('system');
    setBiometric(false);
    privacy.current = false;
    setLocked(false);
    setStageIds([]);
    setSyncOwner(null);
    setRetention(0);
  }

  return {
    repo, cloud, session, contacts, conflicts, language, appearance, biometric, locked, bootError, cloudError,
    sync: allowed, syncOwner, syncStatus, stageIds, retention, refresh, runSync, unlock, toggleBiometric, changeLanguage,
    changeAppearance, changeStages, changeRetention, pauseSync, enableSync, signOut, resetSettings, reopen: open,
  };
}
