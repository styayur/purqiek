export type TimeSemantics = "date" | "floating" | "zoned" | "utc" | "offset" | "unknown";
export type TimeKind = "date" | "date-time" | "unknown";
export type CandidateStatus = "confirmed" | "incomplete" | "ambiguous" | "cancelled" | "postponed" | "rescheduled" | "unknown";
export type ResourceType = "calendar-file" | "calendar-feed" | "embedded-calendar" | "structured-event-collection";
export type DetectionMethod = "link" | "alternate-link" | "webcal-link" | "embedded-ical" | "json-ld" | "microdata" | "microformats";
export type SourceKind = "url" | "inline" | "page";
export type ContentAccess = "not-read" | "awaiting-permission" | "read" | "parsed" | "inaccessible" | "error";
export type CoverageScope = "complete" | "partial" | "viewport-only" | "date-window" | "unknown";
export type EvidenceSourceKind = "json-ld" | "microdata" | "microformats" | "link" | "embedded-ical" | "dom";

export interface TimeValue {
  kind: TimeKind;
  value: string;
  timezone?: string;
  offset?: string;
}

export interface ResourceRecord {
  id: string;
  resourceType: ResourceType;
  detectionMethod: DetectionMethod;
  title?: string;
  sourceUrl?: string;
  sourceKind: SourceKind;
  pageUrl: string;
  contentAccess: ContentAccess;
  sensitiveUrl?: boolean;
  sha256?: string;
  size?: number;
  coverageId: string;
  diagnosticCodes?: string[];
  warnings?: string[];
  contentType?: string;
  fetchedAt?: string;
}

export interface CandidateRecord {
  fields?: Record<string, string | string[]>;
  id: string;
  resourceId: string;
  uid?: string;
  recurrenceId?: string;
  title?: string;
  start?: TimeValue;
  end?: TimeValue;
  timeSemantics: TimeSemantics;
  evidenceId: string;
  detector: { name: string; version: string };
  status: CandidateStatus;
  warnings: string[];
}

export interface EvidenceItem {
  id: string;
  resourceId: string;
  candidateId?: string;
  sourceKind: EvidenceSourceKind;
  pageUrl: string;
  jsonPath?: string;
  selector?: string;
  textSnippet?: string;
}

export interface CoverageRecord {
  id: string;
  resourceId: string;
  scope: CoverageScope;
  basis: string;
}

export interface OriginalRecord {
  id: string;
  resourceId: string;
  contentType: "text/calendar";
  sha256: string;
  encoding: "base64";
  data: string;
  size: number;
}

export interface OriginalVersion extends OriginalRecord {
  captureKind: "http-response" | "dom-text" | "legacy-unknown";
  source: string;
  capturedAt?: string;
  firstSeen?: string;
  lastSeen?: string;
}

export type VersionInfo = Omit<OriginalVersion, "data">;

export interface BundleWarning {
  code: string;
  message: string;
  resourceId?: string;
}

export interface DiscoveryBundle {
  schema: "purqiek-discovery/1";
  generator: { name: string; version: string };
  createdAt: string;
  resources: ResourceRecord[];
  eventCandidates: CandidateRecord[];
  evidence: EvidenceItem[];
  coverage: CoverageRecord[];
  originals: OriginalVersion[];
  warnings: BundleWarning[];
}

export interface ScanStats {
  anchorsScanned: number;
  elementsScanned: number;
  jsonLdScripts: number;
  jsonLdBroken: number;
  eventsFound: number;
  limitReached: boolean;
}

export interface ScanPayload {
  pageUrl: string;
  pageTitle: string;
  scannedAt: string;
  resources: ResourceRecord[];
  candidates: CandidateRecord[];
  evidence: EvidenceItem[];
  coverage: CoverageRecord[];
  warnings: BundleWarning[];
  stats: ScanStats;
}

export interface FetchFailure {
  code: string;
  httpStatus?: number;
  retryable: boolean;
  at: string;
}

export interface StoredResource extends ResourceRecord {
  currentVersionId?: string;
  identityKey: string;
  sources: string[];
  firstSeen: string;
  lastSeen: string;
  coverageRecord?: CoverageRecord;
  finalUrl?: string;
  mediaType?: string;
  declaredLength?: number;
  lastFailure?: FetchFailure;
  contentChangedAt?: string;
  /** Local-only webcal lifecycle. can-read derives from contentAccess, archived from currentVersionId. */
  webcalState?: "discovered" | "can-open";
}

export interface GrantRecord {
  origin: string;
  grantedAt: string;
}

export interface RestoreRecord {
  id: string;
  resourceId: string;
  fromVersionId?: string;
  toVersionId: string;
  before?: string;
  after: string;
  at: string;
}

export interface StoredEvent extends CandidateRecord {
  identityKey: string;
  fingerprint: string;
  conflict: boolean;
  conflictGroup?: string;
  sources: string[];
  pageTitle?: string;
  evidenceItem?: EvidenceItem;
  firstSeen: string;
  lastSeen: string;
}

export type ExportExclusionCode =
  | "NO_START"
  | "UNSAFE_TIME"
  | "ZONED_WITHOUT_TIMEZONE"
  | "DUPLICATE_UID"
  | "INVALID_TIME";

export interface ExportExclusion {
  id: string;
  code: ExportExclusionCode;
  reason: string;
}

export interface EventExportResult {
  text: string;
  included: string[];
  excluded: ExportExclusion[];
  sha256?: string;
}
