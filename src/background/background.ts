import type {
  CandidateRecord,
  EvidenceItem,
  OriginalRecord,
  ResourceRecord,
  ScanPayload,
} from "../shared/types.js";
import type { CollectionSummary, ExtensionRequest, ExtensionResponse, FilePayload, ScanSummary } from "../shared/messages.js";
import type { DetectContext, DetectionResult, EmbeddedOriginal } from "../detectors/detect.js";
import { parseIcsEvents } from "../detectors/embedded-ical.js";
import { fnv1a } from "../detectors/ids.js";
import { buildDiscoveryBundle } from "../export/discovery-bundle.js";
import { buildEventsIcs } from "../export/event-ics.js";
import { buildFeedList } from "../export/feed-list.js";
import { bytesToBase64, sha256Hex } from "../shared/bytes.js";
import { clearAll, countStored, getMeta, loadCollection, loadOriginals, saveCollection, saveOriginals, setMeta } from "../storage/db.js";
import { mergeScan } from "../storage/merge.js";
import { DETECTOR_NAME, VERSION } from "../shared/version.js";

const MAX_FETCH_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_FETCHES_PER_SCAN = 5;
const LAST_SCAN = "lastScan";

let scanning = false;

function isHttpUrl(url: string | undefined): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

async function scanActiveTab(): Promise<ScanSummary> {
  const activeTabs = await chrome.tabs.query({ active: true });
  let tabId: number | undefined;
  let pageInfo: { href: string; title: string } | undefined;
  for (const candidate of activeTabs) {
    if (candidate.id === undefined) continue;
    try {
      const probe = await chrome.scripting.executeScript({
        target: { tabId: candidate.id },
        func: () => ({ href: location.href, title: document.title }),
      });
      const value = probe[0]?.result as { href: string; title: string } | undefined;
      if (value && /^https?:\/\//i.test(value.href)) {
        tabId = candidate.id;
        pageInfo = value;
        break;
      }
    } catch {
      // The tab is not scriptable (browser page or no activeTab grant); try the next one.
    }
  }
  if (tabId === undefined || !pageInfo) {
    throw new Error("This page cannot be scanned. Open a regular http(s) page and try again.");
  }
  const pageUrl = pageInfo.href;
  const context: DetectContext = {
    pageUrl,
    pageTitle: pageInfo.title,
    scannedAt: new Date().toISOString(),
  };
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content/inject.js"] });
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (ctx: DetectContext) => {
      const bridge = (globalThis as unknown as { __purqiekDetect?: (input: DetectContext) => DetectionResult }).__purqiekDetect;
      return bridge ? bridge(ctx) : null;
    },
    args: [context],
  });
  const detection = results[0]?.result as DetectionResult | null | undefined;
  if (!detection) throw new Error("The page scanner did not load. Reload the page and try again.");
  const payload = detection.payload;

  const usedIds = new Set([...payload.candidates.map((candidate) => candidate.id), ...payload.evidence.map((item) => item.id)]);
  const makeId = (prefix: string, seed: string): string => {
    let attempt = 0;
    let id = `${prefix}_${fnv1a(seed)}`;
    while (usedIds.has(id)) {
      attempt += 1;
      id = `${prefix}_${fnv1a(`${seed}#${attempt}`)}`;
    }
    usedIds.add(id);
    return id;
  };
  const nextCandidateId = (seed: string) => makeId("evt", seed);
  const nextEvidenceId = (seed: string) => makeId("evd", seed);

  const originals: OriginalRecord[] = [];
  for (const embedded of detection.embedded) {
    originals.push(await originalFromText(embedded, pageUrl));
  }

  let fetched = 0;
  for (const resource of payload.resources) {
    if (fetched >= MAX_FETCHES_PER_SCAN) break;
    if (!isHttpUrl(resource.sourceUrl)) continue;
    if (resource.detectionMethod === "webcal-link") continue;
    if (resource.sensitiveUrl) {
      resource.diagnosticCodes = [...new Set([...(resource.diagnosticCodes ?? []), "SENSITIVE_URL_NOT_FETCHED"])];
      continue;
    }
    if (!sameOrigin(pageUrl, resource.sourceUrl)) {
      resource.diagnosticCodes = [...new Set([...(resource.diagnosticCodes ?? []), "CROSS_ORIGIN_NOT_FETCHED"])];
      continue;
    }
    fetched += 1;
    try {
      const fetchedFile = await fetchCalendar(resource.sourceUrl);
      const sha256 = await sha256Hex(fetchedFile.bytes);
      resource.contentAccess = "parsed";
      resource.contentType = "text/calendar";
      resource.sha256 = sha256;
      resource.size = fetchedFile.bytes.byteLength;
      resource.fetchedAt = new Date().toISOString();
      originals.push({
        id: `org_${fnv1a(`${resource.id}|original`)}`,
        resourceId: resource.id,
        contentType: "text/calendar",
        sha256,
        encoding: "base64",
        data: bytesToBase64(fetchedFile.bytes),
        size: fetchedFile.bytes.byteLength,
      });
      attachFetchedEvents(payload, resource, fetchedFile.text, nextCandidateId, nextEvidenceId);
    } catch (error) {
      const code = error instanceof FetchError ? error.code : "FETCH_FAILED";
      resource.contentAccess = "inaccessible";
      resource.diagnosticCodes = [...new Set([...(resource.diagnosticCodes ?? []), code])];
      payload.warnings.push({ code, message: `A linked calendar could not be read (${code}).`, resourceId: resource.id });
    }
  }

  const previous = await loadCollection();
  const now = new Date().toISOString();
  const merged = mergeScan(payload, previous, now);
  await saveCollection(merged.collection);
  await saveOriginals(originals);

  const summary: ScanSummary = {
    pageUrl,
    pageTitle: context.pageTitle,
    scannedAt: context.scannedAt,
    resources: payload.resources.length,
    candidates: payload.candidates.length,
    fetched,
    addedEvents: merged.addedEvents,
    updatedEvents: merged.updatedEvents,
    conflicts: merged.conflicts,
    storedEvents: merged.collection.events.length,
    warnings: payload.warnings.map((warning) => warning.code),
  };
  await setMeta(LAST_SCAN, summary);
  void chrome.runtime.sendMessage({ type: "collection-changed" }).catch(() => undefined);
  return summary;
}

class FetchError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

async function fetchCalendar(url: string): Promise<{ bytes: Uint8Array; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { credentials: "omit", cache: "no-store", signal: controller.signal, redirect: "follow" });
    if (!response.ok) throw new FetchError(`HTTP_${response.status}`, `HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_FETCH_BYTES) throw new FetchError("RESPONSE_TOO_LARGE", "Response exceeded the size limit.");
    const bytes = new Uint8Array(buffer);
    const text = new TextDecoder().decode(bytes);
    if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 4096))) throw new FetchError("NOT_A_CALENDAR", "Response was not an iCalendar document.");
    return { bytes, text };
  } catch (error) {
    if (error instanceof FetchError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") throw new FetchError("FETCH_TIMEOUT", "The request timed out.");
    throw new FetchError("FETCH_FAILED", String((error as { message?: unknown }).message ?? error));
  } finally {
    clearTimeout(timer);
  }
}

function attachFetchedEvents(
  payload: ScanPayload,
  resource: ResourceRecord,
  text: string,
  nextCandidateId: (seed: string) => string,
  nextEvidenceId: (seed: string) => string,
): void {
  const parsed = parseIcsEvents(text);
  const stale = new Set(payload.candidates.filter((candidate) => candidate.resourceId === resource.id).map((candidate) => candidate.id));
  payload.candidates = payload.candidates.filter((candidate) => !stale.has(candidate.id));
  payload.evidence = payload.evidence.filter((item) => !(item.candidateId && stale.has(item.candidateId)));
  if (parsed.length === 0) {
    resource.contentAccess = "error";
    resource.diagnosticCodes = [...new Set([...(resource.diagnosticCodes ?? []), "NO_EVENTS_PARSED"])];
    return;
  }
  for (const [index, event] of parsed.entries()) {
    const evidenceId = nextEvidenceId(`${resource.id}|link|${index}`);
    const candidateId = nextCandidateId(`${resource.id}|link|${index}|${event.uid ?? ""}`);
    const candidate: CandidateRecord = {
      id: candidateId,
      resourceId: resource.id,
      timeSemantics: event.semantics,
      evidenceId,
      detector: { name: DETECTOR_NAME, version: VERSION },
      status: event.status,
      warnings: event.warnings,
    };
    if (event.uid) candidate.uid = event.uid;
    if (event.recurrenceId) candidate.recurrenceId = event.recurrenceId;
    if (event.summary) candidate.title = event.summary;
    if (event.start) candidate.start = event.start;
    if (event.end) candidate.end = event.end;
    const evidence: EvidenceItem = {
      id: evidenceId,
      resourceId: resource.id,
      candidateId,
      sourceKind: "link",
      pageUrl: resource.pageUrl,
      textSnippet: resource.sourceUrl,
    };
    payload.candidates.push(candidate);
    payload.evidence.push(evidence);
  }
  payload.stats.eventsFound += parsed.length;
}

async function originalFromText(embedded: EmbeddedOriginal, pageUrl: string): Promise<OriginalRecord> {
  const bytes = new TextEncoder().encode(embedded.text);
  return {
    id: `org_${fnv1a(`${embedded.resourceId}|embedded`)}`,
    resourceId: embedded.resourceId,
    contentType: "text/calendar",
    sha256: await sha256Hex(bytes),
    encoding: "base64",
    data: bytesToBase64(bytes),
    size: bytes.byteLength,
  };
}

async function collectionSummary(): Promise<CollectionSummary> {
  const counts = await countStored();
  const lastScan = await getMeta<ScanSummary>(LAST_SCAN);
  return { ...counts, ...(lastScan ? { lastScan } : {}) };
}

async function downloadText(text: string, filename: string, mime: string): Promise<FilePayload> {
  const bytes = new TextEncoder().encode(text);
  return { filename, mime, base64: bytesToBase64(bytes) };
}

function stamp(): string {
  return new Date().toISOString().slice(0, 10);
}

async function handleExport(kind: "bundle" | "events" | "feeds"): Promise<FilePayload> {
  const collection = await loadCollection();
  if (kind === "bundle") {
    const originals = await loadOriginals();
    const bundle = buildDiscoveryBundle({
      resources: collection.resources,
      events: collection.events,
      originals,
      createdAt: new Date().toISOString(),
    });
    return downloadText(`${JSON.stringify(bundle, null, 2)}\n`, `purqiek-${stamp()}-discovery-bundle.json`, "application/json");
  }
  if (kind === "events") {
    const result = buildEventsIcs(collection.events, { now: new Date().toISOString() });
    return downloadText(result.text, `purqiek-${stamp()}-events.ics`, "text/calendar");
  }
  const feeds = buildFeedList(collection.resources);
  return downloadText(feeds.text, `purqiek-${stamp()}-feeds.txt`, "text/plain");
}

async function handleOriginal(resourceId: string): Promise<FilePayload> {
  const originals = await loadOriginals();
  const original = originals.find((item) => item.resourceId === resourceId);
  if (!original) throw new Error("No original bytes are stored for this resource.");
  return { filename: `purqiek-original-${resourceId}.ics`, mime: "text/calendar", base64: original.data };
}

chrome.runtime.onMessage.addListener((message: ExtensionRequest, _sender, sendResponse: (response: ExtensionResponse) => void) => {
  void (async () => {
    try {
      switch (message.type) {
        case "scan": {
          if (scanning) throw new Error("A scan is already running.");
          scanning = true;
          try {
            sendResponse({ ok: true, data: await scanActiveTab() });
          } finally {
            scanning = false;
          }
          return;
        }
        case "get-collection":
          sendResponse({ ok: true, data: await collectionSummary() });
          return;
        case "export-bundle":
        case "export-events":
        case "export-feeds":
          sendResponse({ ok: true, data: await handleExport(message.type.replace("export-", "") as "bundle" | "events" | "feeds") });
          return;
        case "export-original":
          sendResponse({ ok: true, data: await handleOriginal(message.resourceId) });
          return;
        case "clear":
          await clearAll();
          sendResponse({ ok: true, data: await collectionSummary() });
          return;
        default:
          sendResponse({ ok: false, error: "Unknown request." });
      }
    } catch (error) {
      sendResponse({ ok: false, error: String((error as { message?: unknown }).message ?? error) });
    }
  })();
  return true;
});

void chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});
