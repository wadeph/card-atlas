import React, { useState } from 'react';
import { Pressable, View, type DimensionValue } from 'react-native';
import { type Contact } from '../domain/contact';
import { applySearchPlan, conversationalSearch, insights, marketKey, type Metric, type SearchPlan } from '../domain/insights';
import { geography } from '../fixtures/geography';
import { Button, Chip, Empty, Field, Icon, Panel, Text, row, split, useDesign, wrap } from './design';
import { ContactRow } from './contacts';
import { stageName } from './labels';

function Chart({ data, formatter = String }: { data: Metric[]; formatter?: (value: number) => string }) {
  const { c } = useDesign();
  const max = Math.max(1, ...data.map(item => item.value));
  return <View style={{ gap: 10 }}>
    {data.map(({ label, value }) => <View key={label} accessibilityLabel={label + ', ' + formatter(value)}>
      <View style={split}><Text kind="small" style={{ flex: 1 }}>{label}</Text><Text kind="small">{formatter(value)}</Text></View>
      <View style={{ marginTop: 5, backgroundColor: c.soft, height: 6, borderRadius: 4 }}>
        <View style={{ backgroundColor: c.accent, width: percent(value / max), height: 6, borderRadius: 4 }} />
      </View>
    </View>)}
  </View>;
}

const percent = (part: number): DimensionValue => `${part * 100}%`;
function MarketMap({ markets }: { markets: Metric[] }) {
  const { c, t } = useDesign();
  const [chosen, setChosen] = useState<Metric>();
  const plotted = markets.flatMap(item => {
    const coordinates = geography.markers[marketKey(item.label)];
    return Array.isArray(coordinates) ? [{ item, coordinates }] : [];
  });
  return <View style={{ gap: 8 }}>
    <View accessibilityLabel={t('World map of contact markets', '联系人市场世界地图')}
      style={{ backgroundColor: c.background, borderRadius: 14, width: '100%', aspectRatio: 2, position: 'relative', overflow: 'hidden' }}>
      {geography.strips.map(([x, y, width], index) => <View key={index} style={{ position: 'absolute',
        left: percent(x / 90), top: percent(y / 45), width: percent(width / 90), height: percent(1 / 45), backgroundColor: c.line }} />)}
      {plotted.map(({ item, coordinates: [x, y] }) => <View key={item.label} pointerEvents="none"
        style={{ position: 'absolute', top: percent(y), left: percent(x), width: 9, height: 9, borderRadius: 5,
          transform: [{ translateX: -4 }, { translateY: -4 }], borderWidth: 1, borderColor: c.card, backgroundColor: c.accent }} />)}
    </View>
    {plotted.length > 0 && <View style={wrap}>{plotted.map(({ item }) => <Chip key={item.label} label={item.label + ' · ' + item.value}
      selected={item.label === chosen?.label} onPress={() => setChosen(item.label === chosen?.label ? undefined : item)} />)}</View>}
  </View>;
}

export function Home({ contacts, scan, open, pipeline, addDemo, aiSearch }: {
  contacts: Contact[]; scan: () => void; open: (contact: Contact) => void; pipeline: () => void; addDemo: () => void;
  aiSearch?: (question: string, receive: (plan: SearchPlan) => void) => void;
}) {
  const { c, t, lang } = useDesign();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [plan, setPlan] = useState<SearchPlan>();
  const result = plan ? applySearchPlan(plan, contacts) : conversationalSearch(submitted, contacts);
  const summary = result.opportunities && result.results.length ? insights(result.results).values : null;
  function localSearch() { setSubmitted(query.trim()); setPlan(undefined); }
  const stats = insights(contacts);
  const date = new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
  const recent = [...contacts].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 4);
  const tasks = [...stats.overdue, ...stats.upcoming].slice(0, 4);
  return <>
    <View style={split}><View><Text kind="title">{t('Overview', '业务概览')}</Text><Text kind="muted">{date}</Text></View>
      <View accessibilityLabel="CardAtlas" style={{ width: 49, height: 49, borderRadius: 15, backgroundColor: c.hero, alignItems: 'center', justifyContent: 'center' }}>
        <Icon color={c.lime} name="planet-outline" size={28} />
      </View></View>
    <View style={{ backgroundColor: c.hero, borderRadius: 22, padding: 20, gap: 12 }}>
      <View style={row}><Icon name="scan-outline" color={c.lime} size={26} /><Text kind="heading" style={{ color: c.heroText }}>{t('Scan a business card', '扫描一张名片')}</Text></View>
      <Text style={{ color: c.heroMuted }}>{t('Capture a card, review the details, and save a new contact.', '拍摄名片、核对信息并保存新的联系人。')}</Text>
      <View style={{ alignSelf: 'flex-start' }}><Button label={t('Open scanner', '打开扫描器')} icon="arrow-forward" variant="lime" onPress={scan} /></View>
    </View>
    <View style={[row, { alignItems: 'stretch' }]}>{[
      { title: t('Contacts', '联系人'), value: contacts.length, icon: 'people-outline' },
      { title: t('Markets', '市场'), value: stats.markets.length, icon: 'globe-outline' },
      { title: t('Active deals', '进行中商机'), value: stats.active.length, icon: 'trending-up' },
    ].map(item => <View key={item.title} style={{ flex: 1, borderRadius: 16, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, padding: 10, gap: 4 }}>
      <Icon name={item.icon as 'people-outline'} size={18} /><Text style={{ fontSize: 26, fontWeight: '800', lineHeight: 32 }}>{item.value}</Text>
      <Text kind="small" style={{ color: c.muted }}>{item.title}</Text></View>)}</View>
    <Panel><View style={split}>
      <Text kind="heading" style={{ flex: 1 }}>{t('Follow-ups', '待跟进')}</Text><Button label={t('Pipeline', '销售流程')} variant="ghost" onPress={pipeline} />
    </View>
      {tasks.length ? tasks.map(contact => <Pressable key={contact.id} onPress={() => open(contact)} accessibilityRole="button" style={split}>
        <View style={{ flex: 1 }}><Text numberOfLines={1}>{contact.opportunity || contact.fullName || contact.company}</Text><Text kind="muted">{contact.followUpDate}</Text></View>
        <Chip label={stats.overdue.includes(contact) ? t('Overdue', '已逾期') : t('Upcoming', '待跟进')} selected={stats.overdue.includes(contact)} />
      </Pressable>) : <Text kind="muted">{t('Follow-up dates you set on contacts appear here.', '联系人中设置的跟进日期会显示在这里。')}</Text>}
    </Panel>
    <Panel><Text kind="heading">{t('Recent contacts', '最近的联系人')}</Text>
      {recent.length ? recent.map(contact => <ContactRow key={contact.id} contact={contact} onPress={() => open(contact)} />)
        : <><Text kind="muted">{t('Your recently added contacts will appear here.', '最近添加的联系人会显示在这里。')}</Text>
          <Button label={t('Load fictional contacts', '加载虚构联系人')} icon="flask-outline" onPress={addDemo} /></>}
    </Panel>
    <Panel><Text kind="heading">{t('Ask your address book', '问一问通讯录')}</Text>
      <Field label={t('Search in everyday language', '使用自然语言搜索')} placeholder={t('Show me payment companies in Brazil', '查找我在巴西见过的支付公司')}
        value={query} onChangeText={setQuery} maxLength={1000} returnKeyType="search" onSubmitEditing={localSearch} />
      <View style={wrap}><Button label={t('Find contacts', '查找联系人')} icon="search-outline" onPress={localSearch} />
        {aiSearch && <Button label={t('Interpret with AI', '使用 AI 理解问题')} icon="sparkles-outline" disabled={!query.trim()}
          onPress={() => aiSearch(query.trim(), value => { setPlan(value); setSubmitted(query.trim()); })} />}</View>
      {plan && <View style={wrap}>{plan.filters.map((criterion, index) => <Chip key={index} label={criterion.value} />)}
        {plan.daysSinceContact > 0 && <Chip label={t('No contact for ' + plan.daysSinceContact + ' days', plan.daysSinceContact + ' 天未联系')} />}
        {plan.region === 'latin-america' && <Chip label={t('Latin America', '拉丁美洲')} />}
        {plan.requiresOpportunity && <Chip label={t('Has opportunity', '有商机')} />}</View>}
      {summary && [...summary].map(([currency, values]) => <Chart key={currency} data={values} formatter={value => currency + ' ' + value.toLocaleString()} />)}
      {submitted && (!result.recognized ? <Text kind="muted">{t('Try a saved market, event, company, or product interest.', '请尝试使用已保存的市场、活动、公司或产品。')}</Text>
        : result.results.length ? result.results.slice(0, 20).map(contact =>
          <ContactRow key={contact.id} contact={contact} onPress={() => open(contact)} />)
          : <Text kind="muted">{t('No contacts matched that question.', '没有符合此问题的联系人。')}</Text>)}
    </Panel>
    <Panel><Text kind="heading">{t('Contacts by market', '按市场查看联系人')}</Text>
      <MarketMap markets={stats.markets} /><Chart data={stats.markets} />
      {!stats.markets.length && <Text kind="muted">{t('Add a country or region to place a contact on the map.', '为联系人添加国家或地区，即可显示在地图上。')}</Text>}
      <Button label={expanded ? t('Hide analytics', '收起分析') : t('More analytics', '查看详细分析')}
        icon={expanded ? 'chevron-up' : 'bar-chart-outline'} onPress={() => setExpanded(!expanded)} />
    </Panel>
    {expanded && <>
      <Panel><Text kind="heading">{t('New contacts by month', '每月新增联系人')}</Text><Chart data={stats.months} /></Panel>
      {[[t('Contacts by industry', '按行业查看联系人'), stats.industries], [t('Contacts by event', '按活动查看联系人'), stats.events]].map(([title, data]) =>
        <Panel key={title as string}><Text kind="heading">{title as string}</Text>{(data as Metric[]).length
          ? <Chart data={data as Metric[]} /> : <Text kind="muted">{t('No data yet', '暂无数据')}</Text>}</Panel>)}
      <Panel><Text kind="heading">{t('Opportunity value by market', '按市场查看商机金额')}</Text>
        {[...stats.values].map(([currency, data]) => <Chart key={currency} data={data} formatter={value => currency + ' ' + value.toLocaleString()} />)}
        {stats.values.size === 0 && <Text kind="muted">{t('No opportunity values yet', '暂无商机金额')}</Text>}
      </Panel>
    </>}
  </>;
}

export function Pipeline({ contacts, stageIds, open, customize }: {
  contacts: Contact[]; stageIds: string[]; open: (contact: Contact) => void; customize: () => void;
}) {
  const { t, lang } = useDesign();
  const [selected, setSelected] = useState('');
  const stats = insights(contacts);
  const pipeline = contacts.filter(contact => contact.opportunity || contact.dealValue || contact.followUpDate || contact.stage !== 'new');
  const ids = [...new Set([...stageIds, ...pipeline.map(contact => contact.stage).filter(Boolean)])];
  const rows = selected && ids.includes(selected) ? pipeline.filter(contact => contact.stage === selected) : pipeline;
  return <>
    <View style={split}><View style={{ flex: 1 }}><Text kind="title">{t('Pipeline', '销售流程')}</Text>
      <Text kind="muted">{t(String(stats.active.length) + ' active · ' + stats.overdue.length + ' overdue',
        stats.active.length + ' 个进行中商机 · ' + stats.overdue.length + ' 个逾期跟进')}</Text></View>
      <Button label={t('Stages', '阶段')} icon="options-outline" onPress={customize} /></View>
    <View style={wrap}><Chip label={t('All stages', '所有阶段')} selected={!selected} onPress={() => setSelected('')} />
      {ids.map(stage => <Chip key={stage} label={stageName(stage, lang)} selected={selected === stage} onPress={() => setSelected(stage)} />)}</View>
    {rows.length ? rows.map(contact => <Panel key={contact.id}>
      <View style={split}><Text kind="heading" style={{ flex: 1 }}>{contact.opportunity || contact.company || contact.fullName}</Text>
        <Chip label={stageName(contact.stage, lang)} /></View>
      {Boolean(contact.dealValue || contact.followUpDate) && <Text kind="muted">{[contact.dealValue && (contact.currency + ' ' + Number(contact.dealValue).toLocaleString()),
        contact.followUpDate].filter(Boolean).join(' · ')}</Text>}
      <ContactRow contact={contact} onPress={() => open(contact)} />
    </Panel>) : <Panel><Empty icon="trending-up-outline" title={t('No opportunities here', '暂无商机')}
      message={t('Open a contact to add an opportunity or a follow-up date.', '打开联系人以添加商机或跟进日期。')} /></Panel>}
  </>;
}
