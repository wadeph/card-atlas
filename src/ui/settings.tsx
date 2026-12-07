import React, { useState } from 'react';
import { View } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import type { Contact } from '../domain/contact';
import type { ExportFormat } from '../data/exchangeFiles';
import { Button, Chip, Empty, Field, Panel, Text, split, useDesign, wrap, type Lang } from './design';

export type Appearance = 'system' | 'light' | 'dark';

export function Profile({ lang, appearance, biometric, cloudAvailable, session, enabled, syncOwner, syncStatus, count, busy, retention, onLanguage, onAppearance,
  onLock, onExport, onImport, onNativeImport, onAuth, onOtp, onSignOut, onEnable, onSync, onConflicts, onClear, onPurge, onTeam, onCrm, onRetention, onBackup }: {
  lang: Lang; appearance: Appearance; biometric: boolean; cloudAvailable: boolean; session: Session | null;
  enabled: boolean; syncOwner: string | null; syncStatus: 'idle' | 'syncing' | 'done' | 'failed'; count: number; busy: boolean;
  onLanguage: (lang: Lang) => void; onAppearance: (mode: Appearance) => void; onLock: () => void;
  onExport: () => void; onImport: () => void; onNativeImport: () => void; onAuth: (provider: 'apple' | 'google') => void;
  onOtp: (email: string, code?: string) => Promise<boolean>; onSignOut: () => void; onEnable: () => void;
  onSync: () => void; onConflicts: () => void; onClear: () => void; onPurge: () => void; onTeam: () => void; onCrm: () => void;
  retention: number; onRetention: (days: number) => void; onBackup?: () => void;
}) {
  const { t } = useDesign();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [waiting, setWaiting] = useState(false);
  return <>
    <View><Text kind="title">{t('Profile', '我的')}</Text><Text kind="muted">{t('Preferences, data, and synchronization', '偏好设置、数据与同步')}</Text></View>
    <Panel><Text kind="heading">{t('Appearance', '外观')}</Text><View style={wrap}>
      {(['system', 'light', 'dark'] as const).map(mode => <Chip key={mode} label={{ system: t('System', '跟随系统'), light: t('Light', '浅色'), dark: t('Dark', '深色') }[mode]}
        selected={mode === appearance} onPress={() => onAppearance(mode)} />)}</View>
      <Text kind="small">{t('Language', '语言')}</Text><View style={wrap}><Chip label="English" selected={lang === 'en'} onPress={() => onLanguage('en')} />
        <Chip label="简体中文" selected={lang === 'zh'} onPress={() => onLanguage('zh')} /></View>
    </Panel>
    <Panel><Text kind="heading">{t('Contact files', '联系人文件')}</Text>
      <Text kind="muted">{t('Import an exported address book or share your contacts as Excel, CSV, or vCard.', '导入已导出的通讯录，或分享 Excel、CSV、vCard 格式的联系人。')}</Text>
      <View style={wrap}><Button label={t('Import contacts', '导入联系人')} icon="download-outline" onPress={onImport} disabled={busy} />
        <Button label={t('Choose phone contact', '从手机通讯录选择')} icon="person-add-outline" onPress={onNativeImport} disabled={busy} />
        <Button label={t('Export all contacts', '导出所有联系人')} icon="share-outline" onPress={onExport} disabled={busy} />
        {onBackup && <Button label={t('Encrypted backup', '加密备份')} icon="lock-closed-outline" onPress={onBackup} disabled={busy} />}</View>
    </Panel>
    <Panel><View style={split}><Text kind="heading" style={{ flex: 1 }}>{t('Cloud synchronization', '云端同步')}</Text>
      <Chip label={enabled ? t('Enabled', '已启用') : t('Off', '关闭')} selected={enabled} /></View>
      {!cloudAvailable ? <Text kind="muted">{t('This build stores your data on this device. Cloud features become available after Supabase setup.',
        '当前版本将数据保存于本设备。配置 Supabase 后可使用云端功能。')}</Text>
        : session ? <>
          <Text kind="muted">{session.user.email || t('Signed in', '已登录')}</Text>
          <View style={wrap}><Button label={enabled ? t('Pause sync', '暂停同步') : t('Enable sync', '启用同步')} onPress={onEnable}
            disabled={busy || Boolean(syncOwner && syncOwner !== session.user.id)} />
            {enabled && <Button label={t('Sync now', '立即同步')} icon="sync-outline" onPress={onSync} disabled={syncStatus === 'syncing' || busy} />}
            <Button label={t('Team workspaces', '团队工作区')} icon="people-outline" onPress={onTeam} disabled={busy} />
            <Button label={t('CRM integrations', 'CRM 集成')} icon="git-network-outline" onPress={onCrm} disabled={busy} />
            <Button label={t('Sign out', '退出登录')} icon="log-out-outline" onPress={onSignOut} disabled={busy} /></View>
          {enabled && <Text kind="muted">{{ idle: t('Waiting to sync', '等待同步'), syncing: t('Synchronizing…', '正在同步…'), done: t('Sync is up to date', '已完成同步'),
            failed: t('Sync paused after an error. Your changes are saved on this device.', '同步遇到错误，修改已保存在本设备。') }[syncStatus]}</Text>}
          {syncOwner && syncOwner !== session.user.id && <Text kind="muted">{t('This local database is linked to another account.', '本地数据库关联的是另一个账户。')}</Text>}
          {count > 0 && <Button label={t('Review sync conflicts', '查看同步冲突') + ' · ' + count} icon="git-compare-outline" onPress={onConflicts} />}
        </> : <>
          <Field label={t('Email address', '电子邮件')} keyboardType="email-address" autoCapitalize="none" value={email}
            onChangeText={value => { setEmail(value); setWaiting(false); }} />
          {waiting && <Field label={t('Email verification code', '邮件验证码')} keyboardType="number-pad" value={code} onChangeText={setCode} />}
          <Button label={waiting ? t('Verify email code', '验证邮件验证码') : t('Send email code', '发送邮件验证码')}
            icon="mail-outline" onPress={() => void onOtp(email, waiting ? code : undefined).then(sent => { if (sent) setWaiting(true); })}
            disabled={busy || !email.includes('@') || (waiting && code.trim().length < 6)} />
          <View style={wrap}><Button label={t('Continue with Google', '使用 Google 登录')} icon="logo-google" onPress={() => onAuth('google')} disabled={busy} />
            <Button label={t('Continue with Apple', '使用 Apple 登录')} icon="logo-apple" onPress={() => onAuth('apple')} disabled={busy} /></View>
        </>}
    </Panel>
    <Panel><Text kind="heading">{t('Privacy and security', '隐私与安全')}</Text>
      <Button label={biometric ? t('Turn off biometric lock', '关闭生物识别锁') : t('Enable biometric lock', '启用生物识别锁')}
        icon="finger-print-outline" onPress={onLock} disabled={busy} />
      <Text kind="small">{t('Retention for closed contacts', '已关闭联系人的保留期限')}</Text>
      <View style={wrap}>{[0, 90, 180, 365].map(days => <Chip key={days}
        label={days ? t(days + ' days', days + ' 天') : t('Keep indefinitely', '长期保留')}
        selected={days === retention} onPress={() => { if (!busy && days !== retention) onRetention(days); }} />)}</View>
      <Button label={t('Erase this device’s data', '清除此设备的数据')} variant="danger" icon="trash-outline" onPress={onClear} disabled={busy} />
      {session && <Button label={t('Erase personal cloud data', '清除个人云端数据')} variant="danger" icon="cloud-offline-outline" onPress={onPurge} disabled={busy} />}
    </Panel>
  </>;
}

export function BackupScreen({ busy, count, onCreate, onRestore, onClose }: {
  busy: boolean; count: number; onCreate: (passphrase: string) => void;
  onRestore: (passphrase: string) => void; onClose: () => void;
}) {
  const { t } = useDesign();
  const [mode, setMode] = useState<'create' | 'restore'>('create');
  const [passphrase, setPassphrase] = useState('');
  const [verification, setVerification] = useState('');
  const valid = [...passphrase].length >= 12 && (mode === 'restore' || (count > 0 && passphrase === verification));
  const reset = () => { setPassphrase(''); setVerification(''); };
  return <>
    <Text kind="title">{t('Encrypted backup', '加密备份')}</Text>
    <View style={wrap}><Chip label={t('Create backup', '创建备份')} selected={mode === 'create'} onPress={() => { if (!busy) { setMode('create'); reset(); } }} />
      <Chip label={t('Restore backup', '恢复备份')} selected={mode === 'restore'} onPress={() => { if (!busy) { setMode('restore'); reset(); } }} /></View>
    <Panel><Text kind="muted">{mode === 'create'
      ? t('The encrypted file includes your address book, contact history, and card images. Keep the passphrase to restore it on another installation.',
        '加密文件包含通讯录、联系人历史与名片图片。请妥善保存密码，以供在其他设备恢复。')
      : t('Choose an encrypted CardAtlas backup. Contacts already on this device will be merged by their saved identifiers.',
        '选择 CardAtlas 加密备份。本设备已有的联系人将按原始编号合并。')}</Text>
      <Field label={t('Backup passphrase', '备份密码')} placeholder={t('At least 12 characters', '至少 12 个字符')} secureTextEntry
        autoCapitalize="none" autoCorrect={false} autoComplete="off" editable={!busy} value={passphrase} onChangeText={setPassphrase} />
      {mode === 'create' && <Field label={t('Confirm passphrase', '确认备份密码')} secureTextEntry autoCapitalize="none"
        autoCorrect={false} autoComplete="off" editable={!busy} value={verification} onChangeText={setVerification} />}
      <Button label={mode === 'create' ? t('Encrypt and share', '加密并分享') : t('Choose and restore file', '选择文件并恢复')}
        icon={mode === 'create' ? 'share-outline' : 'folder-open-outline'} variant="solid" disabled={busy || !valid} onPress={() => {
          if (mode === 'create') onCreate(passphrase); else onRestore(passphrase);
          reset();
        }} />
    </Panel>
    <Button label={t('Back', '返回')} onPress={onClose} disabled={busy} />
  </>;
}

export function ExportScreen({ contacts, onExport, onClose, busy }: {
  contacts: Contact[]; onExport: (format: ExportFormat) => void; onClose: () => void; busy: boolean;
}) {
  const { t } = useDesign();
  const formats: [ExportFormat, string][] = [
    ['xlsx', 'Microsoft Excel (.xlsx)'], ['csv', 'CSV (.csv)'], ['vcf', 'vCard (.vcf)'], ['google', t('Google Contacts CSV', 'Google 通讯录 CSV')],
    ['outlook', t('Microsoft Outlook CSV', 'Microsoft Outlook CSV')],
  ];
  return <>
    <Text kind="title">{t('Export contacts', '导出联系人')}</Text>
    <Text kind="muted">{t(contacts.length + ' contacts selected. Exported files contain contact information.', '已选择 ' + contacts.length + ' 位联系人。导出的文件包含联系人信息。')}</Text>
    {contacts.length ? <Panel>{formats.map(([format, title]) =>
      <Button key={format} label={title} icon="download-outline" onPress={() => onExport(format)} disabled={busy} />)}</Panel>
      : <Panel><Empty icon="document-outline" title={t('No contacts selected', '未选择联系人')} message={t('Add contacts or broaden your filters.', '请添加联系人或扩大筛选范围。')} /></Panel>}
    <Button label={t('Back', '返回')} onPress={onClose} />
  </>;
}
