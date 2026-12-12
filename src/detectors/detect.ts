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
import { sanitizeUrl, sanitizeMetadata, redactText } from "../shared/url.js";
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
  identity?: string;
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
  private readonly siblingPositions = new WeakMap<Element, number>();

  constructor(readonly context: DetectContext) {}

  evidenceSelector(element: Element): string {
    if (/^[a-zA-Z][\w-]{0,120}$/.test(element.id) && element.ownerDocument.getElementById(element.id) === element) {
      return "#" + element.id;
    }
    const steps: string[] = [];
    let visits = 0;
    for (let node: Element | null = element; node; node = node.parentElement) {
      let position = this.siblingPositions.get(node);
      if (position === undefined) {
        position = 1;
        for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
          if (++visits > 10000) throw new RangeError();
          const known = this.siblingPositions.get(prev);
          if (known !== undefined) {
            position += known;
            break;
          }
          position++;
        }
        this.siblingPositions.set(node, position);
      }
      steps.unshift(node.parentElement ? ":nth-child(" + position + ")" : ":root");
      if (steps.length > 24) throw new RangeError();
    }
    return steps.join(" > ");
  }

  addResource(seed: ResourceSeed): ResourceRecord {
    if (this.resources.length >= MAX_RESOURCES) throw new RangeError();
    const id = this.nextResourceId(seed.identity ?? JSON.stringify(["page", this.context.pageUrl, seed.detectionMethod]));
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
      fields?: CandidateRecord["fields"];
      end?: TimeValue;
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
    if (this.candidates.length >= MAX_CANDIDATES) throw new RangeError();
    const id = this.nextCandidateId(JSON.stringify([resource.id, fields]));
    if (fields.uid && redactText(fields.uid) !== fields.uid) {
      fields = { ...fields, uid: undefined, warnings: [...fields.warnings ?? [], "redacted-uid"] };
    }
    const evidenceId = this.nextEvidenceId(id);
    const candidate: CandidateRecord = {
      id,
      resourceId: resource.id,
      timeSemantics: fields.timeSemantics,
      evidenceId,
      detector: { name: DETECTOR_NAME, version: VERSION },
      status: fields.status,
      warnings: fields.warnings ?? [],
    };
    if (fields.fields) candidate.fields = fields.fields;
    if (fields.end) candidate.end = fields.end;
    if (fields.uid && fields.uid.length > 500) candidate.warnings.push("unsupported-uid-length");
    else if (fields.uid) candidate.uid = fields.uid;
    if (fields.recurrenceId) candidate.recurrenceId = fields.recurrenceId.slice(0, 64);
    if (fields.title && fields.title.length > 1000) candidate.warnings.push("title-truncated");
    if (fields.title) candidate.title = fields.title.slice(0, 1000);
    if (fields.start) candidate.start = fields.start;
    this.candidates.push(candidate);
    const item: EvidenceItem = {
      id: evidenceId,
      resourceId: resource.id,
      candidateId: id,
      sourceKind: evidence.sourceKind,
      pageUrl: this.context.pageUrl,
    };
    if (evidence.selector) item.selector = redactText(evidence.selector).slice(0, 500);
    if (evidence.jsonPath) item.jsonPath = evidence.jsonPath;
    if (evidence.textSnippet) item.textSnippet = redactText(evidence.textSnippet).slice(0, MAX_SNIPPET);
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
  const invalid = { semantics: "unknown" as const, warning: "unparsed-time" };
  if (value.length > 64) return invalid;
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!date || date[1] === "0000") return invalid;
  const check = new Date(0);
  check.setUTCFullYear(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  if (check.toISOString().slice(0, 10) !== date[0]) return invalid;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { time: { kind: "date", value }, semantics: "date" };
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i.exec(value);
  if (!match) return { semantics: "unknown", warning: "unparsed-time" };
  const [hours, minutes, seconds = 0] = match[2]!.split(":").map(Number);
  if (hours! > 23 || minutes! > 59 || seconds > 60) return invalid;
  const wall = `${match[1]}T${match[2]}`;
  const zone = match[3];
  if (!zone) return { time: { kind: "date-time", value: wall }, semantics: "floating" };
  if (/^z$/i.test(zone)) return { time: { kind: "date-time", value: `${wall}Z` }, semantics: "utc" };
  const digits = zone.replace(":", "");
  if (Number(digits.slice(1, 3)) > 23 || Number(digits.slice(3)) > 59 || digits === "-0000") return invalid;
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
    const name = token.replace(/^https?:\/\/schema\.org[/#]/i, "");
    return /^(?:Event|MusicEvent|SportsEvent|BusinessEvent|EducationEvent|EventSeries)$/i.test(name);
  });
}

function stringOf(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.find((item): item is string => typeof item === "string");
  return undefined;
}

const SCRIPT_LIMIT = 512 * 1024;
const NODE_LIMIT = 10000;
const DEPTH_LIMIT = 20;
const JSON_TIME_MS = 150;

function textField(value: unknown): string | undefined {
  if (isRecord(value)) return stringOf(value.name) ?? stringOf(value.value) ?? stringOf(value["@id"]);
  return stringOf(value);
}

function detectJsonLd(doc: Document, collector: Collector): void {
  const scripts = doc.querySelectorAll('script[type="application/ld+json" i]');
  collector.stats.jsonLdScripts = scripts.length;
  const found: Array<{ node: Record<string, unknown>; path: string; index: number }> = [];
  let broken = 0, nodes = 0, bytes = 0;
  const deadline = performance.now() + JSON_TIME_MS;
  function visit(value: unknown, path: string, index: number, depth: number) {
    if (++nodes > NODE_LIMIT || depth > DEPTH_LIMIT || found.length >= MAX_CANDIDATES ||
        performance.now() > deadline) throw new RangeError();
    if (!value || typeof value !== "object") return;
    if (isRecord(value) && isEventType(value["@type"])) found.push({ node: value, path, index });
    for (const [key, item] of Object.entries(value)) {
      const next = Array.isArray(value) ? path + "[" + key + "]" : path + "." + key;
      if (next.length > 480) throw new RangeError();
      visit(item, next, index, depth + 1);
    }
  }
  for (const [index, script] of scripts.entries()) {
    const text = script.textContent ?? "";
    try {
      const size = text.length > SCRIPT_LIMIT ? Infinity : new TextEncoder().encode(text).length;
      if (index >= 100 || size > SCRIPT_LIMIT || (bytes += size) > 2 * SCRIPT_LIMIT ||
          performance.now() > deadline) throw new RangeError();
      if (text.trim()) visit(JSON.parse(text), "$", index, 0);
    } catch (error) {
      broken++;
      if (error instanceof RangeError) {
        collector.stats.limitReached = true;
        collector.warn("JSON_LD_LIMIT", "Structured data exceeded the scan budget.");
        if (index >= 100 || nodes > NODE_LIMIT || performance.now() > deadline) break;
      } else collector.warn("JSON_LD_PARSE_ERROR", "A JSON-LD block could not be parsed and was skipped.");
    }
  }
  collector.stats.jsonLdBroken = broken;
  if (!found.length && !broken) return;
  const resource = collector.addResource({
    resourceType: "structured-event-collection", detectionMethod: "json-ld", title: "JSON-LD events",
    coverageScope: broken ? "partial" : "complete", coverageBasis: "JSON-LD blocks on page", contentAccess: "parsed",
  });
  if (broken) {
    resource.warnings = ["json-ld-broken"];
    collector.warn("JSON_LD_INCOMPLETE", "Some JSON-LD blocks were unreadable.", resource.id);
  }
  const known = new Set(["@id", "@context", "@type", "identifier", "name", "headline", "startDate", "endDate",
    "eventStatus", "location", "url", "organizer", "description", "eventSchedule", "schedule", "recurrenceRule"]);
  for (const { node, path, index } of found) {
    const warnings: string[] = [];
    const fields: Record<string, string> = {};
    for (const key of ["location", "url", "organizer", "description"]) {
      const value = textField(node[key]);
      if (value && value.length <= 4096) fields[key] = value;
      if (node[key] && (!fields[key] || typeof node[key] !== "string")) warnings.push("partial-" + key);
    }
    const schedule = node.eventSchedule ?? node.schedule ?? node.recurrenceRule;
    if (schedule !== undefined) {
      warnings.push("unsupported-schedule");
      try {
        const encoded = JSON.stringify(schedule);
        if (encoded.length <= 4096) fields.schedule = encoded;
        else warnings.push("schedule-truncated");
      } catch { warnings.push("schedule-truncated"); }
    }
    if (Object.keys(node).some(key => !known.has(key))) warnings.push("additional-json-ld-fields");
    const uid = stringOf(node["@id"]) ?? textField(node.identifier);
    const title = stringOf(node.name) ?? stringOf(node.headline);
    const start = parseIsoTime(node.startDate);
    const end = parseIsoTime(node.endDate);
    if (start.warning) warnings.push(start.warning);
    if (node.endDate !== undefined && !end.time) warnings.push("invalid-end");
    if (!uid) warnings.push("missing-uid");
    if (!start.time) warnings.push("missing-start");
    const status = eventStatusFromSchema(node.eventStatus);
    if (node.eventStatus && status === "unknown") warnings.push("unparsed-status");
    if (node.identifier && node["@id"] && textField(node.identifier) !== uid) warnings.push("additional-identifier");
    if (warnings.length) collector.coverage.find(c => c.id === resource.coverageId)!.scope = "partial";
    collector.addCandidate(resource, {
      uid, title, fields, start: start.time, end: end.time, timeSemantics: start.semantics,
      status: start.time || status === "cancelled" ? status : "incomplete", warnings,
    }, { sourceKind: "json-ld", selector: collector.evidenceSelector(scripts[index]!),
      jsonPath: path + ".startDate", textSnippet: title });
  }
}

function attributeValue(element: Element): string | undefined {
  for (const prop of ["content", "datetime", "value", "href", "src", "data", "title", "alt"]) {
    const raw = element.getAttribute(prop);
    if (raw?.trim()) return raw.trim();
  }
  return elementText(element);
}

function detectMarkup(doc: Document, collector: Collector, micro: boolean): void {
  const boundary = micro ? "[itemscope]" : ".h-event";
  const scopes = Array.from(doc.querySelectorAll(boundary)).filter(scope => !micro || isEventType(scope.getAttribute("itemtype")));
  if (!scopes.length) return;
  const resource = collector.addResource({
    resourceType: "structured-event-collection", detectionMethod: micro ? "microdata" : "microformats",
    title: micro ? "Microdata events" : "h-event microformats", contentAccess: "parsed",
    coverageScope: "complete", coverageBasis: micro ? "microdata event scopes" : "h-event roots",
  });
  for (const scope of scopes) {
    const refs = micro ? (scope.getAttribute("itemref") ?? "").split(/\s+/).filter(Boolean).slice(0, 64)
      .map(id => doc.getElementById(id)).filter((el): el is HTMLElement => !!el) : [];
    function get(prop: string, mf: string): string | undefined {
      const selector = micro ? '[itemprop~="' + prop + '"]' : "." + mf;
      for (const root of [scope, ...refs]) {
        const choices = root !== scope && root.matches(selector) ? [root] : root.querySelectorAll(selector);
        for (const element of choices) {
          const owner = element.parentElement?.closest(boundary);
          if (root === scope ? owner !== scope : owner && owner !== scope && owner !== root) continue;
          if (element.matches(boundary) && (micro ? isEventType(element.getAttribute("itemtype")) : true)) continue;
          if (!micro) {
            const parts = Array.from(element.querySelectorAll(".value, .value-title"))
              .filter(part => part.closest(boundary) === scope).map(attributeValue).filter(Boolean);
            if (parts.length) return parts.join(mf.startsWith("dt-") && parts.length === 2 && !parts[0]?.includes("T") ? "T" : "");
          }
          const nested = element.matches("[itemscope],.h-card,.h-adr") ?
            element.querySelector(micro ? '[itemprop~="name"]' : ".p-name") : null;
          return attributeValue(nested ?? element);
        }
      }
      return undefined;
    }
    const uid = get("identifier", "u-uid") ?? (micro ? scope.getAttribute("itemid") ?? undefined : undefined);
    const start = parseIsoTime(get("startDate", "dt-start"));
    const end = parseIsoTime(get("endDate", "dt-end"));
    const warnings: string[] = [];
    if (!uid) warnings.push("missing-uid");
    if (!start.time) warnings.push("missing-start");
    if (start.warning) warnings.push(start.warning);
    if (end.warning) warnings.push("invalid-end");
    const fields: Record<string, string> = {};
    for (const [name, mf] of [["location", "p-location"], ["description", "p-summary"], ["url", "u-url"], ["organizer", "p-organizer"]] as const) {
      const value = get(name, mf);
      if (value && value.length <= 4096) fields[name] = value;
      else if (value) warnings.push("field-truncated");
    }
    collector.addCandidate(resource, {
      uid, title: get("name", "p-name"), start: start.time, end: end.time, fields,
      timeSemantics: start.semantics, status: start.time ? eventStatusFromSchema(get("eventStatus", "p-status")) : "incomplete", warnings,
    }, { sourceKind: micro ? "microdata" : "microformats", selector: collector.evidenceSelector(scope) });
  }
}

function looksLikeCalendarLink(href: string, type: string | undefined): boolean {
  if (type && type.split(";")[0]!.trim().toLowerCase() === "text/calendar") return true;
  const path = href.split(/[?#]/)[0] ?? "";
  return /\.(ics|ical|ifb)$/i.test(path);
}

function linkKind(href: string): "http" | "webcal" | null {
  const lower = href.trim().toLowerCase();
  if (lower.startsWith("webcal://")) return "webcal";
  if (!/^[a-z][a-z\d+.-]*:/i.test(lower) || /^https?:\/\//.test(lower)) return "http";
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
    const rawType = element.getAttribute("type") ?? undefined;
    const type = rawType?.trim().toLowerCase();
    const feedType = isLink && type !== undefined && /^application\/(?:rss|atom)\+xml$/.test(type);
    if (kind === "http" && !looksLikeCalendarLink(rawHref, rawType) && !feedType) continue;
    let absolute: string;
    try {
      absolute = new URL(rawHref, /^https?:/.test(doc.baseURI) ? doc.baseURI : collector.context.pageUrl).toString();
    } catch {
      continue;
    }
    if (kind === "webcal") absolute = absolute.replace(/^https?:/i, "webcal:");
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const detectionMethod: DetectionMethod = kind === "webcal" ? "webcal-link" : isLink ? "alternate-link" : "link";
    const sanitized = sanitizeUrl(absolute);
    const resolvedType = feedType ? rawType : kind === "webcal" ? "text/calendar (declared by webcal link)" : type === "text/calendar" ? "text/calendar" : undefined;
    const label = redactText(elementText(element) ?? element.getAttribute("title")?.trim() ?? "");
    const title = label || (feedType ? `Declared ${type === "application/atom+xml" ? "Atom" : "RSS"} feed` : isLink ? "Calendar feed link" : undefined);
    const resource = collector.addResource({
      identity: JSON.stringify(["url", absolute]),
      resourceType: feedType ? "calendar-feed" : "calendar-file",
      detectionMethod,
      title,
      sourceUrl: sanitized ? sanitized.url : absolute,
      sensitiveUrl: sanitized?.sensitive,
      coverageScope: "unknown",
      coverageBasis: feedType ? "declared feed link, not read" : "linked resource not read",
      contentAccess: "not-read",
      contentType: resolvedType,
    });
    collector.addCandidate(
      resource,
      { timeSemantics: "unknown", status: "incomplete", warnings: ["resource-not-read"] },
      {
        sourceKind: "link",
        selector: collector.evidenceSelector(element),
        textSnippet: title,
      },
    );
  }
}

function detectEmbeddedCalendar(doc: Document, collector: Collector): void {
  const candidates = Array.from(doc.querySelectorAll("pre, code, script"));
  let remaining = 8 * 1024 * 1024;
  const blocks: Array<{ element: Element; text: string }> = [];
  for (const element of candidates) {
    const text = element.textContent ?? "";
    if (!/^\s*BEGIN:VCALENDAR/i.test(text)) continue;
    const size = text.length > 2 * 1024 * 1024 ? Infinity : new TextEncoder().encode(text).length;
    if (size > 2 * 1024 * 1024 || size > remaining || blocks.length >= MAX_RESOURCES) {
      collector.stats.limitReached = true;
      collector.warn("DOM_ARCHIVE_LIMIT", "Embedded calendar exceeds the snapshot budget.");
      break;
    }
    remaining -= size;
    blocks.push({ element, text });
  }
  if (blocks.length === 0) return;
  const seenText = new Set<string>();
  for (const block of blocks) {
    if (seenText.has(block.text)) continue;
    seenText.add(block.text);
    const resource = collector.addResource({
      identity: JSON.stringify(["inline", block.text]),
      resourceType: "embedded-calendar",
      detectionMethod: "embedded-ical",
      title: "Embedded VCALENDAR",
      coverageScope: "complete",
      coverageBasis: "text embedded in page",
      contentAccess: "parsed",
      contentType: "text/calendar",
    });
    const issues: string[] = [];
    const parsed = parseIcsEvents(block.text.trim(), issues);
    if (!parsed.length || issues.length) collector.coverage[collector.coverage.length - 1]!.scope = "partial";
    for (const code of issues) collector.warn(code, "Calendar coverage is incomplete.", resource.id);
    collector.embedded.push({ resourceId: resource.id, text: block.text });
    if (parsed.length === 0) {
      resource.warnings = ["no-events-parsed"];
      collector.warn("EMBEDDED_CALENDAR_EMPTY", "An embedded VCALENDAR block contained no parsable events.", resource.id);
      continue;
    }
    const selector = collector.evidenceSelector(block.element);
    for (const event of parsed) {
      collector.addCandidate(
        resource,
        {
          uid: event.uid,
          recurrenceId: event.recurrenceId,
          title: event.summary,
          start: event.start,
          end: event.end,
          fields: event.fields,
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
    ["MICRODATA_INTERNAL_ERROR", "Microdata detection failed.", () => detectMarkup(doc, collector, true)],
    ["MICROFORMATS_INTERNAL_ERROR", "h-event detection failed.", () => detectMarkup(doc, collector, false)],
    ["LINK_INTERNAL_ERROR", "Link detection failed.", () => detectLinks(doc, collector, seenLinks)],
    ["EMBEDDED_CALENDAR_INTERNAL_ERROR", "Embedded calendar detection failed.", () => detectEmbeddedCalendar(doc, collector)],
  ];
  for (const [code, message, run] of attempts) {
    try {
      run();
    } catch (error) {
      if (error instanceof RangeError) {
        collector.stats.limitReached = true;
        collector.warn("SCAN_LIMIT", "Results were truncated at the collection limit.");
        for (const coverage of collector.coverage) if (coverage.scope === "complete") coverage.scope = "partial";
        break;
      }
      collector.warn(code, message);
    }
  }
  if (collector.stats.limitReached) collector.warn("SCAN_PARTIAL", "A scan limit was reached. Results may be incomplete.");
  collector.stats.elementsScanned = doc.querySelectorAll("*").length;
  return { payload: sanitizeMetadata(collector.toPayload()), embedded: collector.embedded };
}
