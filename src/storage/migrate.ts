import { digestId } from "../detectors/ids.js";
import type { OriginalRecord, StoredEvent, StoredResource, VersionInfo } from "../shared/types.js";
import { isSensitiveUrl, sanitizeMetadata } from "../shared/url.js";
import { candidateFingerprint, eventIdentityKey, resourceIdentityKey } from "./merge.js";

export function migrateV1(transaction: IDBTransaction): void {
  const resources = transaction.objectStore("resources");
  const events = transaction.objectStore("events");
  const meta = transaction.objectStore("meta");
  const originals = transaction.objectStore("originals");
  const rows = resources.getAll() as IDBRequest<StoredResource[]>;
  rows.onsuccess = () => {
    const byOldId = new Map<string, StoredResource | null>();
    const identities = new Set<string>();
    resources.clear();
    for (const old of rows.result) {
      const record = sanitizeMetadata(old);
      if (isSensitiveUrl(old.sourceUrl)) record.sensitiveUrl = true;
      const identity = resourceIdentityKey(record);
      record.identityKey = identities.has(identity) ? digestId(old.identityKey) : identity;
      identities.add(record.identityKey);
      record.id = "res_" + record.identityKey;
      record.coverageId = "cov_" + record.identityKey;
      record.coverageRecord = {
        scope: "unknown", basis: "No coverage retained in legacy archive",
        ...record.coverageRecord, id: record.coverageId, resourceId: record.id,
      };
      byOldId.set(old.id, byOldId.has(old.id) ? null : record);
      resources.put(record);
    }
    const oldEvents = events.getAll() as IDBRequest<StoredEvent[]>;
    oldEvents.onsuccess = () => {
      events.clear();
      const seen = new Set<string>();
      for (const old of oldEvents.result) {
        const record = sanitizeMetadata(old);
        const resource = byOldId.get(old.resourceId);
        if (!resource || !record.evidenceItem) {
          // An old ordinal ID can point to more than one resource. Keep the
          // event recoverable locally, without guessing a link in the bundle.
          transaction.objectStore("unlinked").put({ ...record, identityKey: digestId(old.identityKey) });
          continue;
        }
        record.resourceId = resource.id;
        const group = eventIdentityKey(record);
        record.fingerprint = candidateFingerprint(record);
        const hash = digestId(JSON.stringify([group, record.fingerprint]));
        let key = seen.has(group) ? group + "#" + record.fingerprint : group;
        if (seen.has(key)) key += "#" + digestId(old.identityKey);
        seen.add(key);
        record.identityKey = key;
        if (record.conflict) record.conflictGroup = group;
        record.id = "evt_" + (key.split("#").length > 2 ? digestId(key) : hash);
        record.evidenceId = "evd_" + record.id.slice(4);
        record.evidenceItem = {
          ...record.evidenceItem, id: record.evidenceId, candidateId: record.id, resourceId: record.resourceId,
        };
        events.put(record);
      }
    };
    const cursor = originals.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) {
        transaction.db.deleteObjectStore("originals");
        return;
      }
      const old = row.value as OriginalRecord;
      const resource = byOldId.get(old.resourceId);
      const resourceId = resource?.id ?? old.resourceId;
      const captureKind = !resource ? "legacy-unknown" : resource.detectionMethod === "embedded-ical" ? "dom-text" : "http-response";
      const id = "org_" + digestId(JSON.stringify([resourceId, captureKind, old.sha256]));
      const info: VersionInfo = {
        id, resourceId, captureKind, sha256: old.sha256, size: old.size, encoding: old.encoding,
        contentType: old.contentType, source: resource?.sourceUrl ?? resource?.pageUrl ?? "",
        ...(resource?.fetchedAt ? { capturedAt: resource.fetchedAt, firstSeen: resource.fetchedAt, lastSeen: resource.fetchedAt } : {}),
      };
      transaction.objectStore("versions").put(info);
      transaction.objectStore("bytes").put({ id, data: old.data });
      if (resource) resources.put({ ...resource, currentVersionId: id, sha256: info.sha256, size: info.size });
      row.continue();
    };
  };
  const last = meta.get("lastScan");
  last.onsuccess = () => {
    if (last.result) meta.put({ key: "lastScan", value: sanitizeMetadata(last.result.value) });
  };
}
