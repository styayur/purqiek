import { base64ToBytes, bytesToBase64, sha256Hex } from "../shared/bytes.js";
import { sanitizeMetadata, sanitizeUrl } from "../shared/url.js";
import type {
  BundleWarning,
  CandidateRecord,
  DiscoveryBundle,
  OriginalRecord,
  OriginalVersion,
  ResourceRecord,
  StoredEvent,
  StoredResource,
} from "../shared/types.js";
import { DETECTOR_NAME, DISCOVERY_SCHEMA, VERSION } from "../shared/version.js";

export interface BundleBuildInput {
  resources: StoredResource[];
  events: StoredEvent[];
  originals: OriginalVersion[];
  createdAt: string;
}

function stripResource(resource: StoredResource): ResourceRecord {
  const record: ResourceRecord = {
    id: resource.id,
    resourceType: resource.resourceType,
    detectionMethod: resource.detectionMethod,
    sourceKind: resource.sourceKind,
    pageUrl: resource.pageUrl,
    contentAccess: resource.contentAccess,
    coverageId: resource.coverageId,
  };
  if (resource.title) record.title = resource.title;
  if (resource.sourceUrl) record.sourceUrl = resource.sourceUrl;
  if (resource.sensitiveUrl) record.sensitiveUrl = resource.sensitiveUrl;
  if (resource.sha256) record.sha256 = resource.sha256;
  if (resource.size !== undefined) record.size = resource.size;
  if (resource.diagnosticCodes?.length) record.diagnosticCodes = [...resource.diagnosticCodes];
  if (resource.warnings?.length) record.warnings = [...resource.warnings];
  if (resource.contentType) record.contentType = resource.contentType;
  if (resource.fetchedAt) record.fetchedAt = resource.fetchedAt;
  return record;
}

function stripCandidate(event: StoredEvent): CandidateRecord {
  const record: CandidateRecord = {
    id: event.id,
    resourceId: event.resourceId,
    timeSemantics: event.timeSemantics,
    evidenceId: event.evidenceId,
    detector: { name: event.detector.name, version: event.detector.version },
    status: event.status,
    warnings: [...event.warnings],
  };
  if (event.fields) record.fields = event.fields;
  if (event.uid) record.uid = event.uid;
  if (event.recurrenceId) record.recurrenceId = event.recurrenceId;
  if (event.title) record.title = event.title;
  if (event.start) record.start = { ...event.start };
  if (event.end) record.end = { ...event.end };
  return record;
}

export async function verifyOriginal(original: OriginalRecord): Promise<void> {
  if (original.contentType !== "text/calendar" || original.encoding !== "base64" ||
      original.data.length > 8_000_000 || original.size > 6_000_000 || !/^[0-9a-f]{64}$/.test(original.sha256)) {
    throw new Error("INVALID_ARCHIVE_METADATA");
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(original.data);
  } catch {
    throw new Error("INVALID_ARCHIVE_ENCODING");
  }
  if (bytesToBase64(bytes) !== original.data || bytes.length !== original.size || await sha256Hex(bytes) !== original.sha256) {
    throw new Error("INVALID_ARCHIVE_DIGEST");
  }
}

function indexById<T extends { id: string }>(items: T[], limit: number): Map<string, T> {
  if (items.length > limit) throw new Error("BUNDLE_RECORD_LIMIT");
  const index = new Map<string, T>();
  for (const item of items) {
    if (!/^[a-z]+_[a-f0-9]{8,64}$/.test(item.id) || index.has(item.id)) throw new Error("INVALID_BUNDLE_ID");
    index.set(item.id, item);
  }
  return index;
}

/** The pure metadata projection expects previously verified original bytes. */
export function buildDiscoveryBundle(input: BundleBuildInput): DiscoveryBundle {
  const resources = sanitizeMetadata(input.resources.map(stripResource));
  const eventCandidates = sanitizeMetadata(input.events.map(stripCandidate));
  const resourceById = indexById(resources, 1000);
  indexById(eventCandidates, 10000);
  const coverage = input.resources.map((resource) => {
    const item = resource.coverageRecord;
    if (!item || item.id !== resource.coverageId || item.resourceId !== resource.id) throw new Error("INVALID_COVERAGE_REFERENCE");
    return sanitizeMetadata(item);
  });
  indexById(coverage, 1000);
  const evidence = input.events.map((event) => {
    const item = event.evidenceItem;
    if (!item || item.id !== event.evidenceId || item.candidateId !== event.id || item.resourceId !== event.resourceId ||
        !resourceById.has(event.resourceId)) throw new Error("INVALID_EVIDENCE_REFERENCE");
    return sanitizeMetadata(item);
  });
  indexById(evidence, 10000);
  indexById(input.originals, 100);
  const originals = input.originals.map(({ id, resourceId, contentType, sha256, encoding, data, size, ...extra }) => {
    const resource = resourceById.get(resourceId);
    if (!resource || (resource.sha256 && resource.sha256 !== sha256) || (resource.size !== undefined && resource.size !== size)) {
      throw new Error("INVALID_ARCHIVE_REFERENCE");
    }
    return { ...sanitizeMetadata(extra), id, resourceId, contentType, sha256, encoding, data, size };
  });

  const warnings: BundleWarning[] = [];
  for (const resource of resources) {
    if (resource.warnings?.length || resource.diagnosticCodes?.length) {
      warnings.push({ code: "RESOURCE_DIAGNOSTICS", message: "Review this resource's warnings and diagnostic codes.", resourceId: resource.id });
    }
    if (resource.sensitiveUrl || sanitizeUrl(resource.sourceUrl)?.sensitive) {
      warnings.push({ code: "SENSITIVE_URL_REDACTED", message: "A sensitive resource URL was redacted.", resourceId: resource.id });
    }
  }
  const conflicts = input.events.filter((event) => event.conflict).length;
  if (conflicts) {
    warnings.push({
      code: "CANDIDATE_CONFLICTS",
      message: conflicts + " candidate(s) share identity with different content. All versions are preserved.",
    });
  }
  if (warnings.length > 1000) throw new Error("BUNDLE_RECORD_LIMIT");
  return {
    schema: DISCOVERY_SCHEMA,
    generator: { name: DETECTOR_NAME, version: VERSION },
    createdAt: input.createdAt,
    resources, eventCandidates, evidence, coverage, originals, warnings,
  };
}

export async function verifiedBundle(input: BundleBuildInput): Promise<DiscoveryBundle> {
  for (const original of input.originals) await verifyOriginal(original);
  return buildDiscoveryBundle(input);
}
