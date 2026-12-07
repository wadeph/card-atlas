import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { ContactRepository, type Database } from './repository';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let deviceKey: Promise<string> | undefined;
export function getDeviceKey(): Promise<string> {
  if (!deviceKey) {
    deviceKey = (async () => {
      const stored = await SecureStore.getItemAsync('cardatlas.key', options);
      if (stored && /^[\da-f]{64}$/i.test(stored)) return stored;
      const bytes = await Crypto.getRandomBytesAsync(32);
      const key = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync('cardatlas.key', key, options);
      return key;
    })().catch(error => {
      deviceKey = undefined;
      throw error;
    });
  }
  return deviceKey;
}

let repository: Promise<ContactRepository> | undefined;
export function openRepository(): Promise<ContactRepository> {
  if (!repository) {
    repository = (async () => {
      const db = await SQLite.openDatabaseAsync('cardatlas.db');
      try {
        const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
        if (!cipher?.cipher_version) throw new Error('Install the CardAtlas native build to enable encrypted storage.');
        const key = await getDeviceKey();
        await db.execAsync("PRAGMA key = \"x'" + key + "'\"; PRAGMA secure_delete = ON;");
        const connection = makeDatabase(db);
        const result = new ContactRepository(connection);
        await result.init();
        return result;
      } catch (error) {
        await db.closeAsync().catch(() => undefined);
        throw error;
      }
    })().catch(error => {
      repository = undefined;
      throw error;
    });
  }
  return repository;
}

function makeDatabase(db: SQLite.SQLiteDatabase): Database {
  let queue: Promise<unknown> = Promise.resolve();
  function run<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work);
    queue = next.catch(() => undefined);
    return next;
  }
  // Keeping all statements on the keyed connection also prevents unrelated
  // app actions from being included in another action's transaction.
  const tx = {
    execAsync: (sql: string) => db.execAsync(sql),
    runAsync: (sql: string, ...args: (string | number | null)[]) => db.runAsync(sql, args),
    getFirstAsync: <T,>(sql: string, ...args: (string | number | null)[]) => db.getFirstAsync<T>(sql, args),
    getAllAsync: <T,>(sql: string, ...args: (string | number | null)[]) => db.getAllAsync<T>(sql, args),
  };
  return {
    execAsync: sql => run(() => tx.execAsync(sql)),
    runAsync: (sql, ...args) => run(() => tx.runAsync(sql, ...args)),
    getFirstAsync: <T,>(sql: string, ...args: (string | number | null)[]) => run(() => tx.getFirstAsync<T>(sql, ...args)),
    getAllAsync: <T,>(sql: string, ...args: (string | number | null)[]) => run(() => tx.getAllAsync<T>(sql, ...args)),
    withExclusiveTransactionAsync: body => run(async () => {
      await db.execAsync('BEGIN IMMEDIATE');
      try {
        await body(tx);
        await db.execAsync('COMMIT');
      } catch (error) {
        await db.execAsync('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }),
  };
}
