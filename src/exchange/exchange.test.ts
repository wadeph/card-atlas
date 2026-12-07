import assert from 'node:assert/strict';
import test from 'node:test';
import { read, utils, write } from '@e965/xlsx';
import { emptyDraft } from '../domain/contact';
import { detectContactFormat, exportContactBookCsv, exportContacts, importContacts } from './index';

const multilingualCard = {
  ...emptyDraft(),
  fullName: '许伊莲 / Iona Xu',
  company: 'Nova, Lumen; Labs',
  jobTitle: 'Diretora de Operações',
  department: '파트너십 / Partnerships',
  mobilePhone: '+55 11 90000-0100',
  officePhone: '+55 11 90000-0100',
  whatsapp: '+55 11 90000-0100',
  email: 'iona@example.com',
  website: 'https://example.com/?groups=1,2;x=3',
  linkedin: 'https://www.linkedin.com/company/fictional-lumen',
  city: 'São Paulo',
  country: 'Brasil',
  address: 'Rua Imaginária, 3; 2º andar',
  event: '金融科技展',
  industry: 'Pagamentos',
  productInterest: 'Android POS',
  followUpDate: '2026-12-10',
  stage: 'quotation',
  dealValue: '4500',
  currency: 'BRL',
  favorite: true,
  notes: 'Discussed "offline" payments\n下一步，发送样机。\n' + '非常に長い行です！😃'.repeat(12),
  tags: ['retail, kiosks', '展示会; 会議'],
  groups: ['LATAM', '分销商'],
  qrData: 'https://example.com/qr',
  rawText: '许伊莲 (Card text)',
  alternates: { mobilePhone: ['+55 11 90000-0101'] },
  activities: [{ id: '089ac9a7-9266-4e3c-ae6a-ed899bf75e3d', kind: 'meeting' as const, date: '2026-12-07', text: '团队确认规格' }],
};

for (const format of ['csv', 'xlsx', 'vcf'] as const) {
  test(`round-trips multilingual contacts and CRM fields in ${format}`, () => {
    const second = { ...emptyDraft(), company: '第二实验室', country: 'CN', city: '杭州' };
    const output = exportContacts(format, [multilingualCard, second]);
    assert.deepEqual(importContacts(format, output), [multilingualCard, second]);
  });
}

test('protects CSV spreadsheet cells and retains international phone numbers when re-imported', () => {
  const draft = { ...multilingualCard, notes: ' =1+1', jobTitle: '＠charge', company: 'ACME",\n=example', productInterest: '\t=literal' };
  const csv = exportContacts('csv', [draft]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\t+55 11 90000-0100"'));
  assert.ok(csv.includes('"\t =1+1"'));
  assert.ok(csv.includes('"\t＠charge"'));
  assert.deepEqual(importContacts('csv', csv), [draft]);
});

test('writes values beginning with equals and plus as typed Excel text', () => {
  const bytes = exportContacts('xlsx', [{ ...multilingualCard, fullName: '=3+2', mobilePhone: '+86 10 0000 0000' }]);
  const sheet = read(bytes).Sheets.Contacts;
  assert.equal(sheet.A2.v, '=3+2');
  assert.equal(sheet.A2.t, 's');
  assert.equal(sheet.A2.f, undefined);
  assert.equal(sheet.E2.v, '+86 10 0000 0000');
  assert.equal(sheet.E2.t, 's');
});

test('ignores Excel formulas and rejects data other than OOXML under the XLSX extension', () => {
  const sheet = utils.aoa_to_sheet([['Name', 'Email', 'Mobile'], ['Anja Fiction', '', '0123000150']]);
  sheet.B2 = { t: 's', f: '"do@not.test"', v: 'do@not.test' };
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, sheet, 'Export');
  const bytes = new Uint8Array(write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  const [record] = importContacts('xlsx', bytes);
  assert.equal(record.email, '');
  assert.equal(record.mobilePhone, '0123000150');
  assert.throws(() => importContacts('xlsx', new Uint8Array([80, 75, 3, 4])), /standard, unencrypted/);
});

test('maps Outlook, Google and multilingual business-card CSV headings', () => {
  const outlook = 'Title,First Name,Last Name,Company,Job Title,E-mail Address,Business Phone,Mobile Phone,Business City\r\nMs.,Elisa,Meyer,Praxis Test,Manager,elisa@example.com,00112300001,+49 300 1111,Berlin';
  const [elisa] = importContacts('csv', outlook);
  assert.deepEqual([elisa.fullName, elisa.jobTitle, elisa.officePhone, elisa.mobilePhone, elisa.city], ['Elisa Meyer', 'Manager', '00112300001', '+49 300 1111', 'Berlin']);

  const google = 'First Name,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Label,Phone 1 - Value,Address 1 - City,Address 1 - Country,Labels\nDom,dom@example.com,dom.work@example.com,mobile,+44 7800 123456,York,UK,* myContacts ::: Prospects';
  const [dom] = importContacts('csv', google);
  assert.deepEqual([dom.mobilePhone, dom.email, dom.city, dom.country, dom.notes], ['+44 7800 123456', 'dom@example.com', 'York', 'UK', 'Email 2: dom.work@example.com']);
  assert.deepEqual(dom.groups, ['Prospects']);

  const localized = '\uFEFF姓名;公司;职位;电子邮件;手机号码\r\n龙杉;蓝杉测试;销售部经理;shan@example.com;+86 130 0000 0000';
  const [shan] = importContacts('csv', localized);
  assert.deepEqual([shan.fullName, shan.jobTitle, shan.mobilePhone], ['龙杉', '销售部经理', '+86 130 0000 0000']);
});

test('exports Google and Outlook CSV profiles that preserve contact phone and email fields', () => {
  for (const target of ['google', 'outlook'] as const) {
    const input = { ...multilingualCard, officePhone: '+55 11 2200-0100', whatsapp: '+55 11 90000-0101' };
    const [record] = importContacts('csv', exportContactBookCsv(target, [input]));
    assert.equal(record.fullName, input.fullName);
    assert.equal(record.email, input.email);
    assert.equal(record.mobilePhone, input.mobilePhone);
    assert.equal(record.officePhone, input.officePhone);
    if (target === 'google') assert.equal(record.whatsapp, input.whatsapp);
  }
});

test('imports common vCard 2.1 and 4.0 fields and folds UTF-8 vCard 3.0 lines', () => {
  const fixture = [
    'BEGIN:VCARD', 'VERSION:2.1', 'N:Doué;An', 'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:An Dou=C3=', '=A9',
    'TEL;WORK;VOICE:+33 10000001', 'TEL;CELL:+33 10000002', 'EMAIL;INTERNET:an@example.com', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:4.0', 'FN:零号 光', 'item1.TEL;VALUE=uri:tel:+81-000-001-0001', 'item1.X-ABLabel:_$!<Mobile>!$_',
    'CATEGORIES:Sales,Asia\\, Singapore', 'END:VCARD',
  ].join('\r\n');
  const [an, hikari] = importContacts('vcf', fixture);
  assert.equal(an.fullName, 'An Doué');
  assert.equal(an.officePhone, '+33 10000001');
  assert.equal(hikari.mobilePhone, '+81-000-001-0001');
  assert.deepEqual(hikari.tags, ['Sales', 'Asia, Singapore']);
  const output = exportContacts('vcf', [multilingualCard]);
  assert.ok(output.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
});

test('rejects malformed CSV quoting and detects supported file names', () => {
  assert.throws(() => importContacts('csv', 'Name,Company\n"Unclosed'), /Unclosed/);
  assert.equal(detectContactFormat('Contacts.XLSX'), 'xlsx');
  assert.equal(detectContactFormat('ACard.VCARD'), 'vcf');
  assert.equal(detectContactFormat('contacts.xls'), undefined);
});
