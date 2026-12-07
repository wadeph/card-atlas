import { emptyDraft, type ContactDraft } from '../domain/contact';

export const sampleCards = [
  'Ana Ribeiro\nDiretora Comercial\nLumen Pico Pagamentos Ltda.\nCelular: +55 11 5550 0101\nana@lumen-pico.example\nwww.lumen-pico.example\nCidade: São Paulo\nPaís: Brasil',
  '姓名：林可晴\n公司：星屿支付科技有限公司\n职务：国际业务经理\n手机：+86 138 0000 0101\nlin@xingyu-pay.example\n城市：深圳\n国家：中国',
  'Name: Mika Tanaka\nCompany: Oriwave Systems Inc.\nTitle: Partnerships Director\n氏名：田中美香\n部署：事業開発部\nMobile: +81 90 0000 0101\nmika@oriwave.example\nCity: Tokyo',
  '이름: 한서준\n회사: 모래시스템 주식회사\n직책: 개발 이사\n휴대폰: +82 10 0000 0101\nseojun@sand-systems.example',
  'الاسم: نور الحداد\nالشركة: أطلس التجريبية\nالجوال: +971 50 000 0101\nالدولة: الإمارات',
  'Имя: Анна Зорина\nКомпания: ООО Северный тест\nМобильный: +7 900 000 01 01\nanna@north-test.example',
];

export function demoContacts(today: string): ContactDraft[] {
  return [
    { ...emptyDraft(), fullName: 'Ana Ribeiro', company: 'Lumen Pico Pagamentos', jobTitle: 'Commercial Director', country: 'Brazil',
      city: 'São Paulo', industry: 'Payments', event: 'São Paulo Payments Forum', email: 'ana@lumen-pico.example',
      productInterest: 'Android POS terminals', opportunity: 'Terminal distribution', stage: 'negotiation', currency: 'USD',
      dealValue: '28000', followUpDate: today, tags: ['Payments', 'LATAM'], groups: ['Distributors'] },
    { ...emptyDraft(), fullName: '林可晴', company: '星屿支付科技', jobTitle: '国际业务经理', country: '中国',
      city: '深圳', industry: 'Payments', event: 'Shenzhen Commerce Expo', email: 'lin@xingyu-pay.example',
      opportunity: 'Smart terminals', dealValue: '12000', stage: 'sample', tags: ['支付'], favorite: true },
    { ...emptyDraft(), fullName: 'Mika Tanaka', company: 'Oriwave Systems', jobTitle: 'Partnerships Director', country: 'Japan',
      city: 'Tokyo', industry: 'Technology', event: 'Pacific Partnerships Expo', email: 'mika@oriwave.example',
      groups: ['Distributors'], tags: ['Partnerships'] },
  ];
}
