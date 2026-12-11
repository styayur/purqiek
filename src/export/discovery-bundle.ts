import type {
  BundleWarning,
  CandidateRecord,
  DiscoveryBundle,
  EvidenceItem,
  EvidenceSourceKind,
  OriginalRecord,
  ResourceRecord,
  StoredEvent,
  StoredResource,
} from "../shared/types.js";
import { DETECTOR_NAME, DISCOVERY_SCHEMA, VERSION } from "../shared/version.js";

export interface BundleBuildInput {
  resources: StoredResource[];
  events: StoredEvent[];
  originals: OriginalRecord[];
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
  if (event.uid) record.uid = event.uid;
  if (event.recurrenceId) record.recurrenceId = event.recurrenceId;
  if (event.title) record.title = event.title;
  if (event.start) record.start = { ...event.start };
  if (event.end) record.end = { ...event.end };
  return record;
}

function evidenceSourceFor(resource: ResourceRecord | undefined): EvidenceSourceKind {
  switch (resource?.detectionMethod) {
    case "json-ld":
      return "json-ld";
    case "microdata":
      return "microdata";
    case "microformats":
      return "microformats";
    case "embedded-ical":
      return "embedded-ical";
    case "link":
    case "alternate-link":
    case "webcal-link":
      return "link";
    default:
      return "dom";
  }
}

/** Serializes the stored collection as a purqiek-discovery/1 bundle. Only observable data is
 * written: no inferred events, and no credential-bearing URLs (they were sanitized at detection). */
export function buildDiscoveryBundle(input: BundleBuildInput): DiscoveryBundle {
  const resources = input.resources.map(stripResource);
  const resourceById = new Map(input.resources.map((resource) => [resource.id, resource]));
  const resourceIds = new Set(resources.map((resource) => resource.id));
  const eventCandidates = input.events.filter((event) => resourceIds.has(event.resourceId)).map(stripCandidate);
  const evidenceById = new Map<string, EvidenceItem>();
  for (const event of input.events) {
    if (evidenceById.has(event.evidenceId)) continue;
    if (event.evidenceItem) {
      evidenceById.set(event.evidenceId, { ...event.evidenceItem });
      continue;
    }
    const resource = resourceById.get(event.resourceId);
    const fallback: EvidenceItem = {
      id: event.evidenceId,
      resourceId: event.resourceId,
      candidateId: event.id,
      sourceKind: evidenceSourceFor(resource),
      pageUrl: resource?.pageUrl ?? "",
    };
    evidenceById.set(event.evidenceId, fallback);
  }
  const evidence = [...evidenceById.values()];
  const originals = input.originals.filter((original) => resourceIds.has(original.resourceId));

  const warnings: BundleWarning[] = [];
  for (const resource of input.resources) {
    for (const warning of resource.warnings ?? []) {
      warnings.push({ code: `RESOURCE_${warning.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`, message: warning, resourceId: resource.id });
    }
    if (resource.sensitiveUrl) {
      warnings.push({ code: "SENSITIVE_URL_REDACTED", message: "A resource URL contained credential-like values; it was redacted.", resourceId: resource.id });
    }
  }
  const conflicted = eventCandidates.filter((candidate) => input.events.find((event) => event.id === candidate.id)?.conflict);
  if (conflicted.length > 0) {
    warnings.push({
      code: "CANDIDATE_CONFLICTS",
      message: `${conflicted.length} candidate(s) share identity with different content; all versions are preserved.`,
    });
  }

  return {
    schema: DISCOVERY_SCHEMA as DiscoveryBundle["schema"],
    generator: { name: DETECTOR_NAME, version: VERSION },
    createdAt: input.createdAt,
    resources,
    eventCandidates,
    evidence,
    coverage: input.resources.flatMap((resource) => (resource.coverageRecord ? [{ ...resource.coverageRecord }] : [])),
    originals: originals.map((original) => ({ ...original })),
    warnings,
  };
}
