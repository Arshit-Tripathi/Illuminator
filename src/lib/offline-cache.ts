import type { Test, SyncState, Chat } from '@/types';

const DB_NAME = 'jee-analyzer-cache';
const DB_VERSION = 1;
const STORE_TESTS = 'tests';
const STORE_SYNC = 'sync_state';
const STORE_CHATS = 'chats';
const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TESTS)) {
        db.createObjectStore(STORE_TESTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC)) {
        db.createObjectStore(STORE_SYNC, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CHATS)) {
        db.createObjectStore(STORE_CHATS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
  });
  return dbPromise;
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const objectStore = transaction.objectStore(store);
    const request = fn(objectStore);
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

export async function cacheTests(tests: Test[]): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction(STORE_TESTS, 'readwrite');
  const store = transaction.objectStore(STORE_TESTS);
  store.clear();
  tests.forEach(t => store.put(t));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function getCachedTests(): Promise<Test[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_TESTS, 'readonly');
    const store = transaction.objectStore(STORE_TESTS);
    const request = store.getAll();
    request.onsuccess = () => resolve((request.result as Test[]).sort((a, b) => a.test_number - b.test_number));
    request.onerror = () => reject(request.error);
  });
}

export async function cacheSyncState(state: SyncState): Promise<void> {
  await tx(STORE_SYNC, 'readwrite', s => s.put(state));
}

export async function getCachedSyncState(): Promise<SyncState | null> {
  const results = await tx<SyncState[]>(STORE_SYNC, 'readonly', s => s.getAll());
  return results.length > 0 ? results[0] : null;
}

export async function cacheChat(chat: Chat): Promise<void> {
  await tx(STORE_CHATS, 'readwrite', s => s.put(chat));
}

export async function deleteCachedChat(chatId: string): Promise<void> {
  await tx(STORE_CHATS, 'readwrite', s => s.delete(chatId));
}

export async function getCachedChats(testId?: string): Promise<Chat[]> {
  const all = await tx<Chat[]>(STORE_CHATS, 'readonly', s => s.getAll());
  return testId ? all.filter(c => c.test_id === testId) : all;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_META, 'readwrite');
    transaction.objectStore(STORE_META).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function getMeta<T>(key: string): Promise<T | null> {
  const result = await tx<T>(STORE_META, 'readonly', s => s.get(key));
  return result ?? null;
}
