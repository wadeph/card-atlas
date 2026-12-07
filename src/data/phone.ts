import * as Contacts from 'expo-contacts/legacy';
import * as Calendar from 'expo-calendar/legacy';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { emptyDraft, type Contact, type ContactDraft } from '../domain/contact';
import type { ContactRepository } from './repository';

export async function nativeContact(contact: Contact): Promise<void> {
  const names = contact.fullName.trim().split(/\s+/);
  await Contacts.presentFormAsync(null, {
    contactType: contact.fullName ? Contacts.ContactTypes.Person : Contacts.ContactTypes.Company,
    name: contact.fullName || contact.company,
    firstName: contact.fullName ? names[0] : undefined,
    lastName: contact.fullName ? names.slice(1).join(' ') : undefined,
    company: contact.company, jobTitle: contact.jobTitle, department: contact.department,
    emails: contact.email ? [{ email: contact.email, label: 'work' }] : [],
    phoneNumbers: [{ number: contact.mobilePhone, label: 'mobile' }, { number: contact.officePhone, label: 'work' }].filter(item => item.number),
    addresses: contact.address || contact.city || contact.country ? [{
      street: contact.address, city: contact.city, country: contact.country, label: 'work',
    }] : [],
    urlAddresses: contact.website ? [{ url: contact.website, label: 'work' }] : [],
  });
}

export async function pickNativeContact(): Promise<ContactDraft | null> {
  if (Platform.OS === 'android') {
    const permission = await Contacts.requestPermissionsAsync();
    if (!permission.granted) throw new Error('Allow contacts access to choose a phone contact.');
  }
  const entry = await Contacts.presentContactPickerAsync();
  if (!entry) return null;
  const draft = emptyDraft();
  draft.fullName = entry.name || [entry.firstName, entry.lastName].filter(Boolean).join(' ');
  draft.company = entry.company ?? '';
  draft.jobTitle = entry.jobTitle ?? '';
  draft.department = entry.department ?? '';
  const addresses = entry.addresses ?? [];
  const address = addresses.find(item => /work/i.test(item.label)) ?? addresses[0];
  if (address) {
    draft.address = [address.street, address.region, address.postalCode].filter(Boolean).join(', ');
    draft.city = address.city ?? '';
    draft.country = address.country ?? '';
  }
  const phones = (entry.phoneNumbers ?? []).filter(item => item.number);
  const mobile = phones.find(item => /cell|mobile|iphone/i.test(item.label));
  const office = phones.find(item => /work|office/i.test(item.label)) ?? phones.find(item => item !== mobile);
  draft.mobilePhone = mobile?.number ?? '';
  draft.officePhone = office?.number ?? '';
  const emails = (entry.emails ?? []).filter(item => item.email);
  const email = emails.find(item => /work/i.test(item.label)) ?? emails[0];
  draft.email = email?.email ?? '';
  draft.website = (entry.urlAddresses ?? []).find(item => /^https?:\/\//i.test(item.url ?? ''))?.url ?? '';
  draft.alternates.email = emails.filter(item => item !== email).map(item => item.email!);
  draft.alternates.officePhone = phones.filter(item => item !== office && item !== mobile).map(item => item.number!);
  return draft;
}

function dateFor(day: string) { return new Date(day + 'T09:00:00'); }

export async function calendarEvent(contact: Contact, title: string): Promise<void> {
  const due = dateFor(contact.followUpDate);
  await Calendar.createEventInCalendarAsync({
    title, startDate: due, endDate: new Date(due.getTime() + 30 * 60_000),
  });
}

export async function cancelReminder(repository: ContactRepository, contactId: string): Promise<void> {
  const key = 'reminder.' + contactId;
  const id = await repository.get(key);
  if (!id) return;
  await Notifications.cancelScheduledNotificationAsync(id);
  await repository.deleteSetting(key);
}

export async function followUpReminder(repository: ContactRepository, contact: Contact, title: string, body: string): Promise<void> {
  const due = dateFor(contact.followUpDate);
  if (due.getTime() <= Date.now()) throw new Error('Choose a future follow-up date for a 9:00 AM reminder.');
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('follow-ups', {
      name: title, importance: Notifications.AndroidImportance.DEFAULT, lockscreenVisibility: Notifications.AndroidNotificationVisibility.SECRET,
    });
  }
  const permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) throw new Error('Notifications are disabled on this device.');
  await cancelReminder(repository, contact.id);
  const id = await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: due, channelId: 'follow-ups' },
  });
  await repository.set('reminder.' + contact.id, id);
}
