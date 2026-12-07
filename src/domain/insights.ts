import { isDate, normalText, todayLocal, type Contact } from './contact';

export type Metric = { label: string; value: number };

function count(values: string[]): Metric[] {
  const groups = new Map<string, number>();
  for (const label of values.filter(Boolean)) groups.set(label, (groups.get(label) ?? 0) + 1);
  return [...groups.entries()].map(([label, value]) => ({ label, value })).sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));
}

export function insights(contacts: Contact[], now = new Date()) {
  const today = todayLocal(now);
  const active = contacts.filter(contact => (contact.opportunity || Number(contact.dealValue) > 0) && !['closed', 'confirmed'].includes(contact.stage));
  const maturity = contacts.filter(contact => isDate(contact.followUpDate) && contact.stage !== 'closed')
    .sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
  const values = new Map<string, Metric[]>();
  for (const contact of active) {
    const value = Number(contact.dealValue);
    if (!Number.isFinite(value) || value <= 0) continue;
    const currency = contact.currency || 'USD';
    const market = contact.country || '—';
    const markets = values.get(currency) ?? [];
    const item = markets.find(row => row.label === market);
    if (item) item.value += value;
    else markets.push({ label: market, value });
    values.set(currency, markets);
  }
  const newContacts = count(contacts.map(contact => contact.createdAt.slice(0, 7)));
  const months: Metric[] = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const label = todayLocal(date).slice(0, 7);
    months.push({ label, value: newContacts.find(metric => metric.label === label)?.value ?? 0 });
  }
  return {
    active, overdue: maturity.filter(contact => contact.followUpDate < today),
    upcoming: maturity.filter(contact => contact.followUpDate >= today),
    markets: count(contacts.map(contact => contact.country)), industries: count(contacts.map(contact => contact.industry)),
    events: count(contacts.map(contact => contact.event)), months, values,
  };
}

const aliases: Record<string, string[]> = {
  brazil: ['brasil', '巴西'], china: ['中国', '中國', 'pr china'], japan: ['日本'],
  portugal: ['葡萄牙'], singapore: ['新加坡'], mexico: ['mexico', '墨西哥'], colombia: ['哥伦比亚'],
  indonesia: ['印度尼西亚', '印尼'], 'united states': ['us', 'usa', '美国'], turkey: ['türkiye', '土耳其'],
  germany: ['deutschland', '德国'], 'south korea': ['korea', '대한민국', '韩国'], france: ['法国'],
  'united arab emirates': ['uae', 'الإمارات', '阿联酋'], russia: ['россия', '俄罗斯'], spain: ['españa', '西班牙'],
};
const latinAmerica = new Set(['argentina', 'bolivia', 'brazil', 'chile', 'colombia', 'costa rica', 'cuba', 'dominican republic',
  'ecuador', 'el salvador', 'guatemala', 'haiti', 'honduras', 'mexico', 'nicaragua', 'panama', 'paraguay', 'peru',
  'uruguay', 'venezuela']);

export function marketKey(value: string): string {
  const name = normalText(value).trim();
  if (name === 'br') return 'brazil';
  if (name === 'cn') return 'china';
  return Object.entries(aliases).find(([canonical, names]) => canonical === name || names.some(item => normalText(item) === name))?.[0] ?? name;
}

function includesTerm(text: string, term: string): boolean {
  if (!term) return false;
  if (/[^\x00-\x7f]/.test(term)) return text.includes(term);
  return (' ' + text.replace(/[^a-z0-9]+/g, ' ') + ' ').includes(' ' + term.replace(/[^a-z0-9]+/g, ' ').trim() + ' ');
}

const aiFields = ['fullName', 'company', 'country', 'city', 'industry', 'productInterest', 'event', 'customerType', 'jobTitle', 'tags', 'groups'] as const;
export type SearchPlan = { filters: { field: string; value: string }[]; region: string; requiresOpportunity: boolean; daysSinceContact: number };

function lastContactDate(contact: Contact): string {
  return [contact.createdAt.slice(0, 10), contact.meetingDate,
    ...contact.activities.filter(activity => ['meeting', 'call'].includes(activity.kind)).map(activity => activity.date)]
    .filter(isDate).sort().at(-1) ?? '';
}

export function applySearchPlan(plan: SearchPlan, contacts: Contact[], now = new Date()) {
  const filters = aiFields.flatMap(field => plan.filters.filter(item => item.field === field && item.value.trim()).map(item => ({ field, value: item.value })));
  const days = Number.isInteger(plan.daysSinceContact) ? Math.max(0, Math.min(3650, plan.daysSinceContact)) : 0;
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - days);
  const recognized = Boolean(filters.length || days || plan.requiresOpportunity || plan.region === 'latin-america');
  if (!recognized) return { recognized, results: [], opportunities: false };
  const results = contacts.filter(contact => {
    if (plan.region === 'latin-america' && !latinAmerica.has(marketKey(contact.country))) return false;
    if (days && lastContactDate(contact) > todayLocal(cutoff)) return false;
    if (plan.requiresOpportunity && !contact.opportunity && !(Number(contact.dealValue) > 0)) return false;
    return filters.every(({ field, value }) => {
      if (field === 'country') return marketKey(contact.country) === marketKey(value);
      const fields = contact[field];
      return (Array.isArray(fields) ? fields : [fields]).some(text => includesTerm(normalText(text), normalText(value)));
    });
  });
  return { recognized, results, opportunities: plan.requiresOpportunity };
}

export function conversationalSearch(query: string, contacts: Contact[], now = new Date()) {
  const text = normalText(query).trim();
  if (!text) return { recognized: false, results: [], opportunities: false };
  const dimensions = ['country', 'industry', 'event', 'productInterest', 'company', 'customerType', 'city'] as const;
  const matches = new Map<typeof dimensions[number], Set<string>>();
  for (const key of dimensions) {
    for (const contact of contacts) {
      const value = normalText(contact[key]);
      const terms = key === 'country' ? [value, marketKey(value), ...(aliases[marketKey(value)] ?? [])] : [value];
      if (terms.some(term => includesTerm(text, normalText(term)))) {
        const bucket = matches.get(key) ?? new Set();
        bucket.add(key === 'country' ? marketKey(value) : value);
        matches.set(key, bucket);
      }
    }
  }
  const region = /latin america|\blatam\b|拉丁美洲|拉美/.test(text);
  const opportunities = /opportunit|商机/.test(text);
  const elapsed = text.match(/(?:not contacted|haven.t contacted|no contact|未联系).*?(\d+|one|two|three|six|一|二|三|六)\s*(?:months?|个?月)/);
  const monthWords: Record<string, number> = { one: 1, two: 2, three: 3, six: 6, 一: 1, 二: 2, 三: 3, 六: 6 };
  const months = elapsed ? Math.min(Number(elapsed[1]) || monthWords[elapsed[1]] || 0, 120) : 0;
  const limit = new Date(now);
  limit.setMonth(limit.getMonth() - months);
  const recognized = matches.size > 0 || region || opportunities || months > 0;
  if (!recognized) return { recognized, results: [], opportunities };
  const results = contacts.filter(contact => {
    if (region && !latinAmerica.has(marketKey(contact.country))) return false;
    if (opportunities && !(contact.opportunity || Number(contact.dealValue) > 0)) return false;
    if (months && lastContactDate(contact) > todayLocal(limit)) return false;
    return [...matches].every(([key, allowed]) => allowed.has(key === 'country' ? marketKey(contact[key]) : normalText(contact[key])));
  });
  return { recognized, results, opportunities };
}
