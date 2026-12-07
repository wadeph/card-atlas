import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Linking, Pressable, ScrollView, StatusBar, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { cloudRecognize, oauthSignIn } from './src/data/cloud';
import { chooseBackup, shareBackup } from './src/data/backup';
import { chooseContacts, clearExports, shareContacts } from './src/data/exchangeFiles';
import { clearImages, forgetImages, hasImage, isCacheFile, references, retainImage } from './src/data/media';
import { calendarEvent, cancelReminder, followUpReminder, nativeContact, pickNativeContact } from './src/data/phone';
import { classifyCard, planSearch } from './src/data/relationshipAi';
import { useWorkspace } from './src/data/useWorkspace';
import { createContact, emptyDraft, findDuplicates, isDate, mergeDrafts, stages, todayLocal, contactFromPayload, type Contact, type ContactDraft, type ContactFilters } from './src/domain/contact';
import { extractContact, type Recognition } from './src/domain/recognition';
import { applyQrDetails } from './src/domain/qr';
import { demoContacts } from './src/fixtures/sample';
import { enhanceCard, hasNativeScanner, recognizeCard, releaseEnhancedCard, type OcrScript } from './src/scan/native';
import { ContactDetail, ContactEditor, ContactsScreen } from './src/ui/contacts';
import { Button, Chip, DesignProvider, Icon, IconButton, Panel, Text, row, split, useDesign, wrap, type IconName } from './src/ui/design';
import { stageName } from './src/ui/labels';
import { Home, Pipeline } from './src/ui/overview';
import { BackupScreen, ExportScreen, Profile } from './src/ui/settings';
import { Activities, Assistant, CustomStages } from './src/ui/extras';
import { TeamScreen } from './src/ui/team';
import { CrmScreen } from './src/ui/crm';

type Tab = 'home' | 'contacts' | 'scan' | 'pipeline' | 'profile';
type Screen = 'tabs' | 'detail' | 'editor' | 'export' | 'backup' | 'activity' | 'stage' | 'stages' | 'conflicts' | 'assistant' | 'team' | 'crm';
type Edit = { draft: ContactDraft; previous?: Contact; confidence?: Recognition['confidence']; taken?: string[]; scan?: boolean };
type Workspace = ReturnType<typeof useWorkspace>;
const tabs: [Tab, IconName, IconName, string, string][] = [
  ['home', 'home-outline', 'home', 'Home', '首页'],
  ['contacts', 'people-outline', 'people', 'Contacts', '联系人'],
  ['scan', 'scan-outline', 'scan', 'Scan', '扫描'],
  ['pipeline', 'trending-up-outline', 'trending-up', 'Pipeline', '销售流程'],
  ['profile', 'person-circle-outline', 'person-circle', 'Profile', '我的'],
];
const scripts: [OcrScript, string, string][] = [
  ['latin', 'Latin', '拉丁文字'], ['chinese', 'Chinese', '中文'], ['japanese', 'Japanese', '日文'], ['korean', 'Korean', '韩文'],
];

export default function App() {
  const workspace = useWorkspace();
  const theme = useColorScheme();
  const night = workspace.appearance === 'dark' || (workspace.appearance === 'system' && theme === 'dark');
  return <SafeAreaProvider><DesignProvider language={workspace.language} night={night}>
    <StatusBar barStyle={night ? 'light-content' : 'dark-content'} />
    <WorkspaceApp data={workspace} />
  </DesignProvider></SafeAreaProvider>;
}

function WorkspaceApp({ data }: { data: Workspace }) {
  const { c, t, lang } = useDesign();
  const [tab, setTab] = useState<Tab>('home');
  const [screen, setScreen] = useState<Screen>('tabs');
  const [selected, setSelected] = useState('');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [queue, setQueue] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [cameraBatch, setCameraBatch] = useState<ImagePicker.ImagePickerAsset[] | null>(null);
  const [ocrScripts, setOcrScripts] = useState<OcrScript[]>(['latin', 'chinese']);
  const [exports, setExports] = useState<Contact[]>([]);
  const [exportFrom, setExportFrom] = useState<Screen>('tabs');
  const [filters, setFilters] = useState<ContactFilters>({});
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const contact = data.contacts.find(item => item.id === selected);
  const stageIds = [...stages, ...data.stageIds];

  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [tab, screen, selected]);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (data.locked || busyRef.current) return true;
      if (screen === 'tabs') return false;
      if (screen === 'editor') abandon();
      else if (screen === 'export') setScreen(exportFrom);
      else setScreen(['activity', 'stage', 'assistant'].includes(screen) ? 'detail' : 'tabs');
      return true;
    });
    return () => back.remove();
  });

  function fail(error: unknown) {
    const message = error instanceof Error ? error.message : t('The action could not be completed. Try again.', '无法完成此操作，请重试。');
    Alert.alert(t('CardAtlas', 'CardAtlas'), message.slice(0, 180).replace(/https?:\/\/\S+/g, '[URL]'));
  }

  async function work(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await action(); }
    catch (error) { fail(error); }
    finally { busyRef.current = false; setBusy(false); }
  }

  function confirm(title: string, description: string, label: string, action: () => Promise<void>, destructive = false) {
    Alert.alert(title, description, [{ text: t('Cancel', '取消'), style: 'cancel' }, {
      text: label, style: destructive ? 'destructive' : 'default', onPress: () => void work(action),
    }]);
  }

  function open(contactToOpen: Contact) { setSelected(contactToOpen.id); setScreen('detail'); }

  function exportSelection(items: Contact[], back: Screen = 'tabs') {
    setExports(items); setExportFrom(back); setScreen('export');
  }

  async function save(contact: Contact, removeId?: string) {
    await data.repo!.save(contact, removeId);
    await data.refresh();
    data.runSync();
  }

  function abandon() {
    if (!edit) { setScreen('tabs'); return; }
    confirm(t('Discard this review?', '放弃本次核对？'), t('Edits and any unsaved card photos in this batch will be discarded.',
      '修改内容及本批次未保存的名片图片将被删除。'), t('Discard', '放弃'), async () => {
      forgetImages(edit.taken ?? []);
      for (const asset of queue) forgetPickerAsset(asset);
      setEdit(null); setQueue([]); setScreen(edit.previous ? 'detail' : 'tabs');
    }, true);
  }

  async function photo(asset: ImagePicker.ImagePickerAsset, side: 'front' | 'back') {
    let original: string | undefined;
    let temporary: string | null = null;
    let enhanced: string | undefined;
    try {
      original = await retainImage(asset.uri, asset.mimeType, asset.fileName);
      if (hasNativeScanner()) {
        temporary = await enhanceCard(asset.uri).catch(() => null);
        if (temporary) enhanced = await retainImage(temporary, 'image/jpeg').catch(() => undefined);
      }
      let recognized = extractContact('');
      try {
        if (!hasNativeScanner()) throw new Error('No scanner module');
        const result = await recognizeCard(temporary ?? asset.uri, ocrScripts);
        recognized = applyQrDetails(extractContact(result.text, result.qr, result.lines), result.qr);
        if (!result.text && !result.qr.length) setNotice(t('No text detected. Enter the card details below.', '未检测到文字，请在下方填写名片信息。'));
      } catch {
        setNotice(t('Local OCR did not finish. You can enter the card details manually.', '本地 OCR 未完成，可以手动填写名片信息。'));
      }
      recognized.draft.cards = [{ id: randomUUID(), side, original, enhanced }];
      return { ...recognized, taken: enhanced ? [original, enhanced] : [original] };
    } finally {
      if (temporary) await releaseEnhancedCard(temporary).catch(() => undefined);
      forgetPickerAsset(asset);
    }
  }

  async function beginReview(assets: ImagePicker.ImagePickerAsset[]) {
    const [first, ...rest] = assets;
    if (!first) return;
    try {
      const scanned = await photo(first, 'front');
      setQueue(rest);
      setEdit({ ...scanned, scan: true });
      setScreen('editor');
    } catch (error) {
      for (const asset of rest) forgetPickerAsset(asset);
      throw error;
    }
  }

  async function scanCamera(back = false) {
    if (back && !edit) return;
    if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error(t('Allow camera access to scan cards.', '请允许相机权限以扫描名片。'));
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false });
    if (result.canceled) return;
    if (!back && cameraBatch !== null) {
      setCameraBatch(items => [...(items ?? []), ...result.assets]);
      return;
    }
    if (!back || !edit) { await beginReview(result.assets); return; }
    await addBack(result.assets[0], edit);
  }

  async function scanGallery(batch: boolean, back = false) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsMultipleSelection: batch, selectionLimit: 0, orderedSelection: batch,
      quality: 1, exif: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    });
    if (result.canceled) return;
    if (back && edit) await addBack(result.assets[0], edit);
    else await beginReview(result.assets);
  }

  async function addBack(asset: ImagePicker.ImagePickerAsset, current: Edit) {
    const result = await photo(asset, 'back');
    const merged = mergeDrafts(current.draft, result.draft);
    merged.rawText = [current.draft.rawText, result.draft.rawText].filter(Boolean).join('\n\n');
    merged.qrData = [current.draft.qrData, result.draft.qrData].filter(Boolean).join('\n');
    setEdit({ ...current, draft: merged, confidence: { ...result.confidence, ...current.confidence }, taken: [...(current.taken ?? []), ...result.taken] });
  }

  function commit() {
    if (!edit || !data.repo) return;
    if (!edit.draft.fullName.trim() && !edit.draft.company.trim()) {
      Alert.alert(t('Enter a name or company to save.', '请输入姓名或公司后再保存。'));
      return;
    }
    if ([edit.draft.followUpDate, edit.draft.meetingDate].some(value => value && !isDate(value.trim()))) {
      Alert.alert(t('Enter dates in YYYY-MM-DD format.', '请使用 YYYY-MM-DD 日期格式。'));
      return;
    }
    if (edit.draft.dealValue.trim() && (!/^\d+(\.\d{1,2})?$/.test(edit.draft.dealValue.trim()) || !Number.isFinite(Number(edit.draft.dealValue)))) {
      Alert.alert(t('Enter an amount with up to two decimal places.', '请输入最多两位小数的金额。')); return;
    }
    if (edit.draft.dealValue.trim() && !/^[a-z]{3}$/i.test(edit.draft.currency.trim())) {
      Alert.alert(t('Use a three-letter currency code such as USD.', '请输入 USD 等三字母货币代码。')); return;
    }
    const matches = findDuplicates(edit.draft, data.contacts, edit.previous?.id);
    if (!matches.length) { void work(() => finalize(edit)); return; }
    const duplicate = matches[0].contact;
    const reason = { email: t('email address', '电子邮件'), phone: t('phone number', '电话号码'), nameCompany: t('name and company', '姓名及公司') }[matches[0].reason];
    Alert.alert(t('Possible duplicate', '疑似重复联系人'),
      [duplicate.fullName, duplicate.company, reason].filter(Boolean).join(' · '),
      [{ text: t('Review again', '继续核对'), style: 'cancel' },
        { text: t('Save separately', '分别保存'), onPress: () => void work(() => finalize(edit)) },
        { text: t('Merge records', '合并记录'), onPress: () => void work(() => finalize(edit, duplicate)) }]);
  }

  async function finalize(current: Edit, duplicate?: Contact) {
    const prior = duplicate ?? current.previous;
    const updated = createContact(duplicate ? mergeDrafts(current.draft, duplicate) : current.draft,
      prior?.id ?? randomUUID(), new Date().toISOString(), prior);
    const removed = duplicate && current.previous && current.previous.id !== duplicate.id ? current.previous.id : undefined;
    await save(updated, removed);
    if (removed) await cancelReminder(data.repo!, removed).catch(() => undefined);
    if (prior?.followUpDate !== updated.followUpDate) await cancelReminder(data.repo!, updated.id).catch(() => undefined);
    setNotice(t('Contact saved.', '联系人已保存。'));
    setSelected(updated.id);
    setEdit(null);
    setScreen('detail');
    const [next, ...rest] = queue;
    setQueue(rest);
    if (next) {
      try { await beginReview([next, ...rest]); }
      catch (error) { setQueue([]); throw error; }
    }
  }

  function previewImport() {
    void work(async () => {
      const drafts = await chooseContacts();
      if (!drafts) return;
      const preview: Contact[] = [];
      const existing = [...data.contacts];
      let skipped = 0;
      for (const draft of drafts) {
        if ((!draft.fullName && !draft.company) || findDuplicates(draft, existing).length) { skipped += 1; continue; }
        const item = createContact(draft, randomUUID(), new Date().toISOString());
        preview.push(item); existing.push(item);
      }
      confirm(t('Import contacts?', '导入联系人？'), t(preview.length + ' new contacts · ' + skipped + ' duplicate or unnamed rows skipped.',
        preview.length + ' 位新联系人 · 已跳过 ' + skipped + ' 条重复或未命名记录。'), t('Import', '导入'), async () => {
        await data.repo!.import(preview); await data.refresh(); data.runSync();
        setNotice(t('Contacts imported.', '已导入联系人。')); setTab('contacts');
      });
    });
  }

  async function restoreBackup(passphrase: string) {
    const restored = await chooseBackup(passphrase);
    if (!restored) return;
    const newFiles = references(restored);
    let records: Contact[];
    try {
      const currentById = new Map((await data.repo!.list()).map(record => [record.id, record]));
      records = restored.map(saved => {
        const current = currentById.get(saved.id);
        if (!current) return saved;
        const completeCards = current.cards.filter(card => hasImage(card.original) && (!card.enhanced || hasImage(card.enhanced)));
        return createContact(mergeDrafts({ ...current, cards: completeCards }, saved), current.id, new Date().toISOString(), current);
      });
      await data.repo!.import(records);
    } catch (error) {
      forgetImages(newFiles);
      throw error;
    }
    const retained = new Set(references(records));
    forgetImages(newFiles.filter(name => !retained.has(name)));
    await data.refresh();
    data.runSync();
    setNotice(t(restored.length + ' contacts restored.', '已恢复 ' + restored.length + ' 位联系人。'));
    setTab('contacts');
    setScreen('tabs');
  }

  async function otp(email: string, code?: string): Promise<boolean> {
    let sent = false;
    await work(async () => {
      if (!data.cloud) return;
      const result = code ? await data.cloud.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
        : await data.cloud.auth.signInWithOtp({ email: email.trim() });
      if (result.error) throw new Error(t('Email sign-in failed. Check the address, code, or server email setup.', '邮件登录失败，请检查地址、验证码或服务器配置。'));
      if (!code) { sent = true; setNotice(t('Verification code sent.', '验证码已发送。')); }
    });
    return sent;
  }

  async function eraseLocal() {
    await data.signOut();
    await Notifications.cancelAllScheduledNotificationsAsync();
    for (const item of cameraBatch ?? []) forgetPickerAsset(item);
    setCameraBatch(null);
    try { clearExports(); } catch { /* Continue erasing the address book if the OS already changed its cache. */ }
    clearImages();
    await data.repo!.clearLocal();
    await data.resetSettings();
    await data.refresh();
    setNotice(t('This device’s contacts and settings were erased.', '已清除此设备的联系人及设置。'));
  }

  async function purgeCloud() {
    if (!data.cloud || !data.session) return;
    await data.pauseSync();
    const uid = data.session.user.id;
    const { error } = await data.cloud.rpc('purge_personal_contacts');
    if (error) throw error;
    const bucket = data.cloud.storage.from('card-images');
    for (;;) {
      const { data: objects, error: listError } = await bucket.list(uid, { limit: 100 });
      if (listError) throw listError;
      if (!objects.length) break;
      const { error: removeError } = await bucket.remove(objects.map(item => uid + '/' + item.name));
      if (removeError) throw removeError;
    }
    setNotice(t('Personal cloud data erased. Sync is paused on this device.', '已清除个人云端数据，本设备同步已暂停。'));
  }

  function templateFollowup() {
    if (!contact?.email) return;
    const subject = t('Following up', '业务跟进');
    const message = t('Hello ' + (contact.fullName || contact.company) + ',\n\nThank you for taking the time to connect.\n\nBest regards,',
      (contact.fullName || contact.company) + '，您好：\n\n感谢您抽出时间交流。\n\n此致');
    void Linking.openURL('mailto:' + encodeURIComponent(contact.email) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(message)).catch(fail);
  }

  if (!data.repo || data.locked) {
    return <SafeAreaView style={{ flex: 1, backgroundColor: c.background, justifyContent: 'center', padding: 26 }}>
      <Panel><Icon name="planet-outline" size={34} /><Text kind="title">CardAtlas</Text>
        {data.locked ? <Button label={t('Unlock CardAtlas', '解锁 CardAtlas')} icon="finger-print-outline" onPress={() => void work(async () => { await data.unlock(t('Unlock CardAtlas', '解锁 CardAtlas')); })} />
          : data.bootError ? <><Text kind="muted">{data.bootError}</Text><Button onPress={() => void data.reopen()} label={t('Retry', '重试')} /></>
          : <ActivityIndicator color={c.accent} accessibilityLabel={t('Opening encrypted storage', '正在打开加密存储')} />}
      </Panel>
    </SafeAreaView>;
  }

  let content: React.ReactNode;
  if (screen === 'editor' && edit) {
    content = <ContactEditor draft={edit.draft} change={draft => setEdit({ ...edit, draft })} confidence={edit.confidence}
      onClose={abandon} onSave={commit} busy={busy} embeddedSave={false} batch={queue.length ? t(queue.length + ' more photos in batch', '还有 ' + queue.length + ' 张待处理照片') : undefined}
      addBack={edit.scan && !edit.draft.cards.some(card => card.side === 'back') ? () => Alert.alert(t('Add reverse side', '添加背面'), undefined,
        [{ text: t('Camera', '相机'), onPress: () => void work(() => scanCamera(true)) },
          { text: t('Photo gallery', '相册'), onPress: () => void work(() => scanGallery(false, true)) }, { text: t('Cancel', '取消'), style: 'cancel' }]) : undefined}
      cloudOCR={data.session && data.cloud ? name => confirm(t('Send this image for cloud OCR?', '将此图片发送至云端识别？'),
        t('Supabase and Google Cloud Vision will process this card image. Review all extracted text before saving.', 'Supabase 与 Google Cloud Vision 将处理此名片图片，请在保存前核对识别内容。'),
        t('Send image', '发送图片'), async () => {
          const result = extractContact(await cloudRecognize(data.cloud!, name));
          setEdit({ ...edit, draft: mergeDrafts(edit.draft, result.draft), confidence: { ...result.confidence, ...edit.confidence } });
        }) : undefined}
      classify={data.session && data.cloud ? () => confirm(t('Send this card’s OCR text for classification?', '发送名片 OCR 文字以进行分类？'),
        t('OpenAI will receive the extracted text. Check the suggested values before saving.', 'OpenAI 将接收所提取的文字。请在保存前核对建议值。'),
        t('Send OCR text', '发送 OCR 原文'), async () => {
          const suggested = await classifyCard(data.cloud!, edit.draft.rawText);
          const draft = { ...edit.draft };
          const confidence = { ...edit.confidence };
          for (const key of ['fullName', 'company', 'jobTitle', 'department', 'mobilePhone', 'officePhone', 'whatsapp', 'email', 'website', 'address', 'country', 'city', 'linkedin', 'social'] as const) {
            const value = suggested[key];
            if (!draft[key] && value) { draft[key] = value; confidence[key] = 'review'; }
          }
          setEdit({ ...edit, draft, confidence });
        }) : undefined} />;
  } else if (screen === 'detail' && contact) {
    content = <><ContactDetail contact={contact} onClose={() => setScreen('tabs')} onEdit={() => { setEdit({ draft: contact, previous: contact }); setScreen('editor'); }}
      onFavorite={() => void work(() => save(createContact({ ...contact, favorite: !contact.favorite }, contact.id, new Date().toISOString(), contact)))}
      onRemove={() => confirm(t('Delete this contact?', '删除此联系人？'), t('If synchronization is enabled the deletion will sync to your other devices.', '如果已启用同步，删除操作将同步到其他设备。'),
        t('Delete', '删除'), async () => {
          await data.repo!.remove(contact.id); await cancelReminder(data.repo!, contact.id).catch(() => undefined);
          await data.refresh(); data.runSync(); setScreen('tabs');
        }, true)}
      onExport={() => exportSelection([contact], 'detail')} onNative={() => void work(() => nativeContact(contact))}
      onActivity={() => setScreen('activity')} onStage={() => setScreen('stage')}
      onReminder={() => void work(async () => { await followUpReminder(data.repo!, contact, t('CardAtlas follow-up', 'CardAtlas 跟进提醒'),
        t('Open CardAtlas to view your follow-up.', '打开 CardAtlas 查看待跟进事项。')); setNotice(t('Reminder scheduled for 9:00 AM.', '已设置上午 9:00 提醒。')); })}
      onCalendar={() => void work(() => calendarEvent(contact, t('CardAtlas follow-up', 'CardAtlas 跟进事项')))}
      onDraftEmail={() => { if (data.session && data.cloud) setScreen('assistant'); else templateFollowup(); }} />
      {data.session && data.cloud && <Button label={t('Company and meeting assistant', '公司与会议助手')} icon="sparkles-outline" onPress={() => setScreen('assistant')} />}</>;
  } else if (screen === 'activity' && contact) {
    content = <Activities onClose={() => setScreen('detail')} onSave={(kind, text) => void work(async () => {
      await save(createContact({ ...contact, activities: [...contact.activities, { id: randomUUID(), kind, date: todayLocal(), text }] },
        contact.id, new Date().toISOString(), contact)); setScreen('detail');
    })} busy={busy} />;
  } else if (screen === 'assistant' && contact && data.cloud && data.session) {
    content = <Assistant contact={contact} client={data.cloud} onClose={() => setScreen('detail')} fail={fail}
      saveActivity={(text, kind) => work(async () => {
        await save(createContact({ ...contact, activities: [...contact.activities, { id: randomUUID(), kind, date: todayLocal(), text }] },
          contact.id, new Date().toISOString(), contact));
        setNotice(t('Saved to contact history.', '已保存到联系人历史记录。')); setScreen('detail');
      })} />;
  } else if (screen === 'stage' && contact) {
    content = <><Text kind="title">{t('Change stage', '更改阶段')}</Text><Panel>{stageIds.map(stage =>
      <Button key={stage} label={stageName(stage, lang)} variant={stage === contact.stage ? 'solid' : 'secondary'} onPress={() => void work(async () => {
        await save(createContact({ ...contact, stage }, contact.id, new Date().toISOString(), contact)); setScreen('detail');
      })} />)}</Panel><Button label={t('Back', '返回')} onPress={() => setScreen('detail')} /></>;
  } else if (screen === 'stages') {
    content = <CustomStages existing={data.stageIds} used={data.contacts.map(item => item.stage)}
      onSave={value => void work(async () => { await data.changeStages(value); setScreen('tabs'); })} onClose={() => setScreen('tabs')} />;
  } else if (screen === 'export') {
    content = <ExportScreen contacts={exports} onExport={format => void work(() => shareContacts(exports, format))} onClose={() => setScreen(exportFrom)} busy={busy} />;
  } else if (screen === 'backup') {
    content = <BackupScreen count={data.contacts.length} busy={busy} onClose={() => setScreen('tabs')}
      onCreate={passphrase => void work(() => shareBackup(data.contacts, passphrase))}
      onRestore={passphrase => void work(() => restoreBackup(passphrase))} />;
  } else if (screen === 'team' && data.cloud && data.session) {
    content = <TeamScreen client={data.cloud} contacts={data.contacts} notify={setNotice} fail={fail} onClose={() => setScreen('tabs')} />;
  } else if (screen === 'crm' && data.cloud && data.session) {
    content = <CrmScreen client={data.cloud} contacts={data.contacts} fail={fail} onClose={() => setScreen('tabs')}
      getSetting={name => data.repo!.get(name)} setSetting={(name, value) => data.repo!.set(name, value)} receive={async drafts => {
      const imported: Contact[] = [];
      const known = [...data.contacts];
      for (const draft of drafts) {
        if ((!draft.fullName && !draft.company) || findDuplicates(draft, known).length) continue;
        const item = createContact(draft, randomUUID(), new Date().toISOString());
        imported.push(item);
        known.push(item);
      }
      await data.repo!.import(imported);
      await data.refresh();
      data.runSync();
      return imported.length;
    }} />;
  } else if (screen === 'conflicts') {
    content = <><Text kind="title">{t('Sync conflicts', '同步冲突')}</Text>{data.conflicts.map(issue => {
      const remote = issue.remote.deleted ? undefined : contactFromPayload(issue.remote.payload, issue.remote.id);
      const resolve = (choice: 'local' | 'remote' | Contact) => void work(async () => {
        await data.repo!.resolve(issue.local.id, issue.remote.version, choice);
        await data.refresh(); data.runSync();
      });
      return <Panel key={issue.local.id}><Text kind="heading">{issue.local.fullName || issue.local.company}</Text>
        <Text kind="muted">{t('Device', '本设备')} · {issue.localDeleted ? t('Deleted', '已删除') : issue.local.updatedAt.slice(0, 16).replace('T', ' ')}</Text>
        <Text kind="muted">{t('Cloud', '云端')} · {remote ? [remote.fullName, remote.company, remote.updatedAt.slice(0, 16).replace('T', ' ')].filter(Boolean).join(' · ') : t('Deleted', '已删除')}</Text>
        <View style={wrap}><Button label={t('Keep device', '保留本设备版本')} onPress={() => resolve('local')} />
          <Button label={t('Keep cloud', '保留云端版本')} onPress={() => resolve('remote')} />
          {remote && !issue.localDeleted && <Button label={t('Merge data', '合并资料')} variant="solid" onPress={() => resolve(createContact(
            mergeDrafts(issue.local, remote), issue.local.id, new Date().toISOString(), issue.local))} />}</View>
      </Panel>;
    })}<Button label={t('Back', '返回')} onPress={() => setScreen('tabs')} /></>;
  } else if (tab === 'home') {
    content = <Home contacts={data.contacts} scan={() => setTab('scan')} open={open} pipeline={() => setTab('pipeline')}
      aiSearch={data.cloud && data.session ? (question, receive) => confirm(t('Send this question to OpenAI?', '将问题发送给 OpenAI？'),
        t('Only the question will be sent. CardAtlas applies the returned filters to your local address book.', '仅发送问题。CardAtlas 在本地通讯录应用返回的筛选条件。'),
        t('Send question', '发送问题'), async () => receive(await planSearch(data.cloud!, question, lang))) : undefined}
      addDemo={() => void work(async () => {
        const now = new Date().toISOString();
        await data.repo!.import(demoContacts(todayLocal()).filter(draft => !findDuplicates(draft, data.contacts).length).map(draft => createContact(draft, randomUUID(), now)));
        await data.refresh(); data.runSync();
      })} />;
  } else if (tab === 'contacts') {
    content = <ContactsScreen contacts={data.contacts} filters={filters} setFilters={setFilters} open={open}
      add={() => { setEdit({ draft: emptyDraft() }); setScreen('editor'); }} exportVisible={exportSelection} />;
  } else if (tab === 'pipeline') {
    content = <Pipeline contacts={data.contacts} stageIds={stageIds} open={open} customize={() => setScreen('stages')} />;
  } else if (tab === 'profile') {
    content = <Profile lang={lang} appearance={data.appearance} biometric={data.biometric} cloudAvailable={Boolean(data.cloud)}
      session={data.session} enabled={data.sync} syncOwner={data.syncOwner} syncStatus={data.syncStatus} count={data.conflicts.length} busy={busy} retention={data.retention}
      onLanguage={value => void work(() => data.changeLanguage(value))} onAppearance={value => void work(() => data.changeAppearance(value))}
      onLock={() => void work(() => data.toggleBiometric(t('Confirm biometric preference', '确认生物识别设置')))}
      onExport={() => exportSelection(data.contacts)} onImport={previewImport} onOtp={otp}
      onNativeImport={() => void work(async () => { const draft = await pickNativeContact(); if (draft) { setEdit({ draft }); setScreen('editor'); } })}
      onAuth={provider => void work(async () => { if (data.cloud) await oauthSignIn(data.cloud, provider); })}
      onSignOut={() => void work(data.signOut)} onEnable={() => {
        if (data.sync) void work(data.pauseSync);
        else confirm(t('Enable cloud synchronization?', '启用云端同步？'), t('This account will upload contacts, notes, tags, and card images to your private Supabase workspace.',
          '此账户将把联系人、备注、标签和名片图片上传至私有的 Supabase 工作区。'), t('Enable', '启用'), data.enableSync);
      }} onSync={data.runSync} onConflicts={() => setScreen('conflicts')}
      onTeam={() => setScreen('team')}
      onCrm={() => setScreen('crm')}
      onBackup={() => setScreen('backup')}
      onRetention={days => {
        if (!days) void work(() => data.changeRetention(0));
        else confirm(t('Enable automatic retention?', '启用自动保留期限？'),
          t('Contacts marked Closed or inactive will be deleted after ' + days + ' days without changes. Synced deletions apply to your other devices.',
            '标记为已关闭或暂停的联系人在 ' + days + ' 天未更新后将被删除。删除操作会同步至其他设备。'),
          t('Set retention', '设置期限'), () => data.changeRetention(days), true);
      }}
      onClear={() => confirm(t('Erase this device’s CardAtlas data?', '清除此设备的 CardAtlas 数据？'),
        t('This removes local contacts, images, preferences, and scheduled reminders. Export a copy first if needed.', '此操作将清除本地联系人、图片、偏好设置与提醒。如需保留，请先导出。'), t('Erase device data', '清除本地数据'), eraseLocal, true)}
      onPurge={() => confirm(t('Erase personal cloud data?', '清除个人云端数据？'),
        t('This removes the personal cloud address book, its card images, and contacts shared from this workspace. Pause sync on your other devices before continuing.',
          '此操作将移除个人云端通讯录、名片图片及此工作区共享的联系人。继续前请在其他设备上暂停同步。'),
        t('Erase cloud data', '清除云端数据'), purgeCloud, true)} />;
  } else {
    content = <><View><Text kind="title">{t('Scan a card', '扫描名片')}</Text><Text kind="muted">{t('Review every card before saving.', '保存前请逐张核对名片。')}</Text></View>
      <View accessibilityElementsHidden style={{ alignItems: 'center', justifyContent: 'center', height: 166, borderRadius: 24, backgroundColor: c.hero }}>
        <Icon name="scan-outline" size={114} color={c.lime} /></View>
      {cameraBatch === null ? <><Button label={t('Take a photo', '拍摄名片')} icon="camera-outline" variant="solid" onPress={() => void work(() => scanCamera())} disabled={busy} />
        <View style={wrap}><Button label={t('Photo gallery', '从相册导入')} icon="images-outline" onPress={() => void work(() => scanGallery(false))} disabled={busy} />
          <Button label={t('Batch import', '批量导入')} icon="albums-outline" onPress={() => void work(() => scanGallery(true))} disabled={busy} />
          <Button label={t('Camera batch', '相机批量扫描')} icon="camera-outline" onPress={() => setCameraBatch([])} disabled={busy} /></View></>
        : <Panel><Text kind="heading">{t(cameraBatch.length + ' cards queued', '已拍摄 ' + cameraBatch.length + ' 张名片')}</Text>
          <Button label={t('Capture another card', '继续拍摄名片')} icon="camera-outline" onPress={() => void work(() => scanCamera())} disabled={busy} />
          <Button label={t('Review batch', '核对所拍名片')} variant="solid" disabled={busy || !cameraBatch.length} onPress={() => {
            const assets = cameraBatch;
            setCameraBatch(null);
            void work(() => beginReview(assets));
          }} />
          <Button label={t('Discard captured photos', '放弃所拍照片')} variant="danger" disabled={busy} onPress={() => {
            if (cameraBatch.length) confirm(t('Discard this batch?', '放弃本批照片？'), t('The unsaved photos will be deleted.', '未保存的照片将被删除。'),
              t('Discard', '放弃'), async () => { cameraBatch.forEach(forgetPickerAsset); setCameraBatch(null); }, true);
            else setCameraBatch(null);
          }} /></Panel>}
      <Panel><Text kind="heading">{t('On-device OCR scripts', '本地 OCR 文字类型')}</Text><View style={wrap}>
        {scripts.map(([code, en, zh]) => <Chip key={code} label={t(en, zh)} selected={ocrScripts.includes(code)} onPress={() =>
          setOcrScripts(current => current.includes(code) ? current.length < 2 ? current : current.filter(item => item !== code) : [...current, code])} />)}</View>
        <Text kind="muted">{t('Use cloud OCR from the review screen for Arabic or Russian when a provider is configured.', '配置服务商后，可在核对页面使用适用于阿拉伯文或俄文的云端 OCR。')}</Text>
      </Panel></>;
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor: c.background }} edges={['top', 'left', 'right', 'bottom']}>
    {(notice || data.cloudError) && <View accessibilityLiveRegion="polite" style={[split, { paddingHorizontal: 18, paddingVertical: 6, backgroundColor: c.soft }]}>
      <Text kind="small" style={{ flex: 1 }}>{notice || data.cloudError}</Text>
      {notice && <IconButton icon="close" label={t('Dismiss', '关闭提示')} onPress={() => setNotice('')} />}
    </View>}
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, padding: 16, paddingTop: 12,
      paddingBottom: 26, width: '100%', maxWidth: 690, alignSelf: 'center' }}>{content}</ScrollView>
    {busy && <View accessibilityLiveRegion="polite" style={[row, { paddingHorizontal: 19, paddingVertical: 7, backgroundColor: c.soft }]}>
      <ActivityIndicator color={c.accent} size="small" /><Text kind="small">{t('Working…', '正在处理…')}</Text>
    </View>}
    {screen === 'editor' && edit && <View style={{ paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderColor: c.line, backgroundColor: c.card }}>
      <Button label={t('Save contact', '保存联系人')} icon="checkmark" variant="solid" onPress={commit} disabled={busy} />
    </View>}
    {screen === 'tabs' && <View style={{ flexDirection: 'row', justifyContent: 'space-evenly', borderTopWidth: 1,
      borderColor: c.line, backgroundColor: c.card, paddingHorizontal: 5, paddingVertical: 6 }}>
      {tabs.map(([key, plain, filled, en, zh]) => <Pressable accessibilityRole="tab" accessibilityLabel={t(en, zh)}
        accessibilityState={{ selected: key === tab }} onPress={() => { setTab(key); setNotice(''); }} key={key}
        style={{ flex: 1, minHeight: 51, alignItems: 'center', justifyContent: 'center', gap: 3 }}>
        <View style={{ backgroundColor: key === 'scan' ? c.accent : key === tab ? c.soft : 'transparent',
          paddingHorizontal: 13, paddingVertical: 3, borderRadius: 13 }}>
          <Icon name={tab === key ? filled : plain} color={key === 'scan' ? c.onAccent : tab === key ? c.accent : c.muted} size={21} />
        </View>
        <Text kind="small" style={{ fontSize: 11, color: tab === key ? c.accent : c.muted }}>{t(en, zh)}</Text>
      </Pressable>)}
    </View>}
  </SafeAreaView>;
}

function forgetPickerAsset(asset: ImagePicker.ImagePickerAsset) {
  try {
    const file = new File(asset.uri);
    if (isCacheFile(file.uri) && file.exists) file.delete();
  } catch { /* Provider-managed source files are left intact. */ }
}
