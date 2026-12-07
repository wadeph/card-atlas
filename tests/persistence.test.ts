import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ContactRepository, type Database, type Pending, type RemoteRow } from '../src/data/repository';
import { synchronize, type ContactTransport } from '../src/data/sync';
import { createContact, emptyDraft, type Contact } from '../src/domain/contact';

type Bind = string | number | null;

function open(path = ':memory:') {
  const db = new DatabaseSync(path);
  const connection: Database = {
    execAsync: async sql => { db.exec(sql); },
    runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    getFirstAsync: async <T,>(sql: string, ...args: Bind[]) => db.prepare(sql).get(...args) as T ?? null,
    getAllAsync: async <T,>(sql: string, ...args: Bind[]) => db.prepare(sql).all(...args) as T[],
    withExclusiveTransactionAsync: async body => {
      db.exec('BEGIN IMMEDIATE');
      try { await body(connection); db.exec('COMMIT'); }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
  return { repository: new ContactRepository(connection), close: () => db.close() };
}

const id = 'ed884f5f-ae28-4f8d-9328-7d9947346bc2';
const now = '2026-12-07T11:00:00Z';
const contact = (name = 'Jules Martin') => createContact({ ...emptyDraft(), fullName: name }, id, now);

function server() {
  const rows = new Map<string, RemoteRow>();
  let cursor = 0;
  function write(record: Contact, deleted = false) {
    const row = {
      id: record.id, payload: deleted ? null : record, version: (rows.get(record.id)?.version ?? 0) + 1, change_seq: ++cursor, deleted,
    };
    rows.set(record.id, row);
    return row;
  }
  const transport: ContactTransport = {
    push: async item => {
      const remote = rows.get(item.contact.id);
      if (item.version !== (remote?.version ?? 0) || (item.deleted && !remote)) return null;
      return write(item.contact, item.deleted);
    },
    get: async key => rows.get(key) ?? null,
    pull: async (after, limit) => [...rows.values()].filter(row => row.change_seq > after).sort((a, b) => a.change_seq - b.change_seq).slice(0, limit),
    putImages: async () => {},
    getImages: async () => {},
  };
  return { write, transport };
}

test('persists contacts and settings across real SQLite connection restarts without networking', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cardatlas-sqlite-'));
  const path = join(folder, 'offline.db');
  const first = open(path);
  try {
    await first.repository.init();
    await first.repository.save(contact());
    await first.repository.set('language', 'zh');
    first.close();
    const second = open(path);
    try {
      assert.deepEqual(await second.repository.list(), [contact()]);
      assert.equal(await second.repository.get('language'), 'zh');
      await second.repository.remove(id);
      assert.deepEqual(await second.repository.list(), []);
      assert.equal((await second.repository.pending()).length, 0);
    } finally { second.close(); }
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('prevents a different account from enabling sync for the same offline dataset', async () => {
  const { repository, close } = open();
  try {
    await repository.init();
    await repository.bindOwner('account-one');
    await repository.bindOwner('account-one');
    await assert.rejects(repository.bindOwner('account-two'), /different account/);
    assert.equal(await repository.get('syncOwner'), 'account-one');
  } finally { close(); }
});

test('preserves simultaneous local and remote edits and requires an explicit conflict choice', async () => {
  const a = open();
  const b = open();
  const remote = server();
  try {
    await Promise.all([a.repository.init(), b.repository.init()]);
    await a.repository.save(contact());
    await synchronize(a.repository, remote.transport);
    await synchronize(b.repository, remote.transport);
    assert.equal((await b.repository.list())[0].fullName, 'Jules Martin');

    await a.repository.save(contact('Juliette Martin'));
    await b.repository.save(contact('Jules Martin-Smith'));
    await synchronize(a.repository, remote.transport);
    await synchronize(b.repository, remote.transport);
    const [issue] = await b.repository.conflicts();
    assert.equal(issue.local.fullName, 'Jules Martin-Smith');
    assert.equal((issue.remote.payload as Contact).fullName, 'Juliette Martin');
    assert.equal((await b.repository.pending()).length, 0);
    await assert.rejects(b.repository.resolve(id, 1, 'local'), /newer change/);
    await b.repository.resolve(id, issue.remote.version, 'local');
    await synchronize(b.repository, remote.transport);
    await synchronize(a.repository, remote.transport);
    assert.equal((await a.repository.list())[0].fullName, 'Jules Martin-Smith');
    assert.deepEqual(await b.repository.conflicts(), []);
  } finally { a.close(); b.close(); }
});

test('keeps a deletion made while the first cloud write is in flight', async () => {
  const { repository, close } = open();
  const mock = server();
  try {
    await repository.init();
    await repository.bindOwner('account-one');
    await repository.save(contact());
    const [original] = await repository.pending();
    const transport = { ...mock.transport, push: async (sent: Pending) => {
      assert.deepEqual(sent, original);
      await repository.remove(id);
      return mock.transport.push(sent);
    } };
    await synchronize(repository, transport);
    const [pending] = await repository.pending();
    assert.equal(pending.deleted, true);
    assert.equal(pending.version, 1);
    await synchronize(repository, mock.transport);
    assert.equal((await mock.transport.get(id))?.deleted, true);
    assert.deepEqual(await repository.pending(), []);
  } finally { close(); }
});

test('advances cursor only after all changed contacts are stored', async () => {
  const { repository, close } = open();
  const mock = server();
  try {
    await repository.init();
    mock.write(contact('Server record'));
    await assert.rejects(synchronize(repository, { ...mock.transport, getImages: async () => { throw new Error('network interrupted'); } }));
    assert.equal(await repository.get('syncCursor'), null);
    await synchronize(repository, mock.transport);
    assert.equal(await repository.get('syncCursor'), '1');
    assert.equal((await repository.list())[0].fullName, 'Server record');
  } finally { close(); }
});

test('retention expires only closed contacts older than the selected period', async () => {
  const { repository, close } = open();
  try {
    await repository.init();
    await repository.bindOwner('account-one');
    await repository.save({ ...contact(), stage: 'closed', updatedAt: '2026-05-01T00:00:00Z' });
    await repository.save({ ...contact('Active contact'), id: '87751333-b1e5-4b1a-8e5b-390d136a6e2c', updatedAt: '2026-05-01T00:00:00Z' });
    assert.equal(await repository.expireClosed(0, new Date(now)), 0);
    assert.equal(await repository.expireClosed(180, new Date(now)), 1);
    assert.equal((await repository.list())[0].fullName, 'Active contact');
    assert.ok((await repository.pending()).some(item => item.contact.id === id && item.deleted));
  } finally { close(); }
});
