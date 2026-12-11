import type {
  CandidateRecord,
  ContentAccess,
  CoverageRecord,
  ResourceRecord,
  ScanPayload,
  StoredEvent,
  StoredResource,
} from "../shared/types.js";
import { fnv1a } from "../detectors/ids.js";

export interface StoredCollection {
  resources: StoredResource[];
  events: StoredEvent[];
}

const ACCESS_RANK: Record<ContentAccess, number> = {
  parsed: 5,
  read: 4,
  "awaiting-permission": 3,
  "not-read": 2,
  inaccessible: 1,
  error: 0,
};

export function resourceIdentityKey(resource: ResourceRecord): string {
  if (resource.sourceUrl) return `url|${resource.sourceUrl}`;
  return `page|${resource.pageUrl}|${resource.detectionMethod}|${resource.title ?? resource.resourceType}`;
}

export function eventIdentityKey(candidate: CandidateRecord, resource: ResourceRecord | undefined): string {
  const uid = candidate.uid?.trim();
  const recurrence = candidate.recurrenceId?.trim();
  if (uid) return recurrence ? `uid|${uid}|rid|${recurrence}` : `uid|${uid}`;
  const scope = resource ? resourceIdentityKey(resource) : candidate.resourceId;
  return `page|${scope}|${candidate.id}`;
}

export function candidateFingerprint(candidate: CandidateRecord): string {
  return fnv1a(
    [
      candidate.title ?? "",
      candidate.start?.kind ?? "",
      candidate.start?.value ?? "",
      candidate.start?.timezone ?? "",
      candidate.start?.offset ?? "",
      candidate.end?.kind ?? "",
      candidate.end?.value ?? "",
      candidate.timeSemantics,
      candidate.status,
    ].join("\u0001"),
  );
}

function mergeAccess(a: ContentAccess, b: ContentAccess): ContentAccess {
  return ACCESS_RANK[a] >= ACCESS_RANK[b] ? a : b;
}

function mergeResource(previous: StoredResource, next: ResourceRecord, coverage: CoverageRecord | undefined, pageUrl: string, now: string): StoredResource {
  const merged: StoredResource = {
    ...previous,
    contentAccess: mergeAccess(previous.contentAccess, next.contentAccess),
    sources: previous.sources.includes(pageUrl) ? previous.sources : [...previous.sources, pageUrl],
    lastSeen: now,
  };
  if (!merged.title && next.title) merged.title = next.title;
  if (!merged.contentType && next.contentType) merged.contentType = next.contentType;
  if (next.sha256) merged.sha256 = next.sha256;
  if (next.size !== undefined) merged.size = next.size;
  if (next.fetchedAt) merged.fetchedAt = next.fetchedAt;
  if (next.sensitiveUrl) merged.sensitiveUrl = true;
  if (next.diagnosticCodes?.length) {
    merged.diagnosticCodes = [...new Set([...(previous.diagnosticCodes ?? []), ...next.diagnosticCodes])];
  }
  if (next.warnings?.length) {
    merged.warnings = [...new Set([...(previous.warnings ?? []), ...next.warnings])];
  }
  if (coverage) merged.coverageRecord = coverage;
  return merged;
}

function newStoredEvent(
  candidate: CandidateRecord,
  identityKey: string,
  pageUrl: string,
  pageTitle: string,
  now: string,
  evidenceByCandidate: Map<string, ScanPayload["evidence"][number]>,
): StoredEvent {
  const event: StoredEvent = {
    ...candidate,
    identityKey,
    fingerprint: candidateFingerprint(candidate),
    conflict: false,
    sources: [pageUrl],
    pageTitle,
    firstSeen: now,
    lastSeen: now,
  };
  const evidence = evidenceByCandidate.get(candidate.id);
  if (evidence) event.evidenceItem = { ...evidence };
  return event;
}

export interface MergeResult {
  collection: StoredCollection;
  addedEvents: number;
  updatedEvents: number;
  conflicts: number;
  addedResources: number;
}

/** Merges one page scan into the stored collection. Same identity + same content updates
 * timestamps; same identity with different content is preserved as a conflict, never dropped. */
export function mergeScan(payload: ScanPayload, previous: StoredCollection, now: string): MergeResult {
  const resources = previous.resources.map((resource) => ({ ...resource, sources: [...resource.sources] }));
  const events = previous.events.map((event) => ({ ...event, sources: [...event.sources], warnings: [...event.warnings] }));
  const resourceById = new Map<string, ResourceRecord>();
  const coverageByResource = new Map<string, CoverageRecord>();
  for (const coverage of payload.coverage) coverageByResource.set(coverage.resourceId, coverage);
  const evidenceByCandidate = new Map<string, ScanPayload["evidence"][number]>();
  for (const evidence of payload.evidence) {
    if (evidence.candidateId) evidenceByCandidate.set(evidence.candidateId, evidence);
  }

  const byIdentity = new Map(resources.map((resource) => [resource.identityKey, resource]));
  let addedResources = 0;
  for (const resource of payload.resources) {
    const identity = resourceIdentityKey(resource);
    resourceById.set(resource.id, resource);
    const existing = byIdentity.get(identity);
    const coverage = coverageByResource.get(resource.id);
    if (existing) {
      const index = resources.indexOf(existing);
      const merged = mergeResource(existing, resource, coverage, payload.pageUrl, now);
      resources[index] = merged;
      byIdentity.set(identity, merged);
    } else {
      const stored: StoredResource = {
        ...resource,
        identityKey: identity,
        sources: [payload.pageUrl],
        firstSeen: now,
        lastSeen: now,
      };
      if (coverage) stored.coverageRecord = coverage;
      resources.push(stored);
      byIdentity.set(identity, stored);
      addedResources += 1;
    }
  }

  const eventsByIdentity = new Map(events.map((event) => [event.identityKey, event]));
  let addedEvents = 0;
  let updatedEvents = 0;
  let conflicts = 0;
  for (const candidate of payload.candidates) {
    const resource = resourceById.get(candidate.resourceId);
    const baseIdentity = eventIdentityKey(candidate, resource);
    const fingerprint = candidateFingerprint(candidate);
    const exact = events.find((event) => event.identityKey === baseIdentity || (event.conflictGroup === baseIdentity && event.identityKey.startsWith(`${baseIdentity}#`)));
    const sameContent = exact && exact.fingerprint === fingerprint ? exact : undefined;
    if (sameContent) {
      sameContent.lastSeen = now;
      if (!sameContent.sources.includes(payload.pageUrl)) sameContent.sources.push(payload.pageUrl);
      for (const warning of candidate.warnings) if (!sameContent.warnings.includes(warning)) sameContent.warnings.push(warning);
      updatedEvents += 1;
      continue;
    }
    const variant = events.find(
      (event) => event.conflictGroup === baseIdentity && event.identityKey.startsWith(`${baseIdentity}#`) && event.fingerprint === fingerprint,
    );
    if (variant) {
      variant.lastSeen = now;
      if (!variant.sources.includes(payload.pageUrl)) variant.sources.push(payload.pageUrl);
      updatedEvents += 1;
      continue;
    }
    const hasCanonical = eventsByIdentity.has(baseIdentity);
    let identityKey = baseIdentity;
    if (hasCanonical) {
      const canonical = eventsByIdentity.get(baseIdentity)!;
      canonical.conflict = true;
      canonical.conflictGroup = baseIdentity;
      let attempt = conflicts + 1;
      while (events.some((event) => event.identityKey === `${baseIdentity}#c${attempt}`)) attempt += 1;
      identityKey = `${baseIdentity}#c${attempt}`;
      conflicts += 1;
    }
    const stored = newStoredEvent(candidate, identityKey, payload.pageUrl, payload.pageTitle, now, evidenceByCandidate);
    if (hasCanonical) {
      stored.conflict = true;
      stored.conflictGroup = baseIdentity;
    }
    events.push(stored);
    eventsByIdentity.set(identityKey, stored);
    addedEvents += 1;
  }

  return { collection: { resources, events }, addedEvents, updatedEvents, conflicts, addedResources };
}
