import React, { useEffect, useRef, useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { type SupabaseClient } from '@supabase/supabase-js';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import * as Picker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { type Contact, type ContactActivity, stages } from '../domain/contact';
import { draftFollowup, researchCompany, summarizeMeeting, transcribe, type CompanyResearch, type FollowupDraft, type MeetingAnalysis } from '../data/relationshipAi';
import { isCacheFile } from '../data/media';
import { Button, Chip, Field, Panel, Text, split, useDesign, wrap } from './design';
import { stageName } from './labels';

export function Activities({ onClose, onSave, busy }: {
  onClose: () => void; onSave: (kind: ContactActivity['kind'], text: string) => void; busy: boolean;
}) {
  const { t } = useDesign();
  const [kind, setKind] = useState<ContactActivity['kind']>('meeting');
  const [value, setValue] = useState('');
  const types: [ContactActivity['kind'], string][] = [['meeting', t('Meeting', '会议')], ['note', t('Note', '备注')],
    ['call', t('Call', '通话')], ['quote', t('Quotation', '报价')]];
  return <><Text kind="title">{t('Record an activity', '记录活动')}</Text>
    <Panel><View style={wrap}>{types.map(([key, title]) => <Chip key={key} label={title} selected={key === kind} onPress={() => setKind(key)} />)}</View>
      <Field label={t('Activity notes', '活动记录')} value={value} onChangeText={setValue} maxLength={16000} multiline />
      <Button label={t('Save activity', '保存活动')} icon="checkmark" variant="solid" onPress={() => onSave(kind, value.trim())} disabled={!value.trim() || busy} />
    </Panel><Button label={t('Back', '返回')} onPress={onClose} disabled={busy} /></>;
}

export function CustomStages({ existing, used, onSave, onClose }: {
  existing: string[]; used: string[]; onSave: (stages: string[]) => void; onClose: () => void;
}) {
  const { t, lang } = useDesign();
  const [ids, setIds] = useState(existing);
  const [name, setName] = useState('');
  const trimmed = name.trim();
  return <><Text kind="title">{t('Pipeline stages', '销售阶段')}</Text>
    <Panel><Text kind="heading">{t('Default stages', '默认阶段')}</Text>
      <View style={wrap}>{stages.map(id => <Chip key={id} label={stageName(id, lang)} />)}</View>
    </Panel>
    <Panel><Text kind="heading">{t('Custom stages', '自定义阶段')}</Text>{ids.map(id =>
      <View key={id} style={split}><Text style={{ flex: 1 }}>{id}</Text>
        <Button label={t('Remove', '移除')} disabled={used.includes(id)} onPress={() => setIds(ids.filter(item => item !== id))} variant="ghost" /></View>)}
      <Field label={t('New stage name', '新阶段名称')} value={name} onChangeText={setName} maxLength={40} />
      <Button icon="add-outline" label={t('Add stage', '添加阶段')} disabled={!trimmed || ids.includes(trimmed) || (stages as readonly string[]).includes(trimmed) || ids.length >= 20}
        onPress={() => { setIds([...ids, trimmed]); setName(''); }} />
      <Button label={t('Save stages', '保存阶段')} variant="solid" onPress={() => onSave(ids)} />
    </Panel><Button label={t('Back', '返回')} onPress={onClose} /></>;
}

type AudioFile = { uri: string; name: string; mime?: string | null };

function removeCachedAudio(audio?: AudioFile) {
  if (!audio || !isCacheFile(audio.uri)) return;
  try { const file = new File(audio.uri); if (file.exists) file.delete(); }
  catch { /* OS cache management may already have removed it. */ }
}

export function Assistant({ client, contact, onClose, fail, saveActivity }: {
  client: SupabaseClient; contact: Contact; onClose: () => void; fail: (error: unknown) => void;
  saveActivity: (text: string, kind: ContactActivity['kind']) => Promise<void>;
}) {
  const { t, lang, c } = useDesign();
  const [mode, setMode] = useState<'company' | 'meeting' | 'email'>('company');
  const [working, setWorking] = useState(false);
  const [consented, setConsented] = useState(false);
  const [company, setCompany] = useState<CompanyResearch>();
  const [meeting, setMeeting] = useState<MeetingAnalysis>();
  const [email, setEmail] = useState<FollowupDraft>();
  const [transcript, setTranscript] = useState('');
  const [audio, setAudio] = useState<AudioFile>();
  const currentAudio = useRef<AudioFile | undefined>(undefined);
  const running = useRef(false);
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000 });
  const recording = useAudioRecorderState(recorder, 300);

  function setFile(file?: AudioFile) {
    removeCachedAudio(currentAudio.current);
    currentAudio.current = file;
    setAudio(file);
  }

  useEffect(() => () => {
    removeCachedAudio(currentAudio.current);
    void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
  }, []);

  async function run(task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setWorking(true);
    try { await task(); } catch (error) { fail(error); }
    finally { setWorking(false); running.current = false; }
  }

  function ask(title: string, description: string, task: () => Promise<void>, button = t('Continue', '继续')) {
    Alert.alert(title, description, [{ text: t('Cancel', '取消'), style: 'cancel' }, { text: button, onPress: () => void run(task) }]);
  }

  async function chooseAudio() {
    const result = await Picker.getDocumentAsync({ type: ['audio/*', 'video/mp4'], copyToCacheDirectory: true });
    if (result.canceled) return;
    const { uri, name, mimeType, size } = result.assets[0];
    const file = { uri, name, mime: mimeType };
    if ((size ?? new File(uri).size) > 16 * 1024 * 1024) {
      removeCachedAudio(file);
      throw new Error(t('Select an audio file that is 16 MiB or smaller.', '请选择不超过 16 MiB 的音频文件。'));
    }
    setFile(file);
  }

  async function record() {
    const permission = await AudioModule.requestRecordingPermissionsAsync();
    if (!permission.granted) throw new Error(t('Allow microphone access to record a meeting.', '请授予麦克风权限以录制会议。'));
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
  }

  async function stop() {
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    if (recorder.uri) {
      const file = { uri: recorder.uri, name: 'meeting.m4a', mime: 'audio/mp4' };
      if (new File(file.uri).size > 16 * 1024 * 1024) {
        removeCachedAudio(file);
        throw new Error(t('This recording exceeds the 16 MiB transcription limit.', '此录音超出 16 MiB 转写限制。'));
      }
      setFile(file);
    }
  }

  const meetingText = meeting ? [
    meeting.summary, meeting.highlights.map(value => '• ' + value).join('\n'),
    meeting.requirements.map(value => t('Requirement', '需求') + ' · ' + value).join('\n'),
    meeting.opportunities.map(value => t('Opportunity', '商机') + ' · ' + value).join('\n'),
    meeting.actions.map(action => [action.item, action.owner, action.dueDate].filter(Boolean).join(' · ')).join('\n'),
  ].filter(Boolean).join('\n\n') : '';

  function emailClient() {
    if (!email || !contact.email) return;
    const url = 'mailto:' + encodeURIComponent(contact.email) + '?subject=' + encodeURIComponent(email.subject) + '&body=' + encodeURIComponent(email.body);
    void Linking.openURL(url).catch(fail);
  }

  const options = [
    { id: 'company', title: t('Company research', '公司调研') },
    { id: 'meeting', title: t('Meeting', '会议') },
    { id: 'email', title: t('Follow-up email', '跟进邮件') },
  ] as const;
  return <><View style={split}><Text kind="title" style={{ flex: 1 }}>{t('Relationship assistant', '客户关系助手')}</Text>
    <Button label={t('Back', '返回')} onPress={onClose} disabled={working || recording.isRecording} /></View>
    <View style={wrap}>{options.map(option => <Chip key={option.id} label={option.title} selected={mode === option.id}
      onPress={() => { if (!recording.isRecording && !working) setMode(option.id); }} />)}</View>
    {working && <Text kind="muted" accessibilityLiveRegion="polite">{t('Working…', '正在处理…')}</Text>}
    {mode === 'company' && <>
      <Panel><Text kind="heading">{contact.company || t('Company name is required', '请先填写公司名称')}</Text>
        <Button label={t('Research public sources', '检索公开来源')} icon="search-outline" disabled={!contact.company || working} onPress={() =>
          ask(t('Research this company?', '调研此公司？'), t('The company name and website domain will be sent to OpenAI for a public web search.',
            '公司名称及网站域名将发送给 OpenAI，用于检索公开网页。'), async () => setCompany(await researchCompany(client, contact, lang)))} />
      </Panel>
      {company && <><Panel><Text kind="heading">{t('Findings from public sources', '公开来源信息')}</Text>
        {companyItems(company, t).map(({ field, title, value, index }, id) => <View key={id} style={{ gap: 4, marginBottom: 5 }}>
          <Text kind="small">{title}</Text><Text selectable>{value}</Text>
          <View style={wrap}>{company.references.filter(reference => field === reference.field && index === reference.index).flatMap(reference =>
            reference.urls.map(url => {
              const source = company.sources.find(item => item.url === url);
              return source && /^https?:\/\//i.test(url) ? <Text key={url} accessibilityRole="link" onPress={() => void Linking.openURL(url).catch(fail)}
                kind="small" style={{ color: c.accent, textDecorationLine: 'underline' }}>{source.title} · {source.retrievedAt.slice(0, 10)}</Text> : null;
            }))}</View>
        </View>)}
        {!company.overview && !company.sources.length && <Text kind="muted">{t('The search returned no sourced findings.', '没有检索到来源明确的信息。')}</Text>}
      </Panel>
        {company.opportunities.length > 0 && <Panel><Text kind="heading">{t('AI assessment · Potential opportunities', 'AI 分析 · 潜在商机')}</Text>
          {company.opportunities.map((value, i) => <Text key={i}>{value}</Text>)}</Panel>}
        <Button label={t('Save company research to history', '保存公司调研至历史记录')} icon="checkmark" onPress={() =>
          void saveActivity([company.overview, ...companyItems(company, t).filter(item => item.field !== 'overview').map(item => item.title + ' · ' + item.value),
            ...company.sources.map(source => source.title + ' · ' + source.retrievedAt + '\n' + source.url),
            ...(company.opportunities.length ? [t('AI assessment', 'AI 分析'), ...company.opportunities] : [])].filter(Boolean).join('\n\n'), 'note')} />
      </>}
    </>}
    {mode === 'meeting' && <>
      <Panel><Text kind="heading">{t('Meeting audio', '会议音频')}</Text>
        <Text kind="muted">{t('Ask everyone involved before recording or uploading a meeting.', '录制或上传前，请先征得所有与会者同意。')}</Text>
        {recording.isRecording ? <Button label={t('Stop recording', '停止录音') + ' · ' + Math.floor(recording.durationMillis / 1_000) + 's'}
          icon="stop-circle-outline" onPress={() => void run(stop)} variant="danger" disabled={working} /> :
          <View style={wrap}><Button label={t('Record meeting', '录制会议')} icon="mic-outline" disabled={working} onPress={() =>
            ask(t('Has everyone agreed to recording?', '所有与会者都同意录音了吗？'),
              t('Recording starts when you confirm and allow microphone access.', '确认并授予麦克风权限后开始录音。'), record, t('Everyone agreed', '所有人已同意'))} />
            <Button label={t('Choose audio file', '选择音频文件')} icon="folder-open-outline" onPress={() => void run(chooseAudio)} disabled={working} /></View>}
        {audio && <><Text kind="small">{audio.name}</Text><View style={wrap}>
          <Button label={t('Transcribe audio', '转写音频')} icon="document-text-outline" disabled={working || recording.isRecording} onPress={() =>
            ask(t('Send meeting audio for transcription?', '发送会议音频以进行转写？'),
              t('With participant consent, this audio will be sent through Supabase to OpenAI for multilingual transcription.',
                '在获得与会者同意后，此音频将通过 Supabase 发送到 OpenAI 进行多语言转写。'),
              async () => { setTranscript(await transcribe(client, audio.uri, audio.name, audio.mime)); setConsented(true); }, t('Send audio', '发送音频'))} />
          <Button label={t('Remove audio file', '移除音频文件')} onPress={() => setFile()} disabled={working || recording.isRecording} /></View></>}
      </Panel>
      <Panel><Field label={t('Transcript', '会议转写文本')} placeholder={t('Paste a transcript or transcribe an audio file.', '粘贴会议转写文本，或转写音频文件。')}
        multiline maxLength={18000} value={transcript} onChangeText={setTranscript} />
        <Button label={t('Summarize meeting', '生成会议摘要')} icon="sparkles-outline" disabled={!transcript.trim() || working || recording.isRecording} onPress={() =>
          ask(t('Send this transcript for analysis?', '发送会议转写文本进行分析？'), t('The transcript will be sent to OpenAI through Supabase. Confirm you have permission to share it.',
            '转写文本将通过 Supabase 发送到 OpenAI，请确认您有权共享此内容。'), async () => { setMeeting(await summarizeMeeting(client, transcript.trim(), lang)); setConsented(true); })} />
        {transcript.trim() && <Button label={t('Save transcript locally', '保存转写文本')} disabled={working || recording.isRecording}
          onPress={() => void saveActivity(transcript.trim(), 'meeting')} />}
      </Panel>
      {meeting && <Panel><Text kind="heading">{t('AI meeting analysis', 'AI 会议分析')}</Text><Text selectable>{meetingText}</Text>
        {consented && <Button label={t('Save analysis and transcript', '保存分析及转写文本')} variant="solid" onPress={() =>
          void saveActivity(meetingText + '\n\n' + t('Transcript', '转写文本') + '\n' + transcript.trim(), 'meeting')} />}</Panel>}
    </>}
    {mode === 'email' && <Panel><Text kind="heading">{t('Follow-up draft', '跟进邮件草稿')}</Text>
      <Button label={t('Generate email draft', '生成邮件草稿')} icon="mail-outline" disabled={working} onPress={() =>
        ask(t('Share meeting context for drafting?', '共享会议内容以起草邮件？'),
          t('OpenAI receives the contact name, company, opportunity, and the latest saved meeting notes.', 'OpenAI 将收到联系人姓名、公司、商机及最新保存的会议记录。'),
          async () => setEmail(await draftFollowup(client, contact, lang)))} />
      {email && <><Field label={t('Subject', '主题')} value={email.subject} onChangeText={subject => setEmail({ ...email, subject })} />
        <Field label={t('Email body', '正文')} value={email.body} multiline onChangeText={body => setEmail({ ...email, body })} />
        <Button label={t('Open draft in email app', '在邮件应用中打开草稿')} disabled={!contact.email} onPress={emailClient} /></>}
    </Panel>}
  </>;
}

function companyItems(company: CompanyResearch, t: (en: string, zh: string) => string) {
  return [
    ...([
      ['overview', t('Overview', '概况')], ['headquarters', t('Headquarters', '总部')], ['industry', t('Industry', '行业')],
      ['size', t('Estimated size', '规模估计')], ['officialWebsite', t('Official website', '官方网站')], ['linkedin', 'LinkedIn'],
    ] as const).flatMap(([field, title]) => company[field] ? [{ field, title, value: company[field], index: null }] : []),
    ...company.products.map((value, index) => ({ field: 'products', title: t('Product or service', '产品或服务'), value, index })),
    ...company.news.map((value, index) => ({ field: 'news', title: t('Recent news', '近期新闻'), value, index })),
  ];
}
