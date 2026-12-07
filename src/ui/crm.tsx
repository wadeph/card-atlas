import React, { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emptyDraft, type Contact, type ContactDraft } from '../domain/contact';
import { Button, Chip, Field, Panel, Text, useDesign, wrap } from './design';
import { label } from './labels';

type Provider = 'hubspot' | 'salesforce' | 'dynamics';
type Status = { connected: boolean; configured: boolean; connectedAt?: string };
type PullPage = { contacts: { contact: Record<string, unknown>; externalId: string }[]; nextCursor: string };
const providers: [Provider, string][] = [['hubspot', 'HubSpot'], ['salesforce', 'Salesforce'], ['dynamics', 'Microsoft Dynamics 365']];
const mappingFields = ['fullName', 'company', 'jobTitle', 'department', 'mobilePhone', 'officePhone', 'whatsapp', 'email',
  'website', 'address', 'city', 'country', 'industry'] as const;
type Mapping = Partial<Record<typeof mappingFields[number], string>>;

export function CrmScreen({ client, contacts, onClose, receive, fail, getSetting, setSetting }: {
  client: SupabaseClient; contacts: Contact[]; onClose: () => void; receive: (drafts: ContactDraft[]) => Promise<number>;
  fail: (error: unknown) => void;
  getSetting: (name: string) => Promise<string | null>; setSetting: (name: string, value: string) => Promise<void>;
}) {
  const { t, lang } = useDesign();
  const [provider, setProvider] = useState<Provider>('hubspot');
  const [status, setStatus] = useState<Status>();
  const [mapping, setMapping] = useState<Mapping>({});
  const [showMapping, setShowMapping] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [scope, setScope] = useState('');
  const [notice, setNotice] = useState('');
  const [cursor, setCursor] = useState('');
  const [busy, setBusy] = useState(false);
  const [scrollPage, setScrollPage] = useState(0);
  const eligible = contacts.filter(item => item.email && (item.fullName + ' ' + item.company + ' ' + item.email).toLowerCase().includes(scope.trim().toLowerCase()));
  const groups = 14;
  const providerName = providers.find(([id]) => id === provider)?.[1];
  const mappingKey = 'crm.mapping.' + provider;

  async function call<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await client.functions.invoke<T>('crm-integration', { body: { provider, action, ...extra } });
    if (error || !data) throw new Error(t('The CRM connection request failed. Check the provider configuration.', 'CRM 连接请求失败，请检查服务商配置。'));
    return data;
  }

  useEffect(() => {
    let current = true;
    setStatus(undefined);
    setMapping({});
    setCursor('');
    setSelection([]);
    setNotice('');
    setScrollPage(0);
    void getSetting(mappingKey).then(value => {
      if (current && value) setMapping(validMapping(JSON.parse(value) as Mapping));
    }).catch(() => undefined);
    void call<Status>('status').then(value => { if (current) setStatus(value); }, () => {
      if (current) setNotice(t('CRM service is unavailable.', 'CRM 服务不可用。'));
    });
    return () => { current = false; };
    // The selected provider defines the lifetime of this status.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try { await task(); }
    catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  function consent(send: boolean, task: () => Promise<void>) {
    Alert.alert(send ? t('Send selected contacts?', '发送所选联系人？') : t('Import from CRM?', '从 CRM 导入？'),
      send ? t('Mapped fields for the selected contacts will be sent to ' + providerName + ' and may update matching records.',
        '所选联系人的映射字段将发送至 ' + providerName + '，并可能更新匹配的记录。')
        : t('CardAtlas will retrieve the next contacts page from ' + providerName + ' and add new matches to this address book.',
          'CardAtlas 将从 ' + providerName + ' 获取下一页联系人，并将新联系人添加到通讯录。'),
      [{ text: t('Cancel', '取消'), style: 'cancel' }, { text: t('Continue', '继续'), onPress: () => void run(task) }]);
  }

  async function push() {
    const selected = contacts.filter(item => selection.includes(item.id));
    const payload = selected.map(item => ({ id: item.id, ...Object.fromEntries(mappingFields.map(field => [field, item[field]])) }));
    const response = await call<{ results: { id: string; ok: boolean }[] }>('push', { contacts: payload, consent: true, mapping: validMapping(mapping) });
    const successes = response.results.filter(item => item.ok).map(item => item.id);
    setSelection(ids => ids.filter(id => !successes.includes(id)));
    setNotice(t(successes.length + ' synced · ' + (response.results.length - successes.length) + ' failed.',
      successes.length + ' 条已同步 · ' + (response.results.length - successes.length) + ' 条失败。'));
  }

  async function pull() {
    const page = await call<PullPage>('pull', { ...(cursor ? { cursor } : {}), consent: true, mapping: validMapping(mapping) });
    const drafts = page.contacts.map(({ contact }) => {
      const draft = emptyDraft();
      for (const field of mappingFields) if (typeof contact[field] === 'string') draft[field] = contact[field];
      return draft;
    });
    const count = await receive(drafts);
    setCursor(page.nextCursor);
    setNotice(t(count + ' new contacts imported.' + (page.nextCursor ? ' Another page is available.' : ''),
      '已导入 ' + count + ' 位新联系人。' + (page.nextCursor ? '还有下一页。' : '')));
  }

  return <>
    <Text kind="title">{t('CRM integrations', 'CRM 集成')}</Text>
    <View style={wrap}>{providers.map(([id, name]) => <Chip key={id} label={name} selected={id === provider}
      onPress={() => { if (!busy) setProvider(id); }} />)}</View>
    <Panel><Text kind="heading">{providerName}</Text>
      {status && <Text kind="muted">{status.connected ? t('Connected', '已连接') : status.configured ? t('Ready to connect', '可连接')
        : t('An administrator must configure this provider on the server.', '管理员需在服务器上配置此服务商。')}</Text>}
      <View style={wrap}>
        {status?.configured && !status.connected && <Button label={t('Connect account', '连接账户')} disabled={busy} icon="link-outline" onPress={() =>
          void run(async () => {
            const result = await call<{ url: string }>('authorize');
            if (new URL(result.url).protocol !== 'https:') throw new Error(t('The provider did not return a secure authorization URL.', '服务商未返回安全授权地址。'));
            await WebBrowser.openBrowserAsync(result.url);
            setStatus(await call<Status>('status'));
          })} />}
        <Button label={t('Refresh connection', '刷新连接')} icon="refresh-outline" onPress={() => void run(async () => setStatus(await call<Status>('status')))} disabled={busy} />
        {status?.connected && <Button label={t('Disconnect', '断开连接')} disabled={busy} onPress={() =>
          void run(async () => { await call('disconnect'); setStatus(await call<Status>('status')); })} />}
      </View>
    </Panel>
    {notice && <Text kind="small" accessibilityLiveRegion="polite">{notice}</Text>}
    {status?.connected && <>
      <Panel><Text kind="heading">{t('Field mapping', '字段映射')}</Text>
        <Button label={showMapping ? t('Hide mapping', '收起映射') : t('Edit mapping', '编辑映射')} onPress={() => setShowMapping(!showMapping)} disabled={busy} />
        {showMapping && <><Text kind="muted">{t('Enter the provider API property name. Empty entries use the default mapping.', '请输入提供商 API 属性名称。留空使用默认映射。')}</Text>
          {mappingFields.map(field => <Field key={field} label={label(field, lang)} autoCapitalize="none" value={mapping[field] ?? ''}
            onChangeText={name => setMapping({ ...mapping, [field]: name })} editable={!busy} />)}
          <Button label={t('Save mapping', '保存映射')} disabled={busy} onPress={() => void run(async () => {
            const clean = validMapping(mapping);
            await setSetting(mappingKey, JSON.stringify(clean));
            setMapping(clean);
            setShowMapping(false);
          })} /></>}
      </Panel>
      <Panel><Text kind="heading">{t('CRM to CardAtlas', 'CRM 导入至 CardAtlas')}</Text>
        <Text kind="muted">{t('Existing email and phone matches are skipped on import.', '导入时会跳过电子邮件或电话号码相同的联系人。')}</Text>
        <Button label={cursor ? t('Import next page', '导入下一页') : t('Import from CRM', '从 CRM 导入')} icon="download-outline" disabled={busy} onPress={() => consent(false, pull)} />
      </Panel>
      <Panel><Text kind="heading">{t('CardAtlas to CRM', 'CardAtlas 导出至 CRM')}</Text>
        <Field label={t('Find contacts with email', '查找拥有电子邮件的联系人')} value={scope} onChangeText={query => { setScope(query); setScrollPage(0); }} />
        <View style={wrap}>{eligible.slice(scrollPage * groups, (scrollPage + 1) * groups).map(item =>
          <Chip key={item.id} label={item.fullName || item.company || item.email} selected={selection.includes(item.id)}
            onPress={() => setSelection(ids => ids.includes(item.id) ? ids.filter(id => item.id !== id) : ids.length < 10 ? [...ids, item.id] : ids)} />)}</View>
        {eligible.length > groups && <View style={wrap}>
          <Button label={t('Previous', '上一页')} disabled={scrollPage === 0} onPress={() => setScrollPage(current => current - 1)} />
          <Button label={t('Next', '下一页')} disabled={eligible.length <= (scrollPage + 1) * groups} onPress={() => setScrollPage(current => current + 1)} />
        </View>}
        <Button label={t('Send selected', '发送所选联系人') + ' · ' + selection.length + '/10'} icon="cloud-upload-outline"
          disabled={busy || !selection.length} onPress={() => consent(true, push)} />
      </Panel>
    </>}
    <Button label={t('Back', '返回')} onPress={onClose} disabled={busy} />
  </>;
}

function validMapping(mapping: Mapping): Mapping {
  return Object.fromEntries(Object.entries(mapping).map(([field, name]) => [field, name.trim()]).filter(([, value]) => value));
}
