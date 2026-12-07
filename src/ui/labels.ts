import type { TextField } from '../domain/contact';
import type { Lang } from './design';

type Local = [string, string];
export const fields: Record<TextField | 'tags' | 'groups' | 'favorite', Local> = {
  fullName: ['Full name', '姓名'], company: ['Company', '公司'], jobTitle: ['Job title', '职位'],
  department: ['Department', '部门'], mobilePhone: ['Mobile phone', '手机'], officePhone: ['Office phone', '办公电话'],
  whatsapp: ['WhatsApp', 'WhatsApp'], email: ['Email', '电子邮件'], website: ['Website', '网站'],
  address: ['Office address', '办公地址'], country: ['Country or region', '国家或地区'], city: ['City', '城市'],
  linkedin: ['LinkedIn', 'LinkedIn'], social: ['Social profile', '社交账号'], industry: ['Industry', '行业'],
  customerType: ['Customer type', '客户类型'], productInterest: ['Product interest', '感兴趣的产品'],
  event: ['Exhibition or event', '展会或活动'], meetingDate: ['Meeting date', '会面日期'], opportunity: ['Opportunity', '商机'],
  notes: ['Notes', '备注'], stage: ['Stage', '销售阶段'], followUpDate: ['Next follow-up', '下次跟进'],
  dealValue: ['Deal value', '预计金额'], currency: ['Currency', '货币'], relationshipStatus: ['Relationship status', '关系状态'],
  quotation: ['Quotation reference', '报价单编号'], qrData: ['QR code data', '二维码内容'], rawText: ['OCR text', 'OCR 原文'],
  tags: ['Tags', '标签'], groups: ['Groups', '分组'], favorite: ['Favorites', '收藏'],
};

const stageNames: Record<string, Local> = {
  new: ['New contact', '新联系人'], discussion: ['Initial discussion', '初步沟通'],
  presentation: ['Product presentation', '产品介绍'], sample: ['Sample evaluation', '样品评估'],
  quotation: ['Quotation', '报价'], negotiation: ['Negotiation', '谈判'],
  confirmed: ['Order confirmed', '订单已确认'], closed: ['Closed or inactive', '已关闭或暂停'],
};

export const label = (key: keyof typeof fields, lang: Lang) => fields[key][lang === 'en' ? 0 : 1];
export const stageName = (stage: string, lang: Lang) => stageNames[stage]?.[lang === 'en' ? 0 : 1] ?? stage;
