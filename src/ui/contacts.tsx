import React, { useEffect, useMemo, useState } from 'react';
import { Image, Linking, Pressable, TextInput, View } from 'react-native';
import { imageDataUri } from '../data/media';
import { filterContacts, filterFields, type Contact, type ContactDraft, type ContactFilters, type FilterField, type TextField } from '../domain/contact';
import type { Recognition } from '../domain/recognition';
import { Button, Chip, Empty, Field, Icon, IconButton, Panel, Text, row, split, useDesign, wrap } from './design';
import { label, stageName } from './labels';

export function Avatar({ name }: { name: string }) {
  const { c } = useDesign();
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('').toUpperCase();
  const tint = (name.codePointAt(0) ?? 0) % 3;
  return <View style={{ minWidth: 43, height: 43, paddingHorizontal: 5, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
    backgroundColor: [c.soft, c.amberBg, c.hero][tint] }}>
    <Text kind="small" style={{ color: [c.accent, c.amber, c.heroText][tint] }}>{initials || '•'}</Text>
  </View>;
}

export function ContactRow({ contact, onPress }: { contact: Contact; onPress: () => void }) {
  const { t, c } = useDesign();
  return <Pressable accessibilityRole="button" style={({ pressed }) => [row, { paddingVertical: 9, opacity: pressed ? 0.64 : 1 }]} onPress={onPress}>
    <Avatar name={contact.fullName || contact.company} />
    <View style={{ flex: 1 }}>
      <Text numberOfLines={1} style={{ fontWeight: '700' }}>{contact.fullName || contact.company || t('Unnamed contact', '未命名联系人')}</Text>
      {Boolean(contact.fullName && contact.company || contact.jobTitle) && <Text kind="muted" numberOfLines={1}>
        {[contact.fullName ? contact.company : '', contact.jobTitle].filter(Boolean).join(' · ')}
      </Text>}
    </View>
    {contact.favorite && <Icon name="star" size={17} color={c.amber} />}
    <Icon name="chevron-forward" size={16} color={c.muted} />
  </Pressable>;
}

export function ContactsScreen({ contacts, filters, setFilters, open, add, exportVisible }: {
  contacts: Contact[]; filters: ContactFilters; setFilters: (value: ContactFilters) => void; open: (contact: Contact) => void;
  add: () => void; exportVisible: (items: Contact[]) => void;
}) {
  const { t, lang, c } = useDesign();
  const [showFilters, setShowFilters] = useState(false);
  const [facet, setFacet] = useState<FilterField>('country');
  const [limit, setLimit] = useState(60);
  useEffect(() => { setLimit(60); }, [filters]);
  const visible = useMemo(() => filterContacts(contacts, filters), [contacts, filters]);
  const options = useMemo(() => [...new Set(contacts.flatMap(item => {
    const values = item[facet];
    return Array.isArray(values) ? values : [values];
  }).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [contacts, facet]);
  return <>
    <View style={split}><View style={{ flex: 1 }}><Text kind="title">{t('Contacts', '联系人')}</Text>
      <Text kind="muted">{t(String(contacts.length) + ' in your address book', '通讯录中有 ' + contacts.length + ' 位联系人')}</Text></View>
      <IconButton icon="add" label={t('New contact', '新建联系人')} onPress={add} />
    </View>
    <View style={[row, { paddingHorizontal: 13, borderWidth: 1, borderRadius: 14, backgroundColor: c.card, borderColor: c.line }]}>
      <Icon name="search-outline" /><TextInput value={filters.query ?? ''} onChangeText={query => setFilters({ ...filters, query })}
        accessibilityLabel={t('Search contacts', '搜索联系人')} placeholder={t('Name, company, event, or notes', '姓名、公司、活动或备注')}
        placeholderTextColor={c.muted} style={{ color: c.text, minHeight: 49, flex: 1, fontSize: 15 }} />
      <Pressable accessibilityRole="button" accessibilityLabel={t('Advanced filters', '高级筛选')} accessibilityState={{ expanded: showFilters }}
        onPress={() => setShowFilters(!showFilters)} hitSlop={10}><Icon name="options-outline" /></Pressable>
    </View>
    <View style={wrap}>
      <Chip label={t('A–Z', '按字母排序')} selected={!filters.recent} onPress={() => setFilters({ ...filters, recent: false })} />
      <Chip label={t('Recently added', '最近添加')} selected={Boolean(filters.recent)} onPress={() => setFilters({ ...filters, recent: true })} />
      <Chip label={t('Favorites', '收藏')} selected={Boolean(filters.favorites)} onPress={() => setFilters({ ...filters, favorites: !filters.favorites })} />
    </View>
    {showFilters && <Panel>
      <View style={split}><Text kind="heading">{t('Advanced filters', '高级筛选')}</Text>
        <Button label={t('Clear filters', '清除筛选')} variant="ghost" onPress={() => setFilters({ query: filters.query, recent: filters.recent })} />
      </View>
      <View style={wrap}>{filterFields.map(key => <Chip key={key} label={label(key, lang)} selected={key === facet}
        onPress={() => setFacet(key)} />)}</View>
      <View style={wrap}>
        <Chip label={t('Any', '全部')} selected={!filters[facet]} onPress={() => setFilters({ ...filters, [facet]: '' })} />
        {options.map(option => <Chip key={option} label={option} selected={filters[facet] === option} onPress={() => setFilters({ ...filters, [facet]: option })} />)}
      </View>
    </Panel>}
    <View style={wrap}>{filterFields.filter(key => filters[key]).map(key =>
      <Chip key={key} label={(filters[key] ?? '') + ' ×'} selected onPress={() => setFilters({ ...filters, [key]: '' })} />)}</View>
    {visible.length ? <Panel><View style={split}>
      <Text kind="heading">{t('Address book', '通讯录')} · {visible.length}</Text>
      <Button label={t('Export shown', '导出筛选结果')} variant="ghost" icon="share-outline" onPress={() => exportVisible(visible)} />
    </View>{visible.slice(0, limit).map(contact => <ContactRow key={contact.id} contact={contact} onPress={() => open(contact)} />)}
      {visible.length > limit && <Button label={t('Show more contacts', '显示更多联系人')} onPress={() => setLimit(limit + 60)} />}</Panel>
      : <Panel><Empty icon="people-outline" title={t('No contacts to show', '没有联系人')}
        message={t('Scan a card, add a contact, or clear the search and filters.', '扫描名片、添加联系人，或清除搜索及筛选条件。')} /></Panel>}
  </>;
}

export function Photo({ name, heading, onPress }: { name: string; heading: string; onPress?: () => void }) {
  const { c, t } = useDesign();
  const [uri, setUri] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setUri('');
    void imageDataUri(name).then(value => { if (active) setUri(value); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [name]);
  const content = <View style={{ gap: 5 }}>
    <Text kind="small">{heading}</Text>
    {uri && !failed ? <Image accessibilityLabel={heading} source={{ uri }} onError={() => setFailed(true)} resizeMode="contain"
      style={{ width: '100%', height: 164, borderRadius: 12, backgroundColor: c.background }} />
      : <Text kind="muted">{failed ? t('Image unavailable', '图片不可用') : t('Loading image…', '正在加载图片…')}</Text>}
  </View>;
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress}>{content}</Pressable> : content;
}

const recognitionFields: TextField[] = ['fullName','company','jobTitle','department','mobilePhone','officePhone','whatsapp','email','website','address','country','city','linkedin','social'];
const organizationFields: TextField[] = ['industry','customerType','productInterest','event','meetingDate','opportunity','relationshipStatus','followUpDate','dealValue','currency','quotation','notes'];
const webLink = (value: string): string | null => {
  if (!value) return null;
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : 'https://' + value;
  try {
    const url = new URL(candidate);
    return ['https:', 'http:'].includes(url.protocol) && url.hostname.includes('.') && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};

export function ContactEditor({ draft, change, confidence, onSave, onClose, busy, addBack, cloudOCR, classify, batch, embeddedSave = true }: {
  draft: ContactDraft; change: (draft: ContactDraft) => void; confidence?: Recognition['confidence']; onSave: () => void;
  onClose: () => void; busy: boolean; addBack?: () => void; cloudOCR?: (name: string) => void; classify?: () => void; batch?: string; embeddedSave?: boolean;
}) {
  const { lang, t, c } = useDesign();
  const [advanced, setAdvanced] = useState(false);
  const [other, setOther] = useState(false);
  const [evidence, setEvidence] = useState(false);
  const [tags, setTags] = useState(draft.tags.join(', '));
  const [groups, setGroups] = useState(draft.groups.join(', '));
  function editor(key: TextField) {
    return <Field key={key} label={label(key, lang) + (confidence?.[key] === 'review' ? t(' · Review', ' · 待确认') : '')}
      value={draft[key]} onChangeText={value => change({ ...draft, [key]: value })}
      placeholder={key === 'followUpDate' || key === 'meetingDate' ? 'YYYY-MM-DD' : undefined}
      keyboardType={key === 'email' ? 'email-address' : ['mobilePhone', 'officePhone', 'whatsapp'].includes(key) ? 'phone-pad' : 'default'}
      multiline={['notes', 'address', 'rawText', 'qrData'].includes(key)}
      autoCapitalize={['email', 'website', 'linkedin', 'social'].includes(key) ? 'none' : 'sentences'}
      style={confidence?.[key] === 'review' ? { borderColor: c.amber } : undefined} />;
  }

  return <>
    <View style={split}><Text kind="title" style={{ flex: 1 }}>{t('Review contact', '核对联系人')}</Text>
      <IconButton icon="close" label={t('Discard changes', '放弃修改')} onPress={onClose} /></View>
    {batch && <Text kind="muted">{batch}</Text>}
    {draft.cards.length > 0 && <Panel>{draft.cards.map(card => <View key={card.id} style={{ gap: 7 }}>
      <Photo name={card.original} heading={card.side === 'front' ? t('Original front', '正面原图') : t('Original back', '背面原图')} />
      {cloudOCR && <Button label={t('Use cloud OCR for this image', '对此图片使用云端 OCR')} icon="cloud-outline"
        onPress={() => cloudOCR(card.enhanced ?? card.original)} disabled={busy} />}
    </View>)}</Panel>}
    {addBack && <Button label={t('Add reverse side', '添加背面')} icon="add-outline" onPress={addBack} disabled={busy} />}
    {classify && draft.rawText && <Button label={t('Classify OCR text with AI', '使用 AI 分类 OCR 文字')}
      icon="sparkles-outline" disabled={busy} onPress={classify} />}
    <Panel>{recognitionFields.filter((key, index) => index < 8 || draft[key] || other).map(editor)}
      <Button label={other ? t('Hide empty fields', '隐藏空白字段') : t('Show all card fields', '显示所有名片字段')}
        icon={other ? 'chevron-up' : 'chevron-down'} onPress={() => setOther(!other)} /></Panel>
    <Button label={advanced ? t('Hide organization and CRM', '收起分类及客户管理') : t('Organization and CRM fields', '分类及客户管理字段')}
      icon={advanced ? 'chevron-up' : 'chevron-down'} onPress={() => setAdvanced(!advanced)} />
    {advanced && <Panel>{organizationFields.map(editor)}
      <Field label={t('Tags, separated by commas', '标签，用逗号隔开')} value={tags} onChangeText={value => {
        setTags(value); change({ ...draft, tags: value.split(/[,，]/) });
      }} />
      <Field label={t('Groups, separated by commas', '分组，用逗号隔开')} value={groups} onChangeText={value => {
        setGroups(value); change({ ...draft, groups: value.split(/[,，]/) });
      }} />
      <Button label={draft.favorite ? t('Remove favorite', '取消收藏') : t('Add to favorites', '添加收藏')}
        icon={draft.favorite ? 'star' : 'star-outline'} onPress={() => change({ ...draft, favorite: !draft.favorite })} />
    </Panel>}
    {Boolean(draft.rawText || draft.qrData) && <Button label={t('OCR text and QR information', 'OCR 原文及二维码内容')} icon="document-text-outline" onPress={() => setEvidence(!evidence)} />}
    {evidence && <Panel>{editor('rawText')}{editor('qrData')}</Panel>}
    {embeddedSave && <Button label={t('Save contact', '保存联系人')} icon="checkmark" variant="solid" onPress={onSave} disabled={busy} />}
  </>;
}

export function ContactDetail({ contact, onClose, onEdit, onFavorite, onRemove, onExport, onNative, onActivity, onReminder, onCalendar, onStage, onDraftEmail }: {
  contact: Contact; onClose: () => void; onEdit: () => void; onFavorite: () => void; onRemove: () => void; onExport: () => void;
  onNative: () => void; onActivity: () => void; onReminder: () => void; onCalendar: () => void; onStage: () => void; onDraftEmail: () => void;
}) {
  const { c, lang, t } = useDesign();
  const reach = (url: string) => void Linking.openURL(url).catch(() => { /* OS can decline unavailable handlers. */ });
  const number = (contact.mobilePhone || contact.officePhone).replace(/[^\d+]/g, '');
  const wa = contact.whatsapp.replace(/\D/g, '');
  const displayFields = [...recognitionFields, ...organizationFields].filter(key => key !== 'fullName' && contact[key]);
  return <>
    <View style={split}><IconButton icon="arrow-back" label={t('Back', '返回')} onPress={onClose} />
      <View style={row}><IconButton icon={contact.favorite ? 'star' : 'star-outline'} label={t('Toggle favorite', '切换收藏')} onPress={onFavorite} selected={contact.favorite} />
        <Button label={t('Edit', '编辑')} icon="create-outline" onPress={onEdit} /></View></View>
    <Panel><View style={row}><Avatar name={contact.fullName || contact.company} /><View style={{ flex: 1 }}>
      <Text kind="title">{contact.fullName || contact.company || t('Unnamed contact', '未命名联系人')}</Text>
      <Text kind="muted">{[contact.jobTitle, contact.company].filter(Boolean).join(' · ')}</Text></View></View>
      <View style={wrap}>{number && <Button icon="call-outline" label={t('Call', '拨打')} onPress={() => reach('tel:' + number)} />}
        {contact.email && <Button icon="mail-outline" label={t('Email', '邮件')} onPress={() => reach('mailto:' + encodeURIComponent(contact.email))} />}
        {wa && <Button icon="logo-whatsapp" label="WhatsApp" onPress={() => reach('https://wa.me/' + wa)} />}
        {webLink(contact.website) && <Button icon="globe-outline" label={t('Website', '网站')} onPress={() => reach(webLink(contact.website)!)} />}
        {webLink(contact.linkedin) && <Button icon="logo-linkedin" label="LinkedIn" onPress={() => reach(webLink(contact.linkedin)!)} />}</View>
      <View style={wrap}>{contact.tags.concat(contact.groups).map((tag, i) => <Chip key={String(i) + tag} label={tag} />)}</View>
    </Panel>
    {contact.cards.length > 0 && <Panel>{contact.cards.map(card => <View key={card.id} style={{ gap: 8 }}>
      <Photo name={card.original} heading={card.side === 'front' ? t('Original front', '正面原图') : t('Original back', '背面原图')} />
      {card.enhanced && <Photo name={card.enhanced} heading={t('Enhanced crop', '优化裁剪图')} />}
    </View>)}</Panel>}
    <Panel><Text kind="heading">{t('Contact information', '联系人信息')}</Text>
      {displayFields.map(key => <View key={key} style={{ gap: 3 }}><Text kind="small" style={{ color: c.muted }}>{label(key, lang)}</Text>
        <Text selectable>{contact[key]}</Text></View>)}
      {contact.qrData && <View><Text kind="small">{label('qrData', lang)}</Text><Text selectable>{contact.qrData}</Text></View>}
      {Object.entries(contact.alternates).filter(([, values]) => values.length).map(([key, values]) =>
        <View key={key}><Text kind="small">{t('Other saved values', '其他已保留内容')} · {label(key as TextField, lang)}</Text>
          {values.map(value => <Text selectable key={value}>{value}</Text>)}</View>)}</Panel>
    <Panel><View style={split}><Text kind="heading">{t('Relationship', '业务关系')}</Text>
      <Chip label={stageName(contact.stage, lang)} onPress={onStage} /></View>
      <View style={wrap}><Button label={t('Record activity', '添加活动记录')} icon="add-outline" onPress={onActivity} />
        {contact.followUpDate && <Button label={t('Set reminder', '设置提醒')} icon="notifications-outline" onPress={onReminder} />}
        {contact.followUpDate && <Button label={t('Add to calendar', '添加至日历')} icon="calendar-outline" onPress={onCalendar} />}
        {contact.email && <Button label={t('Draft follow-up email', '起草跟进邮件')} icon="mail-open-outline" onPress={onDraftEmail} />}</View>
      {[...contact.activities].reverse().map(item => <View key={item.id}>
        <Text kind="small">{item.date} · {{ note: t('Note', '备注'), call: t('Call', '通话'), meeting: t('Meeting', '会议'), quote: t('Quotation', '报价') }[item.kind]}</Text>
        <Text selectable>{item.text}</Text></View>)}
    </Panel>
    <View style={wrap}><Button label={t('Export contact', '导出联系人')} icon="share-outline" onPress={onExport} />
      <Button label={t('Save to phone', '保存至手机通讯录')} icon="person-add-outline" onPress={onNative} />
      <Button label={t('Delete contact', '删除联系人')} icon="trash-outline" variant="danger" onPress={onRemove} /></View>
  </>;
}
