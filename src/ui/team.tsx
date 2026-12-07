import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assignTeamContact, createTeamWorkspace, saveTeamContact, setTeamMember, teamActivity, teamContacts, teamOverview,
  type TeamContact, type TeamEvent, type TeamRole } from '../data/team';
import { makeTransport } from '../data/cloud';
import { createContact, emptyDraft, filterContacts, type Contact, type ContactDraft } from '../domain/contact';
import { ContactEditor, ContactRow } from './contacts';
import { Button, Chip, Empty, Field, IconButton, Panel, Text, split, useDesign, wrap } from './design';

type Edit = { id: string; at: string; draft: ContactDraft; previous?: TeamContact };
type Page = Awaited<ReturnType<typeof teamContacts>>;
type Props = {
  client: SupabaseClient; contacts: Contact[];
  notify: (message: string) => void; fail: (error: unknown) => void; onClose: () => void;
};

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const activityLabels: Record<string, [string, string]> = {
  'contact.created': ['Contact added', '添加联系人'], 'contact.updated': ['Contact updated', '更新联系人'],
  'contact.deleted': ['Contact deleted', '删除联系人'], 'contact.assigned': ['Contact assignment changed', '变更联系人负责人'],
  'member.updated': ['Member access changed', '变更成员权限'], 'member.revoked': ['Member access revoked', '撤销成员权限'],
  'workspace.contacts_purged': ['Workspace contacts deleted', '删除工作区联系人'],
};

export function TeamScreen({ client, contacts, notify, fail, onClose }: Props) {
  const { t, lang } = useDesign();
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof teamOverview>> | null>(null);
  const [pageResult, setPageResult] = useState<{ workspaceId: string; anchor?: string; page: Page } | null>(null);
  const [activeId, setActiveId] = useState('');
  const [anchors, setAnchors] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const failRef = useRef(fail);
  const [memberId, setMemberId] = useState('');
  const [role, setRole] = useState<TeamRole>('editor');
  const [openContact, setOpenContact] = useState('');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [sharing, setSharing] = useState(false);
  const [query, setQuery] = useState('');
  const [showActivity, setShowActivity] = useState(false);
  const [activity, setActivity] = useState<{ workspaceId: string; events: TeamEvent[] } | null>(null);
  const workspace = overview?.workspaces.find(item => item.id === activeId) ?? overview?.workspaces[0];
  const workspaceId = workspace?.exists ? workspace.id : '';
  const owner = workspace?.role === 'owner';
  const canEdit = workspace?.role === 'editor' || owner;
  const anchor = anchors.at(-1);
  const page = pageResult?.workspaceId === workspaceId && pageResult.anchor === anchor ? pageResult.page : null;
  const selected = page?.contacts.find(item => item.contact.id === openContact);
  const roleName = (value: 'owner' | TeamRole) => value === 'owner' ? t('Owner', '所有者')
    : value === 'editor' ? t('Editor', '编辑者') : t('Viewer', '查看者');

  useEffect(() => { failRef.current = fail; }, [fail]);
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') { setOverview(null); setPageResult(null); setEdit(null); setActivity(null); }
    });
    return () => data.subscription.unsubscribe();
  }, [client]);
  useEffect(() => {
    let live = true;
    void teamOverview(client).then(value => { if (live) setOverview(value); }, error => {
      if (live) { setOverview(null); setPageResult(null); failRef.current(error); }
    });
    return () => { live = false; };
  }, [client, refresh]);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    void teamContacts(client, workspaceId, anchor).then(value => {
      if (live) setPageResult({ workspaceId, anchor, page: value });
    }, error => {
      if (live) { setPageResult(null); failRef.current(error); }
    });
    return () => { live = false; };
  }, [client, workspaceId, anchor, refresh]);
  useEffect(() => {
    if (!showActivity || !owner || !workspaceId) return;
    let live = true;
    void teamActivity(client, workspaceId).then(events => { if (live) setActivity({ workspaceId, events }); }, error => {
      if (live) { setActivity(null); failRef.current(error); }
    });
    return () => { live = false; };
  }, [client, owner, workspaceId, showActivity, refresh]);

  const reload = () => setRefresh(value => value + 1);
  function chooseWorkspace(id: string) {
    if (busy || id === workspace?.id) return;
    setActiveId(id); setAnchors([]); setPageResult(null); setOpenContact(''); setSharing(false);
  }
  function changePage(next: string[]) {
    setAnchors(next); setPageResult(null); setOpenContact('');
  }
  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try { await action(); }
    catch (error) { fail(error); }
    finally { pending.current = false; setBusy(false); }
  }
  function updateMember(id: string, nextRole: TeamRole | null) {
    void run(async () => {
      await setTeamMember(client, id, nextRole);
      setMemberId('');
      reload();
      notify(nextRole ? t('Workspace access updated.', '已更新工作区权限。') : t('Workspace access revoked.', '已撤销工作区访问权限。'));
    });
  }
  function revoke(id: string) {
    Alert.alert(t('Revoke access?', '撤销访问权限？'), t('This account will lose access to your shared workspace.', '此账号将失去共享工作区的访问权限。'), [
      { text: t('Cancel', '取消'), style: 'cancel' },
      { text: t('Revoke access', '撤销权限'), style: 'destructive', onPress: () => updateMember(id, null) },
    ]);
  }
  function assign(id: string, assignee: string | null) {
    void run(async () => {
      await assignTeamContact(client, id, assignee);
      reload();
      notify(t('Contact assignment updated.', '已更新联系人负责人。'));
    });
  }
  function startEdit(previous?: TeamContact) {
    setEdit({ id: previous?.contact.id ?? Crypto.randomUUID(), at: new Date().toISOString(),
      draft: previous ? { ...previous.contact, cards: [] } : emptyDraft(), previous });
  }
  function saveEdit() {
    if (!edit || !workspaceId || !canEdit) return;
    const { draft, previous } = edit;
    if (![draft.fullName, draft.company, draft.email, draft.mobilePhone, draft.officePhone].some(value => value.trim())) {
      notify(t('Enter a name, company, email, or phone number.', '请输入姓名、公司、电子邮箱或电话号码。'));
      return;
    }
    const payload = createContact({ ...draft, cards: previous?.contact.cards ?? [] }, edit.id, edit.at, previous?.contact);
    void run(async () => {
      if (!await saveTeamContact(client, workspaceId, payload, previous?.version ?? 0)) {
        notify(t('Another update was saved first. Keep a copy of your edits and reopen the contact.', '其他修改已先保存。请保留本次修改，再重新打开联系人。'));
        reload();
        return;
      }
      setEdit(null); setOpenContact(''); reload();
      notify(t('Contact saved to the workspace.', '联系人已保存到工作区。'));
    });
  }
  function share(contact: Contact) {
    if (!workspaceId || workspace?.role !== 'editor') return;
    const target = workspaceId;
    Alert.alert(t('Share this contact?', '共享此联系人？'), t('Workspace members can read the contact details, card images, tags, and notes you share.', '工作区成员可以查看本次共享的联系人资料、名片图片、标签和备注。'), [
      { text: t('Cancel', '取消'), style: 'cancel' },
      { text: t('Share', '共享'), onPress: () => void run(async () => {
        await makeTransport(client, target).putImages(contact);
        if (!await saveTeamContact(client, target, { ...contact, favorite: false }, 0)) {
          notify(t('This workspace already has this contact. Open the workspace copy to make changes.', '此工作区已有该联系人，请打开工作区中的联系人进行修改。'));
          return;
        }
        setSharing(false); reload();
        notify(t('Contact shared.', '已共享联系人。'));
      }) },
    ]);
  }

  if (edit) return <ContactEditor key={edit.id}
    draft={edit.draft} change={draft => setEdit({ ...edit, draft, at: new Date().toISOString() })} busy={busy} onSave={saveEdit} onClose={() => {
      if (!busy) setEdit(null);
    }} />;

  if (selected) return <>
    <View style={split}><IconButton icon="arrow-back" label={t('Back to workspace', '返回工作区')} onPress={() => setOpenContact('')} />
      <Text kind="heading" style={{ flex: 1 }}>{t('Workspace contact', '工作区联系人')}</Text>
    </View>
    <Panel>
      <Text kind="title">{selected.contact.fullName || selected.contact.company || t('Contact details', '联系人资料')}</Text>
      {[selected.contact.company, selected.contact.email, selected.contact.mobilePhone || selected.contact.officePhone,
        selected.contact.followUpDate, selected.contact.notes].filter(Boolean).map((value, i) => <Text key={i} selectable>{value}</Text>)}
      {selected.contact.tags.length > 0 && <View style={wrap}>{selected.contact.tags.map(tag => <Chip key={tag} label={tag} />)}</View>}
      {selected.contact.cards.map(card => <WorkspacePhoto key={card.id} client={client} workspaceId={workspaceId} name={card.original}
        caption={card.side === 'front' ? t('Original front', '正面原图') : t('Original back', '背面原图')} />)}
      {canEdit && <Button label={t('Edit details and notes', '编辑资料和备注')} icon="create-outline" disabled={busy} onPress={() => startEdit(selected)} />}
      {owner && <>
        <Text kind="small">{t('Assigned to', '负责人')}</Text>
        <Text selectable kind="muted">{selected.assignedTo || t('Unassigned', '未分配')}</Text>
        <View style={wrap}>
          {overview && <Button label={t('Assign to me', '分配给我')} disabled={busy || selected.assignedTo === overview.userId}
            onPress={() => assign(selected.contact.id, overview.userId)} />}
          {workspace?.members.map(member => <Button key={member.member_id} label={member.member_id.slice(0, 8)}
            disabled={busy || selected.assignedTo === member.member_id} onPress={() => assign(selected.contact.id, member.member_id)} />)}
          {selected.assignedTo && <Button label={t('Clear assignment', '清除分配')} disabled={busy} onPress={() => assign(selected.contact.id, null)} />}
        </View>
      </>}
    </Panel>
  </>;

  return <>
    <View style={split}><Text kind="title" style={{ flex: 1 }}>{t('Team workspace', '团队工作区')}</Text>
      <IconButton icon="refresh" label={t('Refresh', '刷新')} onPress={reload} />
      <IconButton icon="close" label={t('Close workspace', '关闭工作区')} onPress={onClose} />
    </View>
    {!overview && <Panel><Text kind="muted">{t('Load your workspaces with an internet connection.', '请连接互联网加载工作区。')}</Text></Panel>}
    {overview && <Panel>
      <Text kind="heading">{t('Workspaces', '工作区')}</Text>
      <View style={wrap}>{overview.workspaces.map(item => <Chip key={item.id}
        label={item.role === 'owner' ? t('Your workspace', '我的工作区') : `${item.id.slice(0, 8)} · ${roleName(item.role)}`}
        selected={workspace?.id === item.id} onPress={() => chooseWorkspace(item.id)} />)}</View>
      <Text kind="small">{t('Your account ID', '我的账号 ID')}</Text>
      <Text selectable kind="muted">{overview.userId}</Text>
      {workspace?.role !== 'owner' && <Text selectable kind="muted">{workspace?.id}</Text>}
      {owner && !workspace.exists && <Button label={t('Create cloud workspace', '创建云端工作区')} icon="people-outline" variant="solid" disabled={busy}
        onPress={() => void run(async () => { await createTeamWorkspace(client); reload(); notify(t('Workspace created.', '已创建工作区。')); })} />}
    </Panel>}
    {owner && workspace.exists && <Panel>
      <Text kind="heading">{t('Workspace access', '工作区权限')}</Text>
      <Text kind="muted">{t('Add a registered CardAtlas user using their account ID. Members can access the synced contact records and private card images in this workspace.',
        '使用已注册的 CardAtlas 账号 ID 添加成员。成员可访问此工作区已同步的联系人资料和私有名片图片。')}</Text>
      <Field label={t('Member account ID', '成员账号 ID')} autoCorrect={false} autoCapitalize="none" value={memberId} onChangeText={setMemberId} />
      <View style={wrap}>{(['editor', 'viewer'] as const).map(item => <Chip key={item} label={roleName(item)} selected={role === item} onPress={() => setRole(item)} />)}</View>
      <Button label={t('Grant access', '授予权限')} icon="person-add-outline" variant="solid"
        disabled={busy || !uuid.test(memberId.trim()) || memberId.trim().toLowerCase() === overview?.userId}
        onPress={() => updateMember(memberId.trim().toLowerCase(), role)} />
      {workspace.members.map(member => <View key={member.member_id} style={{ gap: 5 }}>
        <Text selectable kind="small">{member.member_id} · {roleName(member.role)}</Text>
        <View style={wrap}>
          <Button label={member.role === 'editor' ? t('Make viewer', '改为查看者') : t('Make editor', '改为编辑者')}
            disabled={busy} onPress={() => updateMember(member.member_id, member.role === 'editor' ? 'viewer' : 'editor')} />
          <Button label={t('Revoke', '撤销')} variant="danger" disabled={busy} onPress={() => revoke(member.member_id)} />
        </View>
      </View>)}
      <Button label={showActivity ? t('Hide recent activity', '收起近期活动') : t('View recent activity', '查看近期活动')}
        icon="time-outline" onPress={() => setShowActivity(!showActivity)} />
      {showActivity && activity?.workspaceId === workspaceId && <View style={{ gap: 8 }}>
        {!activity.events.length && <Text kind="muted">{t('No workspace activity yet.', '暂无工作区活动。')}</Text>}
        {activity.events.map(event => <View key={event.id}>
          <Text kind="small">{t(...(activityLabels[event.action] ?? ['Workspace activity', '工作区活动']))}</Text>
          <Text kind="muted">{new Date(event.occurred_at).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US')}
            {event.actor_id ? ` · ${event.actor_id.slice(0, 8)}` : ''}</Text>
        </View>)}
      </View>}
    </Panel>}
    {workspaceId !== '' && <Panel>
      <Text kind="heading">{t('Workspace contacts', '工作区联系人')}</Text>
      {owner && <Text kind="muted">{t('Your cloud-synced contacts appear here.', '已同步至云端的联系人会显示在这里。')}</Text>}
      {canEdit && <View style={wrap}>
        <Button label={t('New contact', '新建联系人')} icon="add" disabled={busy} onPress={() => startEdit()} />
        {!owner && <Button label={sharing ? t('Hide device contacts', '收起本机联系人') : t('Share a device contact', '共享本机联系人')}
          icon="share-outline" disabled={busy} onPress={() => setSharing(!sharing)} />}
      </View>}
      {sharing && workspace?.role === 'editor' && <View style={{ gap: 7 }}>
        <Field label={t('Find a device contact to share', '查找要共享的本机联系人')} value={query} onChangeText={setQuery} />
        <Text kind="muted">{t('Share the card image, extracted details, and notes after scanning.', '扫描名片后可共享原图、识别出的资料和备注。')}</Text>
        {filterContacts(contacts, { query }).slice(0, 20).map(contact => <ContactRow key={contact.id} contact={contact} onPress={() => share(contact)} />)}
      </View>}
      {page?.contacts.map(item => <ContactRow key={item.contact.id} contact={item.contact} onPress={() => setOpenContact(item.contact.id)} />)}
      {page?.unreadable ? <Text kind="muted">{t('Some records could not be opened.', '部分记录无法打开。')}</Text> : null}
      {page && !page.contacts.length && !page.unreadable && <Empty icon="people-outline"
        title={t('No workspace contacts', '暂无工作区联系人')} message={canEdit ? t('Add a contact to get started.', '添加联系人即可开始。')
          : t('Contacts appear when a workspace editor adds them.', '工作区编辑者添加联系人后会显示在这里。')} />}
      {!page && <Text kind="muted">{t('Loading workspace contacts…', '正在加载工作区联系人…')}</Text>}
      {(anchors.length > 0 || page?.next) && <View style={wrap}>
        <Button label={t('Previous page', '上一页')} disabled={!anchors.length} onPress={() => changePage(anchors.slice(0, -1))} />
        <Button label={t('Next page', '下一页')} disabled={!page?.next} onPress={() => { if (page?.next) changePage([...anchors, page.next]); }} />
      </View>}
    </Panel>}
  </>;
}
function WorkspacePhoto({ client, workspaceId, name, caption }: {
  client: SupabaseClient; workspaceId: string; name: string; caption: string;
}) {
  const { c, t } = useDesign();
  const [url, setUrl] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    setUrl('');
    setUnavailable(false);
    void client.storage.from('card-images').createSignedUrl(workspaceId + '/' + name, 60).then(({ data, error }) => {
      if (!active) return;
      if (error || !data) setUnavailable(true);
      else setUrl(data.signedUrl);
    }, () => { if (active) setUnavailable(true); });
    return () => { active = false; };
  }, [client, workspaceId, name]);
  return <View style={{ gap: 6 }}><Text kind="small">{caption}</Text>
    {url && !unavailable ? <Image accessibilityLabel={caption} source={{ uri: url }} resizeMode="contain" onError={() => setUnavailable(true)}
      style={{ height: 155, width: '100%', borderRadius: 12, backgroundColor: c.background }} />
      : <Text kind="muted">{unavailable ? t('Card image unavailable', '名片图片不可用') : t('Loading card image…', '正在加载名片图片…')}</Text>}
  </View>;
}
