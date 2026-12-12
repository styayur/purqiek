import type { CollectionSummary, ScanSummary } from "../shared/messages.js";
import type { OriginalVersion, ScanPayload, StoredEvent, StoredResource, VersionInfo } from "../shared/types.js";
import { mergeScan, remapOriginals, type StoredCollection } from "./merge.js";
import { migrateV1 } from "./migrate.js";
import { sanitizeMetadata } from "../shared/url.js";

const DB_NAME = "purqiek";
const DB_VERSION = 2;
const ALL = ["resources", "events", "versions", "bytes", "meta", "unlinked"];
const LAST_SCAN = "lastScan";
const MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
let cached: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (cached) return cached;
  cached = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains("resources")) db.createObjectStore("resources", { keyPath: "identityKey" });
      if (!db.objectStoreNames.contains("events")) db.createObjectStore("events", { keyPath: "identityKey" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
      db.createObjectStore("versions", { keyPath: "id" });
      db.createObjectStore("bytes", { keyPath: "id" });
      db.createObjectStore("unlinked", { keyPath: "identityKey" });
      if (event.oldVersion === 1) migrateV1(request.transaction!);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = db.onclose = () => {
        cached = null;
        db.close();
      };
      resolve(db);
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("DATABASE_UPGRADE_BLOCKED"));
    };
    request.onerror = () => reject(request.error ?? new Error("DATABASE_UNAVAILABLE"));
  }).catch((error) => {
    cached = null;
    throw error;
  });
  return cached;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("DATABASE_REQUEST_FAILED"));
  });
}

async function transaction<T>(
  names: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const db = await openDatabase();
  const tx = db.transaction(names, mode, { durability: "strict" });
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("DATABASE_ABORTED"));
  });
  try {
    const [value] = await Promise.all([work(tx), done]);
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* An IDB request may have already aborted the transaction. */ }
    await done.catch(() => undefined);
    throw error;
  }
}

async function collection(tx: IDBTransaction): Promise<StoredCollection> {
  const [resources, events] = await Promise.all([
    result<StoredResource[]>(tx.objectStore("resources").getAll()),
    result<StoredEvent[]>(tx.objectStore("events").getAll()),
  ]);
  events.sort((a, b) => a.firstSeen.localeCompare(b.firstSeen) || a.identityKey.localeCompare(b.identityKey));
  return { resources, events };
}

export function commitScan(payload: ScanPayload, captures: OriginalVersion[], now: string, fetched: number): Promise<ScanSummary> {
  return transaction(ALL, "readwrite", async (tx) => {
    const previous = await collection(tx);
    const unchanged = new Set([...previous.resources, ...previous.events]);
    const merged = mergeScan(payload, previous, now);
    const versions = remapOriginals(captures, merged);
    for (const row of merged.collection.resources) if (!unchanged.has(row)) tx.objectStore("resources").put(row);
    for (const row of merged.collection.events) if (!unchanged.has(row)) tx.objectStore("events").put(row);
    const store = tx.objectStore("versions");
    for (const { data, ...version } of versions) {
      const old = await result<VersionInfo | undefined>(store.get(version.id));
      if (!old) tx.objectStore("bytes").add({ id: version.id, data });
      store.put(old ? { ...old, lastSeen: now } : version);
    }
    const summary: ScanSummary = sanitizeMetadata({
      pageUrl: payload.pageUrl, pageTitle: payload.pageTitle, scannedAt: payload.scannedAt,
      resources: payload.resources.length, candidates: payload.candidates.length, fetched,
      addedEvents: merged.addedEvents, updatedEvents: merged.updatedEvents, conflicts: merged.conflicts,
      storedEvents: merged.collection.events.length, warnings: payload.warnings.map((warning) => warning.code),
    });
    tx.objectStore("meta").put({ key: LAST_SCAN, value: summary });
    return summary;
  });
}

export function loadCollection(): Promise<StoredCollection> {
  return transaction(["resources", "events"], "readonly", collection);
}

async function withBytes(tx: IDBTransaction, version: VersionInfo): Promise<OriginalVersion> {
  const row = await result<{ data: string } | undefined>(tx.objectStore("bytes").get(version.id));
  if (!row) throw new Error("MISSING_ARCHIVE_BYTES");
  return { ...version, data: row.data };
}

export function loadVersion(id: string): Promise<OriginalVersion> {
  return transaction(["versions", "bytes"], "readonly", async (tx) => {
    const info = await result<VersionInfo | undefined>(tx.objectStore("versions").get(id));
    if (!info) throw new Error("MISSING_ARCHIVE_VERSION");
    return withBytes(tx, info);
  });
}

export function loadSnapshot(includeCurrent = false) {
  return transaction(ALL, "readonly", async (tx) => {
    const [rows, versions, unlinked] = await Promise.all([
      collection(tx), result<VersionInfo[]>(tx.objectStore("versions").getAll()), result(tx.objectStore("unlinked").count()),
    ]);
    const originals: OriginalVersion[] = [];
    if (includeCurrent) {
      const index = new Map(versions.map((version) => [version.id, version]));
      let total = 0;
      for (const resource of rows.resources) {
        if (!resource.currentVersionId) continue;
        const version = index.get(resource.currentVersionId);
        if (!version || version.resourceId !== resource.id || version.sha256 !== resource.sha256 || version.size !== resource.size) {
          throw new Error("INVALID_ARCHIVE_REFERENCE");
        }
        total += version.size;
        if (total > MAX_BUNDLE_BYTES || originals.length >= 100) throw new Error("BUNDLE_CAPTURE_LIMIT");
        originals.push(await withBytes(tx, version));
      }
    }
    return { ...rows, versions, originals, unlinked };
  });
}

export function clearAll(): Promise<void> {
  return transaction(ALL, "readwrite", async (tx) => {
    for (const name of ALL) tx.objectStore(name).clear();
  });
}

export function collectionSummary(): Promise<CollectionSummary> {
  return transaction(["resources", "events", "versions", "meta"], "readonly", async (tx) => {
    const [resources, events, originals, last] = await Promise.all([
      result(tx.objectStore("resources").count()), result(tx.objectStore("events").count()),
      result(tx.objectStore("versions").count()), result(tx.objectStore("meta").get(LAST_SCAN)),
    ]);
    return { resources, events, originals, ...(last ? { lastScan: last.value } : {}) };
  });
}
