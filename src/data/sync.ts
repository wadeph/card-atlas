import { type Contact, contactFromPayload } from '../domain/contact';
import { type ContactRepository, type Pending, type RemoteRow } from './repository';

export interface ContactTransport {
  push(item: Pending): Promise<RemoteRow | null>;
  get(id: string): Promise<RemoteRow | null>;
  pull(after: number, limit: number): Promise<RemoteRow[]>;
  putImages(contact: Contact): Promise<void>;
  getImages(contact: Contact): Promise<void>;
}

const pageSize = 100;

export async function synchronize(repository: ContactRepository, transport: ContactTransport): Promise<void> {
  for (const item of await repository.pending()) {
    if (!item.deleted) await transport.putImages(item.contact);
    const result = await transport.push(item);
    if (result) {
      await repository.acknowledge(item, result);
      continue;
    }
    const remote = await transport.get(item.contact.id);
    if (remote) {
      if (!remote.deleted) await transport.getImages(contactFromPayload(remote.payload, remote.id));
      await repository.reject(item.contact.id, remote);
    } else if (item.deleted && item.version === 0) {
      await repository.acknowledge(item, { id: item.contact.id, version: 0, change_seq: 0, payload: null, deleted: true });
    } else {
      throw new Error('The server did not return the conflicting contact.');
    }
  }

  let cursor = Number(await repository.get('syncCursor') ?? 0);
  let page: RemoteRow[];
  do {
    page = await transport.pull(cursor, pageSize);
    for (const row of page) {
      if (row.change_seq <= cursor || !Number.isSafeInteger(row.change_seq)) throw new Error('Invalid sync cursor.');
      cursor = row.change_seq;
      if (!row.deleted) await transport.getImages(contactFromPayload(row.payload, row.id));
    }
    await repository.applyPage(page);
  } while (page.length === pageSize);
}
