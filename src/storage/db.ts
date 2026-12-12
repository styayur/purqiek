import type { CollectionSummary, FetchResourceResult, ScanSummary } from "../shared/messages.js";
import type { FetchFailure, GrantRecord, OriginalVersion, RestoreRecord, ScanPayload, StoredEvent, StoredResource, VersionInfo } from "../shared/types.js";
import { digestId } from "../detectors/ids.js";
import { mergeScan, remapOriginals, type StoredCollection } from "./merge.js";
import { planArchiveDeletion, planOrphanCleanup } from "./archive-cleanup.js";
import { migrateV1 } from "./migrate.js";
import { sanitizeMetadata } from "../shared/url.js";

const DB_NAME = "purqiek";
const DB_VERSION = 3;
const ALL = ["resources", "events", "versions", "bytes", "meta", "unlinked", "grants", "restores"];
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
      if (!db.objectStoreNames.contains("versions")) db.createObjectStore("versions", { keyPath: "id" });
      if (!db.objectStoreNames.contains("bytes")) db.createObjectStore("bytes", { keyPath: "id" });
      if (!db.objectStoreNames.contains("unlinked")) db.createObjectStore("unlinked", { keyPath: "identityKey" });
      if (!db.objectStoreNames.contains("grants")) db.createObjectStore("grants", { keyPath: "origin" });
      if (!db.objectStoreNames.contains("restores")) db.createObjectStore("restores", { keyPath: "id" });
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
    const [rows, versions, unlinked, grants, restores] = await Promise.all([
      collection(tx), result<VersionInfo[]>(tx.objectStore("versions").getAll()), result(tx.objectStore("unlinked").count()),
      result<GrantRecord[]>(tx.objectStore("grants").getAll()), result<RestoreRecord[]>(tx.objectStore("restores").getAll()),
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
    return { ...rows, versions, originals, unlinked, grants, restores };
  });
}

async function findResource(tx: IDBTransaction, id: string): Promise<StoredResource | undefined> {
  const rows = await result<StoredResource[]>(tx.objectStore("resources").getAll());
  return rows.find((resource) => resource.id === id);
}

export function loadResource(id: string): Promise<StoredResource | undefined> {
  return transaction(["resources"], "readonly", (tx) => findResource(tx, id));
}

export function loadGrant(origin: string): Promise<GrantRecord | undefined> {
  return transaction(["grants"], "readonly", (tx) => result<GrantRecord | undefined>(tx.objectStore("grants").get(origin)));
}

export function setGrant(record: GrantRecord): Promise<void> {
  return transaction(["grants"], "readwrite", async (tx) => {
    await result(tx.objectStore("grants").put(record));
  });
}

export function removeGrant(origin: string): Promise<void> {
  return transaction(["grants"], "readwrite", async (tx) => {
    await result(tx.objectStore("grants").delete(origin));
  });
}

export function recordFetchFailure(resourceId: string, failure: FetchFailure): Promise<void> {
  return transaction(["resources"], "readwrite", async (tx) => {
    const resource = await findResource(tx, resourceId);
    if (!resource) return;
    tx.objectStore("resources").put({ ...resource, lastFailure: failure });
  });
}

export function recordWebcalOpen(resourceId: string): Promise<void> {
  return transaction(["resources"], "readwrite", async (tx) => {
    const resource = await findResource(tx, resourceId);
    if (!resource || resource.detectionMethod !== "webcal-link") return;
    tx.objectStore("resources").put({ ...resource, webcalState: "can-open" });
  });
}

export function restoreVersion(resourceId: string, versionId: string, now: string): Promise<RestoreRecord> {
  return transaction(ALL, "readwrite", async (tx) => {
    const resource = await findResource(tx, resourceId);
    if (!resource) throw new Error("MISSING_RESOURCE");
    const version = await result<VersionInfo | undefined>(tx.objectStore("versions").get(versionId));
    if (!version || version.resourceId !== resource.id) throw new Error("MISSING_ARCHIVE_VERSION");
    if (version.id === resource.currentVersionId) throw new Error("RESTORE_UNCHANGED");
    const before = resource.currentVersionId ? resource.sha256 : undefined;
    const record: RestoreRecord = {
      id: `rst_${digestId(JSON.stringify([resourceId, resource.currentVersionId ?? "", versionId, now]))}`,
      resourceId, toVersionId: versionId, after: version.sha256, at: now,
      ...(before ? { fromVersionId: resource.currentVersionId!, before } : {}),
    };
    const restored: StoredResource = {
      ...resource,
      currentVersionId: version.id, sha256: version.sha256, size: version.size,
      ...(resource.contentAccess === "error" || resource.contentAccess === "inaccessible"
        ? { contentAccess: "read" as const } : {}),
    };
    delete restored.contentChangedAt;
    tx.objectStore("resources").put(restored);
    tx.objectStore("restores").put(record);
    return record;
  });
}

export function loadRestores(): Promise<RestoreRecord[]> {
  return transaction(["restores"], "readonly", (tx) => result<RestoreRecord[]>(tx.objectStore("restores").getAll()));
}

export interface ArchiveStats {
  resources: number;
  events: number;
  versions: number;
  bytes: number;
  restores: number;
  orphanEvents: number;
  orphanVersions: number;
  orphanRestores: number;
}

export interface ArchiveOutcome {
  removed: { resources: number; events: number; versions: number; restores: number };
  stats: ArchiveStats;
}

function summarizeArchive(
  removed: ArchiveOutcome["removed"],
  resources: StoredResource[], events: StoredEvent[], versions: VersionInfo[], restores: RestoreRecord[],
): ArchiveOutcome {
  const plan = planOrphanCleanup(resources, events, versions, restores);
  return {
    removed,
    stats: {
      resources: resources.length, events: events.length, versions: versions.length,
      bytes: versions.reduce((sum, version) => sum + (version.size ?? 0), 0), restores: restores.length,
      orphanEvents: plan.eventKeys.length, orphanVersions: plan.versionIds.length, orphanRestores: plan.restoreIds.length,
    },
  };
}

interface ArchiveStore {
  resources: StoredResource[];
  events: StoredEvent[];
  versions: VersionInfo[];
  restores: RestoreRecord[];
}

async function readArchive(tx: IDBTransaction): Promise<ArchiveStore> {
  const [resources, events, versions, restores] = await Promise.all([
    result<StoredResource[]>(tx.objectStore("resources").getAll()),
    result<StoredEvent[]>(tx.objectStore("events").getAll()),
    result<VersionInfo[]>(tx.objectStore("versions").getAll()),
    result<RestoreRecord[]>(tx.objectStore("restores").getAll()),
  ]);
  return { resources, events, versions, restores };
}

export function archiveStats(): Promise<ArchiveStats> {
  return transaction(ALL, "readonly", async (tx) => {
    const store = await readArchive(tx);
    return summarizeArchive({ resources: 0, events: 0, versions: 0, restores: 0 },
      store.resources, store.events, store.versions, store.restores).stats;
  });
}

export function deleteResources(resourceIds: string[]): Promise<ArchiveOutcome> {
  return transaction(ALL, "readwrite", async (tx) => {
    const store = await readArchive(tx);
    const plan = planArchiveDeletion(store.resources, store.events, store.versions, store.restores, resourceIds);
    const resources = tx.objectStore("resources");
    const events = tx.objectStore("events");
    const versions = tx.objectStore("versions");
    const bytes = tx.objectStore("bytes");
    const restores = tx.objectStore("restores");
    for (const key of plan.resourceKeys) await result(resources.delete(key));
    for (const key of plan.eventKeys) await result(events.delete(key));
    for (const id of plan.versionIds) {
      await result(bytes.delete(id));
      await result(versions.delete(id));
    }
    for (const id of plan.restoreIds) await result(restores.delete(id));
    const gone = {
      resourceKeys: new Set(plan.resourceKeys), eventKeys: new Set(plan.eventKeys),
      versionIds: new Set(plan.versionIds), restoreIds: new Set(plan.restoreIds),
    };
    return summarizeArchive(
      { resources: plan.resourceKeys.length, events: plan.eventKeys.length, versions: plan.versionIds.length, restores: plan.restoreIds.length },
      store.resources.filter((row) => !gone.resourceKeys.has(row.identityKey)),
      store.events.filter((row) => !gone.eventKeys.has(row.identityKey)),
      store.versions.filter((row) => !gone.versionIds.has(row.id)),
      store.restores.filter((row) => !gone.restoreIds.has(row.id)),
    );
  });
}

export function cleanupOrphans(): Promise<ArchiveOutcome> {
  return transaction(ALL, "readwrite", async (tx) => {
    const store = await readArchive(tx);
    const plan = planOrphanCleanup(store.resources, store.events, store.versions, store.restores);
    const events = tx.objectStore("events");
    const versions = tx.objectStore("versions");
    const bytes = tx.objectStore("bytes");
    const restores = tx.objectStore("restores");
    for (const key of plan.eventKeys) await result(events.delete(key));
    for (const id of plan.versionIds) {
      await result(bytes.delete(id));
      await result(versions.delete(id));
    }
    for (const id of plan.restoreIds) await result(restores.delete(id));
    const gone = { eventKeys: new Set(plan.eventKeys), versionIds: new Set(plan.versionIds), restoreIds: new Set(plan.restoreIds) };
    return summarizeArchive(
      { resources: 0, events: plan.eventKeys.length, versions: plan.versionIds.length, restores: plan.restoreIds.length },
      store.resources,
      store.events.filter((row) => !gone.eventKeys.has(row.identityKey)),
      store.versions.filter((row) => !gone.versionIds.has(row.id)),
      store.restores.filter((row) => !gone.restoreIds.has(row.id)),
    );
  });
}

export function commitFetch(
  resource: StoredResource, original: OriginalVersion, meta: { finalUrl: string; mediaType?: string; declaredLength?: number }, now: string,
): Promise<FetchResourceResult> {
  return transaction(ALL, "readwrite", async (tx) => {
    const stored = await findResource(tx, resource.id);
    if (!stored) throw new Error("MISSING_RESOURCE");
    const versionId = `org_${digestId(JSON.stringify([stored.id, original.captureKind, original.sha256]))}`;
    const versionStore = tx.objectStore("versions");
    const existing = await result<VersionInfo | undefined>(versionStore.get(versionId));
    const version: VersionInfo = { ...original, id: versionId };
    if (!existing) tx.objectStore("bytes").add({ id: versionId, data: original.data });
    versionStore.put(existing ? { ...existing, lastSeen: now } : version);
    const diagnostics = stored.diagnosticCodes?.filter((code) => code !== "CROSS_ORIGIN_NOT_FETCHED");
    const contentChanged = stored.currentVersionId && stored.sha256 && stored.sha256 !== version.sha256;
    const updated: StoredResource = {
      ...stored,
      currentVersionId: versionId, sha256: version.sha256, size: version.size,
      contentAccess: "read", contentType: "text/calendar", fetchedAt: now,
      finalUrl: meta.finalUrl, mediaType: meta.mediaType, declaredLength: meta.declaredLength,
      ...(contentChanged ? { contentChangedAt: now } : {}),
    };
    delete updated.lastFailure;
    if (diagnostics?.length) updated.diagnosticCodes = diagnostics;
    else delete updated.diagnosticCodes;
    tx.objectStore("resources").put(updated);
    return { resourceId: stored.id, fetched: true, sha256: version.sha256, size: version.size, finalUrl: meta.finalUrl };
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
