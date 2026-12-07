import { contactFromPayload, type Contact } from '../domain/contact';
import { initialMigration, schemaVersion } from './schema';

export interface Database {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...args: (string | number | null)[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...args: (string | number | null)[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...args: (string | number | null)[]): Promise<T[]>;
  withExclusiveTransactionAsync(body: (transaction: DatabaseTransaction) => Promise<void>): Promise<void>;
}

type DatabaseTransaction = Omit<Database, 'withExclusiveTransactionAsync'>;

type Row = { id: string; payload: string; version: number; revision: number; dirty: number; deleted: number };
export type RemoteRow = { id: string; payload: unknown; version: number; change_seq: number; deleted: boolean };
export type Pending = { contact: Contact; version: number; revision: number; deleted: boolean };
export type Conflict = { local: Contact; localDeleted: boolean; remote: RemoteRow };

const decode = (row: Row) => contactFromPayload(JSON.parse(row.payload), row.id);

export class ContactRepository {
  constructor(private readonly db: Database) {}

  async init(): Promise<void> {
    await this.db.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const state = await this.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const version = state?.user_version ?? 0;
    if (version > schemaVersion) throw new Error('This address book requires a newer version of CardAtlas.');
    if (version < 1) await this.db.withExclusiveTransactionAsync(tx => tx.execAsync(initialMigration));
  }

  async list(): Promise<Contact[]> {
    return (await this.db.getAllAsync<Row>('SELECT * FROM contacts WHERE deleted = 0')).map(decode);
  }

  async retained(): Promise<Contact[]> {
    const rows = await this.db.getAllAsync<Row & { remote: string | null }>(
      'SELECT contacts.*, conflicts.remote FROM contacts LEFT JOIN conflicts USING (id)');
    return rows.flatMap(row => {
      const remote = row.remote ? JSON.parse(row.remote) as RemoteRow : null;
      return remote && !remote.deleted ? [decode(row), contactFromPayload(remote.payload, remote.id)] : [decode(row)];
    });
  }

  async save(contact: Contact, removeId?: string): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      await put(tx, contact);
      if (removeId && removeId !== contact.id) await markDeleted(tx, removeId);
    });
  }

  async import(contacts: Contact[]): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      for (const contact of contacts) await put(tx, contact);
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.withExclusiveTransactionAsync(tx => markDeleted(tx, id));
  }

  async expireClosed(days: number, now = new Date()): Promise<number> {
    if (![90, 180, 365].includes(days)) return 0;
    const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString();
    let count = 0;
    await this.db.withExclusiveTransactionAsync(async tx => {
      const rows = await tx.getAllAsync<Row>('SELECT * FROM contacts WHERE deleted = 0 AND NOT EXISTS (SELECT 1 FROM conflicts WHERE conflicts.id = contacts.id)');
      for (const row of rows) {
        const record = decode(row);
        if (record.stage !== 'closed' || Date.parse(record.updatedAt) >= Date.parse(cutoff)) continue;
        await markDeleted(tx, record.id);
        count += 1;
      }
    });
    return count;
  }

  async get(key: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    return row?.value ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    await setSetting(this.db, key, value);
  }

  async deleteSetting(key: string): Promise<void> {
    await this.db.runAsync('DELETE FROM settings WHERE key = ?', key);
  }

  async bindOwner(uid: string): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      const row = await tx.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', 'syncOwner');
      if (row && row.value !== uid) throw new Error('This device database is already linked to a different account.');
      await setSetting(tx, 'syncOwner', uid);
    });
  }

  async pending(): Promise<Pending[]> {
    const rows = await this.db.getAllAsync<Row>(
      'SELECT contacts.* FROM contacts LEFT JOIN conflicts USING (id) WHERE dirty = 1 AND conflicts.id IS NULL ORDER BY deleted DESC, contacts.id');
    return rows.map(row => ({ contact: decode(row), version: row.version, revision: row.revision, deleted: Boolean(row.deleted) }));
  }

  async acknowledge(sent: Pending, server: RemoteRow): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      const row = await tx.getFirstAsync<Row>('SELECT * FROM contacts WHERE id = ?', sent.contact.id);
      if (!row || server.version < row.version) return;
      if (sent.deleted && row.revision === sent.revision) await applyRow(tx, server);
      else await tx.runAsync('UPDATE contacts SET version = ?, dirty = CASE WHEN revision = ? THEN 0 ELSE 1 END WHERE id = ?',
        server.version, sent.revision, row.id);
    });
  }

  async reject(id: string, remote: RemoteRow): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      const row = await tx.getFirstAsync<Row>('SELECT * FROM contacts WHERE id = ?', id);
      if (row && remote.version >= row.version) await storeConflict(tx, remote);
    });
  }

  async applyPage(rows: RemoteRow[]): Promise<void> {
    if (!rows.length) return;
    await this.db.withExclusiveTransactionAsync(async tx => {
      for (const remote of rows) {
        const row = await tx.getFirstAsync<Row>('SELECT * FROM contacts WHERE id = ?', remote.id);
        if (row && row.version >= remote.version) continue;
        if (row?.dirty) {
          await storeConflict(tx, remote);
          continue;
        }
        await applyRow(tx, remote);
      }
      await setSetting(tx, 'syncCursor', String(rows[rows.length - 1].change_seq));
    });
  }

  async conflicts(): Promise<Conflict[]> {
    const rows = await this.db.getAllAsync<Row & { remote: string }>(
      'SELECT contacts.*, conflicts.remote FROM conflicts JOIN contacts USING (id)');
    return rows.map(row => ({ local: decode(row), localDeleted: Boolean(row.deleted), remote: JSON.parse(row.remote) as RemoteRow }));
  }

  async resolve(id: string, expectedVersion: number, choice: 'remote' | 'local' | Contact): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      const conflict = await tx.getFirstAsync<{ remote: string }>('SELECT remote FROM conflicts WHERE id = ?', id);
      if (!conflict) throw new Error('The conflict was already resolved.');
      const remote = JSON.parse(conflict.remote) as RemoteRow;
      if (remote.version !== expectedVersion) throw new Error('A newer change arrived. Review the conflict again.');
      if (choice === 'remote') await applyRow(tx, remote);
      else {
        if (choice !== 'local') await put(tx, choice);
        await tx.runAsync('UPDATE contacts SET version = ?, dirty = 1 WHERE id = ?', remote.version, id);
      }
      await tx.runAsync('DELETE FROM conflicts WHERE id = ?', id);
    });
  }

  async clearLocal(): Promise<void> {
    await this.db.withExclusiveTransactionAsync(async tx => {
      await tx.runAsync('DELETE FROM contacts');
      await tx.runAsync('DELETE FROM settings');
    });
    await this.db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
  }
}

async function setSetting(tx: DatabaseTransaction, key: string, value: string) {
  await tx.runAsync('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

async function put(tx: DatabaseTransaction, contact: Contact) {
  await tx.runAsync('INSERT INTO contacts(id, payload, revision) VALUES (?, ?, 1) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, revision = revision + 1, dirty = 1, deleted = 0',
    contact.id, JSON.stringify(contact));
}

async function markDeleted(tx: DatabaseTransaction, id: string) {
  await tx.runAsync('DELETE FROM contacts WHERE id = ? AND version = 0 AND NOT EXISTS (SELECT 1 FROM conflicts WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM settings WHERE key = ?)', id, id, 'syncOwner');
  await tx.runAsync('UPDATE contacts SET deleted = 1, dirty = 1, revision = revision + 1 WHERE id = ?', id);
}

async function storeConflict(tx: DatabaseTransaction, remote: RemoteRow) {
  const previous = await tx.getFirstAsync<{ remote: string }>('SELECT remote FROM conflicts WHERE id = ?', remote.id);
  if (previous && (JSON.parse(previous.remote) as RemoteRow).version > remote.version) return;
  await tx.runAsync('INSERT INTO conflicts VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET remote = excluded.remote', remote.id, JSON.stringify(remote));
}

async function applyRow(tx: DatabaseTransaction, remote: RemoteRow) {
  if (remote.deleted) {
    await tx.runAsync('DELETE FROM contacts WHERE id = ?', remote.id);
    return;
  }
  const contact = contactFromPayload(remote.payload, remote.id);
  await tx.runAsync('INSERT INTO contacts(id,payload,version,dirty) VALUES (?,?,?,0) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, version = excluded.version, dirty = 0, deleted = 0, revision = revision + 1',
    remote.id, JSON.stringify(contact), remote.version);
}
