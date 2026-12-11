import type { OriginalRecord, StoredEvent, StoredResource } from "../shared/types.js";
import type { StoredCollection } from "./merge.js";

const DB_NAME = "purqiek";
const DB_VERSION = 1;
const RESOURCES = "resources";
const EVENTS = "events";
const ORIGINALS = "originals";
const META = "meta";

let cached: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (cached) return cached;
  cached = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RESOURCES)) db.createObjectStore(RESOURCES, { keyPath: "identityKey" });
      if (!db.objectStoreNames.contains(EVENTS)) db.createObjectStore(EVENTS, { keyPath: "identityKey" });
      if (!db.objectStoreNames.contains(ORIGINALS)) db.createObjectStore(ORIGINALS, { keyPath: "resourceId" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
  return cached;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function loadCollection(): Promise<StoredCollection> {
  const db = await openDatabase();
  const transaction = db.transaction([RESOURCES, EVENTS], "readonly");
  const resources = await requestResult(transaction.objectStore(RESOURCES).getAll() as IDBRequest<StoredResource[]>);
  const events = await requestResult(transaction.objectStore(EVENTS).getAll() as IDBRequest<StoredEvent[]>);
  await transactionDone(transaction);
  resources.sort((a, b) => a.identityKey.localeCompare(b.identityKey));
  events.sort((a, b) => a.firstSeen.localeCompare(b.firstSeen) || a.identityKey.localeCompare(b.identityKey));
  return { resources, events };
}

export async function saveCollection(collection: StoredCollection): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction([RESOURCES, EVENTS], "readwrite");
  const resourceStore = transaction.objectStore(RESOURCES);
  const eventStore = transaction.objectStore(EVENTS);
  resourceStore.clear();
  eventStore.clear();
  for (const resource of collection.resources) resourceStore.put(resource);
  for (const event of collection.events) eventStore.put(event);
  await transactionDone(transaction);
}

export async function saveOriginals(originals: OriginalRecord[]): Promise<void> {
  if (originals.length === 0) return;
  const db = await openDatabase();
  const transaction = db.transaction(ORIGINALS, "readwrite");
  const store = transaction.objectStore(ORIGINALS);
  for (const original of originals) store.put(original);
  await transactionDone(transaction);
}

export async function loadOriginals(): Promise<OriginalRecord[]> {
  const db = await openDatabase();
  const transaction = db.transaction(ORIGINALS, "readonly");
  const result = await requestResult(transaction.objectStore(ORIGINALS).getAll() as IDBRequest<OriginalRecord[]>);
  await transactionDone(transaction);
  return result;
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await openDatabase();
  const transaction = db.transaction(META, "readonly");
  const record = await requestResult(transaction.objectStore(META).get(key) as IDBRequest<{ key: string; value: T } | undefined>);
  await transactionDone(transaction);
  return record?.value;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(META, "readwrite");
  transaction.objectStore(META).put({ key, value });
  await transactionDone(transaction);
}

export async function clearAll(): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction([RESOURCES, EVENTS, ORIGINALS, META], "readwrite");
  for (const name of [RESOURCES, EVENTS, ORIGINALS, META]) transaction.objectStore(name).clear();
  await transactionDone(transaction);
}

export async function countStored(): Promise<{ resources: number; events: number; originals: number }> {
  const db = await openDatabase();
  const transaction = db.transaction([RESOURCES, EVENTS, ORIGINALS], "readonly");
  const resources = await requestResult(transaction.objectStore(RESOURCES).count());
  const events = await requestResult(transaction.objectStore(EVENTS).count());
  const originals = await requestResult(transaction.objectStore(ORIGINALS).count());
  await transactionDone(transaction);
  return { resources, events, originals };
}
