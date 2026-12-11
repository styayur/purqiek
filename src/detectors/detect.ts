import type {
  BundleWarning,
  CandidateRecord,
  CandidateStatus,
  CoverageScope,
  DetectionMethod,
  EvidenceItem,
  EvidenceSourceKind,
  ResourceRecord,
  ResourceType,
  ScanPayload,
  ScanStats,
  TimeSemantics,
  TimeValue,
} from "../shared/types.js";
import { DETECTOR_NAME, VERSION } from "../shared/version.js";
import { sanitizeUrl } from "../shared/url.js";
import { parseIcsEvents } from "./embedded-ical.js";
import { idFactory } from "./ids.js";

export interface DetectContext {
  pageUrl: string;
  pageTitle: string;
  scannedAt: string;
}

export interface EmbeddedOriginal {
  resourceId: string;
  text: string;
}

export interface DetectionResult {
  payload: ScanPayload;
  embedded: EmbeddedOriginal[];
}

const MAX_RESOURCES = 200;
const MAX_CANDIDATES = 500;
const MAX_SNIPPET = 280;

interface ResourceSeed {
  resourceType: ResourceType;
  detectionMethod: DetectionMethod;
  title?: string;
  sourceUrl?: string;
  sensitiveUrl?: boolean;
  coverageScope: CoverageScope;
  coverageBasis: string;
  contentAccess: "not-read" | "parsed";
  contentType?: string;
}

class Collector {
  readonly resources: ResourceRecord[] = [];
  readonly candidates: CandidateRecord[] = [];
  readonly evidence: EvidenceItem[] = [];
  readonly coverage: ScanPayload["coverage"] = [];
  readonly warnings: BundleWarning[] = [];
  readonly embedded: EmbeddedOriginal[] = [];
  readonly stats: ScanStats = {
    anchorsScanned: 0,
    elementsScanned: 0,
    jsonLdScripts: 0,
    jsonLdBroken: 0,
    eventsFound: 0,
    limitReached: false,
  };

  private readonly nextResourceId = idFactory("res");
  private readonly nextCandidateId = idFactory("evt");
  private readonly nextEvidenceId = idFactory("evd");
  private readonly nextCoverageId = idFactory("cov");

  constructor(readonly context: DetectContext) {}

  addResource(seed: ResourceSeed): ResourceRecord {
    const id = this.nextResourceId(`${seed.detectionMethod}|${seed.sourceUrl ?? ""}|${seed.title ?? ""}|${this.resources.length}`);
    const coverageId = this.nextCoverageId(id);
    const resource: ResourceRecord = {
      id,
      resourceType: seed.resourceType,
      detectionMethod: seed.detectionMethod,
      sourceKind: seed.sourceUrl ? "url" : "page",
      pageUrl: this.context.pageUrl,
      contentAccess: seed.contentAccess,
      coverageId,
    };
    if (seed.title) resource.title = seed.title.slice(0, 160);
    if (seed.sourceUrl) resource.sourceUrl = seed.sourceUrl;
    if (seed.sensitiveUrl) resource.sensitiveUrl = true;
    if (seed.contentType) resource.contentType = seed.contentType;
    this.resources.push(resource);
    this.coverage.push({ id: coverageId, resourceId: id, scope: seed.coverageScope, basis: seed.coverageBasis });
    if (this.resources.length >= MAX_RESOURCES) this.stats.limitReached = true;
    return resource;
  }

  addCandidate(
    resource: ResourceRecord,
    fields: {
      uid?: string;
      recurrenceId?: string;
      title?: string;
      start?: TimeValue;
      timeSemantics: TimeSemantics;
      status: CandidateStatus;
      warnings?: string[];
    },
    evidence: { sourceKind: EvidenceSourceKind; selector?: string; jsonPath?: string; textSnippet?: string },
  ): CandidateRecord {
    const evidenceId = this.nextEvidenceId(`${resource.id}:${this.candidates.length}`);
    const id = this.nextCandidateId(`${resource.id}:${evidenceId}`);
    const candidate: CandidateRecord = {
      id,
      resourceId: resource.id,
      timeSemantics: fields.timeSemantics,
      evidenceId,
      detector: { name: DETECTOR_NAME, version: VERSION },
      status: fields.status,
      warnings: fields.warnings ?? [],
    };
    if (fields.uid) candidate.uid = fields.uid.slice(0, 400);
    if (fields.recurrenceId) candidate.recurrenceId = fields.recurrenceId.slice(0, 400);
    if (fields.title) candidate.title = fields.title.slice(0, 400);
    if (fields.start) candidate.start = fields.start;
    this.candidates.push(candidate);
    const item: EvidenceItem = {
      id: evidenceId,
      resourceId: resource.id,
      candidateId: id,
      sourceKind: evidence.sourceKind,
      pageUrl: this.context.pageUrl,
    };
    if (evidence.selector) item.selector = evidence.selector;
    if (evidence.jsonPath) item.jsonPath = evidence.jsonPath;
    if (evidence.textSnippet) item.textSnippet = evidence.textSnippet.slice(0, MAX_SNIPPET);
    this.evidence.push(item);
    if (this.candidates.length >= MAX_CANDIDATES) this.stats.limitReached = true;
    return candidate;
  }

  warn(code: string, message: string, resourceId?: string): void {
    const warning: BundleWarning = { code, message };
    if (resourceId) warning.resourceId = resourceId;
    this.warnings.push(warning);
  }

  toPayload(): ScanPayload {
    return {
      pageUrl: this.context.pageUrl,
      pageTitle: this.context.pageTitle,
      scannedAt: this.context.scannedAt,
      resources: this.resources,
      candidates: this.candidates,
      evidence: this.evidence,
      coverage: this.coverage,
      warnings: this.warnings,
      stats: this.stats,
    };
  }
}

export function parseIsoTime(raw: unknown): { time?: TimeValue; semantics: TimeSemantics; warning?: string } {
  if (typeof raw !== "string" || raw.trim() === "") return { semantics: "unknown" };
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { time: { kind: "date", value }, semantics: "date" };
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i.exec(value);
  if (!match) return { semantics: "unknown", warning: "unparsed-time" };
  const wall = `${match[1]}T${match[2]}`;
  const zone = match[3];
  if (!zone) return { time: { kind: "date-time", value: wall }, semantics: "floating" };
  if (/^z$/i.test(zone)) return { time: { kind: "date-time", value: `${wall}Z` }, semantics: "utc" };
  const digits = zone.replace(":", "");
  const offset = `${digits.slice(0, 3)}:${digits.slice(3)}`;
  return { time: { kind: "date-time", value: `${wall}${offset}`, offset }, semantics: "offset" };
}

function eventStatusFromSchema(raw: unknown): CandidateStatus {
  const value = typeof raw === "string" ? raw.split("/").pop()?.toLowerCase() ?? "" : "";
  if (value === "eventcancelled") return "cancelled";
  if (value === "eventpostponed") return "postponed";
  if (value === "eventrescheduled") return "rescheduled";
  if (value === "eventscheduled") return "confirmed";
  return "unknown";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeTokens(value: unknown): string[] {
  if (typeof value === "string") return value.split(/\s+/);
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string").flatMap((item) => item.split(/\s+/));
  return [];
}

function isEventType(value: unknown): boolean {
  return typeTokens(value).some((token) => {
    const lower = token.toLowerCase();
    return lower === "event" || lower === "eventseries";
  });
}

function stringOf(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.find((item): item is string => typeof item === "string");
  return undefined;
}

interface FlattenedJsonLd {
  events: Array<{ node: Record<string, unknown>; path: string }>;
  broken: number;
}

function flattenJsonLd(root: unknown, path: string, out: FlattenedJsonLd, depth = 0): void {
  if (depth > 8) {
    out.broken += 1;
    return;
  }
  if (Array.isArray(root)) {
    root.forEach((item, index) => flattenJsonLd(item, `${path}[${index}]`, out, depth + 1));
    return;
  }
  if (!isRecord(root)) return;
  const graph = root["@graph"];
  if (Array.isArray(graph)) graph.forEach((item, index) => flattenJsonLd(item, `${path}.@graph[${index}]`, out, depth + 1));
  if (isEventType(root["@type"])) out.events.push({ node: root, path });
}

function detectJsonLd(doc: Document, collector: Collector): void {
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  collector.stats.jsonLdScripts = scripts.length;
  const found: Array<{ node: Record<string, unknown>; path: string }> = [];
  let broken = 0;
  for (const script of scripts) {
    const text = script.textContent ?? "";
    if (text.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      broken += 1;
      collector.warn("JSON_LD_PARSE_ERROR", "A JSON-LD block could not be parsed and was skipped.");
      continue;
    }
    const flattened: FlattenedJsonLd = { events: [], broken: 0 };
    flattenJsonLd(parsed, "$", flattened);
    broken += flattened.broken;
    found.push(...flattened.events);
  }
  collector.stats.jsonLdBroken = broken;
  if (found.length === 0) return;
  const resource = collector.addResource({
    resourceType: "structured-event-collection",
    detectionMethod: "json-ld",
    title: "JSON-LD events",
    coverageScope: broken > 0 ? "partial" : "complete",
    coverageBasis: "json-ld blocks on page",
    contentAccess: "parsed",
  });
  if (broken > 0) {
    resource.warnings = ["json-ld-broken"];
    collector.warn("JSON_LD_INCOMPLETE", "Some JSON-LD blocks were unreadable; structured-data coverage is partial.", resource.id);
  }
  for (const { node, path } of found) {
    const start = parseIsoTime(node.startDate);
    const warnings = [...new Set([start.warning].filter((value): value is string => Boolean(value)))];
    const uid = stringOf(node["@id"]) ?? stringOf(node.identifier);
    if (!uid) warnings.push("missing-uid");
    if (!start.time) warnings.push("missing-start");
    const status = eventStatusFromSchema(node.eventStatus);
    collector.addCandidate(
      resource,
      {
        uid,
        title: stringOf(node.name) ?? stringOf(node.headline),
        start: start.time,
        timeSemantics: start.semantics,
        status: start.time ? status : status === "cancelled" ? "cancelled" : "incomplete",
        warnings,
      },
      { sourceKind: "json-ld", jsonPath: `${path}.startDate`, textSnippet: JSON.stringify(node) },
    );
  }
}

const VALUE_PROPS = ["content", "datetime", "value"];

function attributeValue(element: Element | null): string | undefined {
  if (!element) return undefined;
  for (const prop of VALUE_PROPS) {
    const raw = element.getAttribute(prop);
    if (raw && raw.trim() !== "") return raw.trim();
  }
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  return text === "" ? undefined : text;
}

function propertySelector(name: string): string {
  return `[itemprop~="${name}"]`;
}

function hasEventScope(element: Element): boolean {
  const itemtype = (element.getAttribute("itemtype") ?? "").toLowerCase();
  return itemtype.split(/\s+/).some((token) => token.endsWith("/event") || token.endsWith("#event"));
}

function detectMicrodata(doc: Document, collector: Collector): void {
  const scopes = Array.from(doc.querySelectorAll("[itemscope]")).filter(hasEventScope);
  if (scopes.length === 0) return;
  const resource = collector.addResource({
    resourceType: "structured-event-collection",
    detectionMethod: "microdata",
    title: "Microdata events",
    coverageScope: "complete",
    coverageBasis: "microdata items on page",
    contentAccess: "parsed",
  });
  for (const [index, scope] of scopes.entries()) {
    const start = parseIsoTime(attributeValue(scope.querySelector(propertySelector("startDate"))));
    const warnings = [...new Set([start.warning].filter((value): value is string => Boolean(value)))];
    const uid = attributeValue(scope.querySelector(propertySelector("identifier")));
    if (!uid) warnings.push("missing-uid");
    if (!start.time) warnings.push("missing-start");
    collector.addCandidate(
      resource,
      {
        uid,
        title: attributeValue(scope.querySelector(propertySelector("name"))),
        start: start.time,
        timeSemantics: start.semantics,
        status: start.time ? "unknown" : "incomplete",
        warnings,
      },
      { sourceKind: "microdata", selector: `[itemscope][itemtype$="/Event"]:nth-of-type(${index + 1})` },
    );
  }
}

function detectHEvent(doc: Document, collector: Collector): void {
  const scopes = Array.from(doc.querySelectorAll('[class~="h-event"]'));
  if (scopes.length === 0) return;
  const resource = collector.addResource({
    resourceType: "structured-event-collection",
    detectionMethod: "microformats",
    title: "h-event microformats",
    coverageScope: "complete",
    coverageBasis: "h-event roots on page",
    contentAccess: "parsed",
  });
  for (const [index, scope] of scopes.entries()) {
    const start = parseIsoTime(attributeValue(scope.querySelector('[class~="dt-start"]')));
    const warnings = [...new Set([start.warning].filter((value): value is string => Boolean(value)))];
    const uid = attributeValue(scope.querySelector('[class~="u-uid"]'));
    if (!uid) warnings.push("missing-uid");
    if (!start.time) warnings.push("missing-start");
    collector.addCandidate(
      resource,
      {
        uid,
        title: attributeValue(scope.querySelector('[class~="p-name"]')),
        start: start.time,
        timeSemantics: start.semantics,
        status: start.time ? "unknown" : "incomplete",
        warnings,
      },
      { sourceKind: "microformats", selector: `.h-event:nth-of-type(${index + 1})` },
    );
  }
}

function looksLikeCalendarLink(href: string, type: string | undefined): boolean {
  if (type && type.trim().toLowerCase() === "text/calendar") return true;
  const path = href.split(/[?#]/)[0] ?? "";
  return /\.(ics|ical|ifb)$/i.test(path);
}

function linkKind(href: string): "http" | "webcal" | null {
  const lower = href.trim().toLowerCase();
  if (lower.startsWith("webcal://")) return "webcal";
  if (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("/") || lower.startsWith("./") || lower.startsWith("../")) {
    return "http";
  }
  return null;
}

function elementText(element: Element): string | undefined {
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  return text === "" ? undefined : text;
}

function detectLinks(doc: Document, collector: Collector, seen: Set<string>): void {
  const anchors = Array.from(doc.querySelectorAll("a[href], link[href]"));
  collector.stats.anchorsScanned = anchors.filter((element) => element.tagName === "A").length;
  for (const element of anchors) {
    if (collector.resources.length >= MAX_RESOURCES) {
      collector.stats.limitReached = true;
      return;
    }
    const isLink = element.tagName === "LINK";
    if (isLink) {
      const rel = (element.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
      if (!rel.includes("alternate")) continue;
    }
    const rawHref = element.getAttribute("href");
    if (!rawHref) continue;
    const kind = linkKind(rawHref);
    if (!kind) continue;
    const type = element.getAttribute("type") ?? undefined;
    if (kind === "http" && !looksLikeCalendarLink(rawHref, type)) continue;
    let absolute: string;
    try {
      absolute = new URL(rawHref, collector.context.pageUrl).toString();
    } catch {
      continue;
    }
    if (kind === "webcal") absolute = absolute.replace(/^https?:/i, "webcal:");
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const detectionMethod: DetectionMethod = kind === "webcal" ? "webcal-link" : isLink ? "alternate-link" : "link";
    const sanitized = sanitizeUrl(absolute);
    const title = elementText(element) ?? (isLink ? "Calendar feed link" : undefined);
    const resource = collector.addResource({
      resourceType: "calendar-file",
      detectionMethod,
      title,
      sourceUrl: sanitized ? sanitized.url : absolute,
      sensitiveUrl: sanitized?.sensitive,
      coverageScope: "unknown",
      coverageBasis: "linked resource not read",
      contentAccess: "not-read",
      contentType: kind === "webcal" ? "text/calendar (declared by webcal link)" : type?.trim().toLowerCase() === "text/calendar" ? "text/calendar" : undefined,
    });
    collector.addCandidate(
      resource,
      { timeSemantics: "unknown", status: "incomplete", warnings: ["resource-not-read"] },
      {
        sourceKind: "link",
        selector: isLink ? 'link[rel~="alternate"]' : "a[href]",
        textSnippet: title,
      },
    );
  }
}

function detectEmbeddedCalendar(doc: Document, collector: Collector): void {
  const candidates = Array.from(doc.querySelectorAll("pre, code, script"));
  const blocks: Array<{ element: Element; text: string; ordinal: number }> = [];
  for (const [ordinal, element] of candidates.entries()) {
    const text = (element.textContent ?? "").trim();
    if (/^BEGIN:VCALENDAR/i.test(text)) blocks.push({ element, text, ordinal });
  }
  if (blocks.length === 0) return;
  const seenText = new Set<string>();
  for (const block of blocks) {
    if (seenText.has(block.text)) continue;
    seenText.add(block.text);
    const resource = collector.addResource({
      resourceType: "embedded-calendar",
      detectionMethod: "embedded-ical",
      title: "Embedded VCALENDAR",
      coverageScope: "complete",
      coverageBasis: "text embedded in page",
      contentAccess: "parsed",
      contentType: "text/calendar",
    });
    const parsed = parseIcsEvents(block.text);
    collector.embedded.push({ resourceId: resource.id, text: block.text });
    if (parsed.length === 0) {
      resource.warnings = ["no-events-parsed"];
      collector.warn("EMBEDDED_CALENDAR_EMPTY", "An embedded VCALENDAR block contained no parsable events.", resource.id);
      continue;
    }
    const selector = block.element.id ? `#${block.element.id}` : `${block.element.tagName.toLowerCase()}:nth-of-type(${block.ordinal + 1})`;
    for (const event of parsed) {
      collector.addCandidate(
        resource,
        {
          uid: event.uid,
          recurrenceId: event.recurrenceId,
          title: event.summary,
          start: event.start,
          timeSemantics: event.semantics,
          status: event.status,
          warnings: event.warnings,
        },
        { sourceKind: "embedded-ical", selector },
      );
    }
    collector.stats.eventsFound += parsed.length;
  }
}

export function detectDocument(doc: Document, context: DetectContext): DetectionResult {
  const collector = new Collector(context);
  const seenLinks = new Set<string>();
  const attempts: Array<[string, string, () => void]> = [
    ["JSON_LD_INTERNAL_ERROR", "JSON-LD detection failed.", () => detectJsonLd(doc, collector)],
    ["MICRODATA_INTERNAL_ERROR", "Microdata detection failed.", () => detectMicrodata(doc, collector)],
    ["MICROFORMATS_INTERNAL_ERROR", "h-event detection failed.", () => detectHEvent(doc, collector)],
    ["LINK_INTERNAL_ERROR", "Link detection failed.", () => detectLinks(doc, collector, seenLinks)],
    ["EMBEDDED_CALENDAR_INTERNAL_ERROR", "Embedded calendar detection failed.", () => detectEmbeddedCalendar(doc, collector)],
  ];
  for (const [code, message, run] of attempts) {
    try {
      run();
    } catch (error) {
      collector.warn(code, `${message} ${String((error as { message?: unknown }).message ?? error)}`);
    }
  }
  collector.stats.elementsScanned = doc.querySelectorAll("*").length;
  return { payload: collector.toPayload(), embedded: collector.embedded };
}
