import type {
  CandidateRecord, ContentAccess, EvidenceItem, OriginalVersion, ResourceRecord,
  ScanPayload, StoredEvent, StoredResource, TimeValue,
} from "../shared/types.js";
import { digestId } from "../detectors/ids.js";
import { isSensitiveUrl, sanitizeMetadata } from "../shared/url.js";

export interface StoredCollection {
  resources: StoredResource[];
  events: StoredEvent[];
}

export interface MergeResult {
  collection: StoredCollection;
  resourceIdMap: Map<string, string>;
  addedEvents: number;
  updatedEvents: number;
  conflicts: number;
  addedResources: number;
}

const ACCESS_RANK: Record<ContentAccess, number> = {
  parsed: 5, read: 4, "awaiting-permission": 3, "not-read": 2, inaccessible: 1, error: 0,
};

export function resourceIdentityKey(resource: ResourceRecord): string {
  if (resource.sourceUrl && !resource.sensitiveUrl && !isSensitiveUrl(resource.sourceUrl)) {
    return digestId(JSON.stringify(["url", resource.sourceUrl]));
  }
  // Detector IDs bind to content or unredacted source, before any URL projection.
  return digestId(JSON.stringify([resource.detectionMethod, resource.id]));
}

function timeTuple(time?: TimeValue) {
  return time && [time.kind, time.value, time.timezone, time.offset];
}

export function candidateFingerprint(candidate: CandidateRecord): string {
  const fields = Object.entries(candidate.fields ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return digestId(JSON.stringify([
    candidate.uid, candidate.recurrenceId, candidate.title, timeTuple(candidate.start), timeTuple(candidate.end),
    candidate.timeSemantics, candidate.status, fields,
  ]));
}

export function eventIdentityKey(candidate: CandidateRecord, resource?: ResourceRecord, fingerprint?: string): string {
  const scope = resource ? "res_" + resourceIdentityKey(resource) : candidate.resourceId;
  const identity = candidate.uid === "[redacted]" || !candidate.uid && candidate.warnings.some((warning) => warning.startsWith("redacted-"))
    ? ["redacted", candidate.id]
    : candidate.uid?.trim()
    ? ["uid", candidate.uid, candidate.recurrenceId]
    : ["body", fingerprint ?? candidateFingerprint(candidate)];
  return digestId(JSON.stringify([scope, ...identity]));
}

function union(first: string[] = [], second: string[] = []): string[] {
  return [...new Set([...first, ...second])];
}

function mergeResource(
  previous: StoredResource | undefined, next: ResourceRecord,
  coverage: ScanPayload["coverage"][number], identityKey: string, now: string,
): StoredResource {
  const id = previous?.id ?? `res_${identityKey}`;
  const coverageId = `cov_${identityKey}`;
  const keepPrior = previous && ACCESS_RANK[previous.contentAccess] > ACCESS_RANK[next.contentAccess];
  const webcal = next.detectionMethod === "webcal-link";
  return {
    ...previous, ...next,
    id, identityKey, coverageId,
    ...(isSensitiveUrl(next.sourceUrl) ? { sensitiveUrl: true } : {}),
    contentAccess: keepPrior ? previous.contentAccess : next.contentAccess,
    ...(webcal ? { webcalState: previous?.webcalState ?? "discovered" } : {}),
    sources: union(previous?.sources, [next.pageUrl]),
    firstSeen: previous?.firstSeen ?? now, lastSeen: now,
    diagnosticCodes: union(previous?.diagnosticCodes, next.diagnosticCodes),
    warnings: union(previous?.warnings, next.warnings),
    coverageRecord: keepPrior && previous.coverageRecord
      ? previous.coverageRecord : { ...coverage, id: coverageId, resourceId: id },
  };
}

function remapEvent(
  candidate: CandidateRecord, evidence: EvidenceItem, resourceId: string,
  identityKey: string, fingerprint: string, group: string,
  payload: ScanPayload, now: string, conflict: boolean,
): StoredEvent {
  const hash = digestId(JSON.stringify([group, fingerprint]));
  const id = `evt_${hash}`;
  const evidenceId = `evd_${hash}`;
  return {
    ...candidate, id, resourceId, evidenceId, identityKey, fingerprint, conflict,
    ...(conflict ? { conflictGroup: group } : {}),
    sources: [payload.pageUrl], pageTitle: payload.pageTitle,
    firstSeen: now, lastSeen: now,
    evidenceItem: { ...evidence, id: evidenceId, resourceId, candidateId: id },
  };
}

/** Unchanged rows keep their references so the commit only writes touched records. */
export function mergeScan(input: ScanPayload, previous: StoredCollection, now: string): MergeResult {
  const payload = sanitizeMetadata(input);
  const resources = new Map(previous.resources.map((item) => [item.identityKey, item]));
  const events = new Map(previous.events.map((item) => [item.identityKey, item]));
  const coverage = new Map(payload.coverage.map((item) => [item.id, item]));
  const evidence = new Map(payload.evidence.map((item) => [item.id, item]));
  const resourceIdMap = new Map<string, string>();
  const seen = new Set<string>();
  if (coverage.size !== payload.coverage.length || evidence.size !== payload.evidence.length) {
    throw new Error("DUPLICATE_SCAN_REFERENCE");
  }
  for (const item of payload.resources) {
    const observed = coverage.get(item.coverageId);
    if (!observed || observed.resourceId !== item.id || resourceIdMap.has(item.id)) {
      throw new Error("INVALID_RESOURCE_REFERENCE");
    }
    const key = resourceIdentityKey(item);
    const stored = mergeResource(resources.get(key), item, observed, key, now);
    resources.set(key, stored);
    resourceIdMap.set(item.id, stored.id);
  }
  let updatedEvents = 0;
  let conflicts = 0;
  const occurrences = new Map<string, number>();
  for (const candidate of payload.candidates) {
    const resourceId = resourceIdMap.get(candidate.resourceId);
    const item = evidence.get(candidate.evidenceId);
    if (!resourceId || !item || item.resourceId !== candidate.resourceId || item.candidateId !== candidate.id || seen.has(candidate.id)) {
      throw new Error("INVALID_CANDIDATE_REFERENCE");
    }
    seen.add(candidate.id);
    const mapped = { ...candidate, resourceId };
    const fingerprint = candidateFingerprint(candidate);
    let group = eventIdentityKey(mapped, undefined, fingerprint);
    if (!candidate.uid) {
      const occurrence = occurrences.get(group) ?? 0;
      occurrences.set(group, occurrence + 1);
      if (occurrence) group = digestId(JSON.stringify([group, occurrence]));
    }
    const first = events.get(group);
    const key = !first || first.fingerprint === fingerprint ? group : `${group}#${fingerprint}`;
    const existing = events.get(key);
    if (existing) {
      events.set(key, {
        ...existing, lastSeen: now, sources: union(existing.sources, [payload.pageUrl]),
        warnings: union(existing.warnings, candidate.warnings),
      });
      updatedEvents++;
      continue;
    }
    if (first) {
      events.set(group, { ...first, conflict: true, conflictGroup: group });
      conflicts++;
    }
    events.set(key, remapEvent(candidate, item, resourceId, key, fingerprint, group, payload, now, Boolean(first)));
  }
  return {
    collection: { resources: [...resources.values()], events: [...events.values()] },
    resourceIdMap, conflicts, updatedEvents,
    addedEvents: events.size - previous.events.length,
    addedResources: resources.size - previous.resources.length,
  };
}

export function remapOriginals(versions: OriginalVersion[], merged: MergeResult): OriginalVersion[] {
  const resources = new Map(merged.collection.resources.map((resource) => [resource.id, resource]));
  return versions.map((version) => {
    const resourceId = merged.resourceIdMap.get(version.resourceId);
    const resource = resourceId ? resources.get(resourceId) : undefined;
    if (!resource || !resourceId) throw new Error("INVALID_ORIGINAL_REFERENCE");
    const id = `org_${digestId(JSON.stringify([resourceId, version.captureKind, version.sha256]))}`;
    resource.currentVersionId = id;
    resource.sha256 = version.sha256;
    resource.size = version.size;
    return { ...version, id, resourceId, source: resource.sourceUrl ?? resource.pageUrl };
  });
}
