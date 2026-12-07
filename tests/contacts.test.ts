import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContact, emptyDraft, filterContacts, findDuplicates, isDate, mergeDrafts } from '../src/domain/contact';
import { extractContact } from '../src/domain/recognition';
import { applySearchPlan, conversationalSearch, insights } from '../src/domain/insights';
import { applyQrDetails } from '../src/domain/qr';
import { demoContacts, sampleCards } from '../src/fixtures/sample';

const id = 'ed884f5f-ae28-4f8d-9328-7d9947346bc2';
const now = '2026-12-07T11:00:00Z';

test('extracts actual multilingual fields from sample OCR text without filling missing fields', () => {
  const expected = [
    ['Ana Ribeiro', 'Lumen Pico Pagamentos Ltda.', 'ana@lumen-pico.example'],
    ['林可晴', '星屿支付科技有限公司', 'lin@xingyu-pay.example'],
    ['Mika Tanaka', 'Oriwave Systems Inc.', 'mika@oriwave.example'],
    ['한서준', '모래시스템 주식회사', 'seojun@sand-systems.example'],
    ['نور الحداد', 'أطلس التجريبية', ''],
    ['Анна Зорина', 'ООО Северный тест', 'anna@north-test.example'],
  ];
  sampleCards.forEach((text, index) => {
    const { draft } = extractContact(text);
    assert.deepEqual([draft.fullName, draft.company, draft.email], expected[index]);
    assert.equal(draft.linkedin, '');
    assert.equal(draft.whatsapp, '');
  });
});

test('keeps text and QR payloads while flagging uncertain fields', () => {
  const text = 'Jules Martin\nwww.oriwave.example';
  const qr = ['https://oriwave.example/profile', 'https://oriwave.example/profile'];
  const data = extractContact(text, qr, [{ text: 'www.oriwave.example', confidence: 0.44 }]);
  assert.equal(data.draft.qrData, qr[0]);
  assert.equal(data.draft.rawText, text);
  assert.equal(data.confidence.fullName, 'review');
  assert.equal(data.confidence.website, 'review');
  assert.equal(data.draft.company, '');
});

test('suggests company and title from unlabelled printed lines', () => {
  const result = extractContact('Trailmark Systems\nMaya Bennett\nPartner Development\nmaya.bennett@trailmark.example');
  assert.equal(result.draft.company, 'Trailmark Systems');
  assert.equal(result.draft.jobTitle, 'Partner Development');
  assert.equal(result.confidence.company, 'review');
  assert.equal(result.confidence.jobTitle, 'review');
});

test('reads vCard, MECARD, and safe web links from QR, retaining competing values', () => {
  const codes = ['MECARD:N:Martin,Jules;ORG:Oriwave;TEL:+33 1 55 50 01 01;;',
    'BEGIN:VCARD\nVERSION:3.0\nFN:Jules Martin\nEMAIL:jules@oriwave.example\nEND:VCARD',
    'https://www.linkedin.com/in/jules-martin/', 'javascript:alert(1)'];
  const result = applyQrDetails(extractContact('Name: Jules P. Martin', codes), codes);
  assert.equal(result.draft.fullName, 'Jules P. Martin');
  assert.deepEqual(result.draft.alternates.fullName, ['Jules Martin']);
  assert.equal(result.draft.email, 'jules@oriwave.example');
  assert.equal(result.confidence.email, 'review');
  assert.equal(result.draft.linkedin, codes[2]);
  assert.equal(result.draft.website, '');
});

test('finds international duplicate phones and folds accented names when company also matches', () => {
  const draft = { ...emptyDraft(), fullName: 'Ana Ribeiro', company: 'Lumen Píco', mobilePhone: '+55 11 5550 0101', email: 'ana@example.com' };
  const contact = createContact(draft, id, now);
  assert.equal(findDuplicates({ ...emptyDraft(), officePhone: '00 55 (11) 5550-0101' }, [contact])[0].reason, 'phone');
  assert.equal(findDuplicates({ ...emptyDraft(), email: 'ANA@example.com' }, [contact])[0].reason, 'email');
  assert.equal(findDuplicates({ ...emptyDraft(), company: 'Lumen Pico', fullName: 'ANA RIBEIRO' }, [contact])[0].reason, 'nameCompany');
  assert.equal(findDuplicates({ ...emptyDraft(), fullName: contact.fullName }, [contact]).length, 0);
});

test('merges conflicting contact data and retains notes, tags, groups, and activity provenance', () => {
  const first = { ...emptyDraft(), email: 'new@example.com', notes: 'At expo', tags: ['Lead'], groups: ['Resellers'] };
  const second = { ...emptyDraft(), email: 'old@example.com', notes: 'Sample needed', tags: ['Lead', 'Priority'], favorite: true, groups: ['Expo'] };
  const result = mergeDrafts(first, second);
  assert.equal(result.email, first.email);
  assert.deepEqual(result.alternates.email, [second.email]);
  assert.deepEqual(result.alternates.notes, [second.notes]);
  assert.deepEqual(result.tags, ['Lead', 'Priority']);
  assert.deepEqual(result.groups, ['Resellers', 'Expo']);
  assert.equal(result.favorite, true);
});

test('combines text, group and country filters and handles the supported conversational examples', () => {
  const contacts = demoContacts('2026-12-07').map(item => createContact(item, id, now));
  assert.equal(filterContacts(contacts, { groups: 'Distributors', query: 'São payments', country: 'Brazil' }).length, 1);
  const result = conversationalSearch('Show me all payment companies I met in Brazil', contacts, new Date(now));
  assert.deepEqual(result.results.map(item => item.country), ['Brazil']);
  assert.equal(conversationalSearch('Find all customers interested in Android POS terminals', contacts).results.length, 1);
  assert.equal(conversationalSearch('Summarize my business opportunities in Latin America', contacts).results.length, 1);
  assert.equal(conversationalSearch('Which customers have I not contacted in the past three months?', contacts, new Date(now)).results.length, 0);
  assert.equal(conversationalSearch('puzzling arbitrary question', contacts).recognized, false);
  assert.equal(insights(contacts, new Date('2026-12-08T12:00:00')).overdue.length, 1);
  assert.equal(isDate('2026-02-30'), false);
  assert.deepEqual(applySearchPlan({ filters: [{ field: 'country', value: '巴西' }], region: '', requiresOpportunity: true, daysSinceContact: 0 },
    contacts).results.map(item => item.country), ['Brazil']);
});
