import { emptyDraft, type ContactDraft, type TextField } from './contact';

type Grade = 'high' | 'review';
export type Recognition = { draft: ContactDraft; confidence: Partial<Record<TextField, Grade>> };

const labels: [TextField, RegExp][] = [
  ['fullName', /^(?:name|nom|nome|nombre|姓名|氏名|名前|성명|이름|имя|الاسم|nama|ad(?:ı|i))\s*[:：]\s*/iu],
  ['company', /^(?:company|empresa|société|entreprise|公司|会社|회사|компания|الشركة|perusahaan|şirket)\s*[:：]\s*/iu],
  ['jobTitle', /^(?:title|position|cargo|poste|职位|職位|职务|職務|役職|직책|должность|المسمى الوظيفي|jabatan|unvan)\s*[:：]\s*/iu],
  ['department', /^(?:department|departamento|département|部门|部門|部署|부서|отдел|القسم|departemen|departman)\s*[:：]\s*/iu],
  ['whatsapp', /^(?:WhatsApp|WA)\s*[:：]\s*/iu],
  ['mobilePhone', /^(?:mobile|cell|celular|móvil|téléphone portable|portable|手机|手機|携帯|携帯電話|휴대폰|мобильный|الجوال|ponsel|cep)\s*[:：]\s*/iu],
  ['officePhone', /^(?:tel(?:[ée]fono|ephone)?\.?|phone|office|fixe|telefone|电话|電話|전화|тел\.?|هاتف|telepon|telefon)\s*[:：]\s*/iu],
  ['address', /^(?:address|dirección|endereço|adresse|地址|住所|주소|адрес|العنوان|alamat|adres)\s*[:：]\s*/iu],
  ['city', /^(?:city|ciudad|cidade|ville|城市|город|المدينة|kota|şehir)\s*[:：]\s*/iu],
  ['country', /^(?:country|país|pays|国家|國家|国|국가|страна|الدولة|negara|ülke)\s*[:：]\s*/iu],
];

const email = /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}]{2,}/iu;
const url = /(?:https?:\/\/|www\.)[\p{L}\p{N}][^\s<>"，。；]*/iu;
const bareUrl = /(?:^|[\s:：])((?:[\p{L}\p{N}-]+\.)+(?:com|org|net|biz|io|ai|example|[a-z]{2})(?:\/[^\s<>"，。；]*)?)(?=\s|$|[,;。])/iu;
const phone = /(?:\+|00)?\d[\d ().-]{5,}\d(?:\s*(?:ext\.?|x|分机)\s*\d{1,6})?/iu;
const company = /\b(?:Inc\.?|Ltd\.?|Limited|LLC|Corp\.?|GmbH|S\.?A\.?|SAS|Group|Pte\.?|Ltda\.?|Systems|Technologies|Solutions)\s*$|有限公司|株式会社|주식회사|ООО|(?:科技|技术|技術|テクノロジー|기술)$/iu;
const title = /\b(?:director|manager|engineer|president|founder|officer|lead|head of|consultant|analyst|partner development|business development|gerente|diretor|directeur|ingénieur|responsable|geschäftsführer|direktur|müdür)\b|总监|總監|经理|經理|工程师|工程師|部長|課長|代表取締役|マネージャー|이사|매니저|مدير|директор/iu;
const social = /(?:instagram\.com|facebook\.com|x\.com|twitter\.com|tiktok\.com|wechat\.com)\//iu;

export function extractContact(text: string, qr: string[] = [], lineScores: { text: string; confidence?: number | null }[] = []): Recognition {
  const draft = emptyDraft();
  const confidence: Recognition['confidence'] = {};
  const set = (key: TextField, value: string, grade: Grade) => {
    if (!value || (draft[key] && confidence[key] === 'high')) return;
    draft[key] = value.trim();
    confidence[key] = grade;
  };
  const lines = text.split(/\r?\n/).map(line => line.normalize('NFKC').trim()).filter(Boolean);
  const candidates: string[] = [];
  for (const line of lines) {
    const score = lineScores.find(item => item.text.normalize('NFKC').trim() === line)?.confidence;
    const grade: Grade = typeof score === 'number' && score < 0.75 ? 'review' : 'high';
    const label = labels.find(([, pattern]) => pattern.test(line));
    if (label) {
      const [key, pattern] = label;
      const value = line.replace(pattern, '').trim();
      if (key === 'mobilePhone' || key === 'officePhone' || key === 'whatsapp') {
        const number = value.match(phone)?.[0];
        if (number) set(key, number, grade);
      } else set(key, value, grade);
      continue;
    }
    const address = line.match(email);
    if (address) set('email', address[0], grade);
    const link = (line.match(url)?.[0] ?? (address ? undefined : line.match(bareUrl)?.[1]))?.replace(/[),.;]+$/, '');
    if (link) {
      const key = /linkedin\.com\//iu.test(link) ? 'linkedin' : social.test(link) ? 'social' : 'website';
      set(key, link, grade);
    }
    if (address || link) continue;
    const number = line.match(phone)?.[0];
    if (number && /^[+()\d]/.test(line) && !isLikelyDate(number)) {
      const key = draft.officePhone ? 'mobilePhone' : 'officePhone';
      if (number !== draft.officePhone) set(key, number, 'review');
      continue;
    }
    if (company.test(line)) { set('company', line, 'review'); continue; }
    if (title.test(line)) { set('jobTitle', line, 'review'); continue; }
    candidates.push(line);
  }
  const candidate = candidates.find(line => /^[\p{L}\p{M}.'’·-]+(?: [\p{L}\p{M}.'’·-]+){1,3}$/u.test(line) ||
    /^\p{Script=Han}{2,4}$/u.test(line));
  if (!draft.fullName && candidate) set('fullName', candidate, 'review');
  draft.rawText = text.trim();
  draft.qrData = [...new Set(qr.filter(Boolean))].join('\n');
  if (draft.qrData) confidence.qrData = 'review';
  return { draft, confidence };
}

function isLikelyDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) || /^\d{2}\.\d{2}\.\d{4}$/.test(value);
}
