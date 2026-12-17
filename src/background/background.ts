import type { CandidateRecord, OriginalVersion, ResourceRecord, ScanPayload } from "../shared/types.js";
import { permittedRequest, type ArchiveOutcomeResult, type ArchiveStatsResult, type ExtensionRequest, type ExtensionResponse, type FetchResourceResult, type FilePayload, type GrantResult, type RestoreResult, type RevokeResult, type WebcalOpenResult } from "../shared/messages.js";
import type { DetectContext, DetectionResult } from "../detectors/detect.js";
import { parseIcsEvents } from "../detectors/embedded-ical.js";
import { idFactory } from "../detectors/ids.js";
import { verifiedBundle, verifyOriginal } from "../export/discovery-bundle.js";
import { selectCollection } from "../export/selection.js";
import { buildEventsIcs } from "../export/event-ics.js";
import { buildFeedList } from "../export/feed-list.js";
import { bytesToBase64, sha256Hex } from "../shared/bytes.js";
import { sanitizeMetadata } from "../shared/url.js";
import { grantPattern } from "../shared/permissions.js";
import {
  archiveStats, cleanupOrphans, clearAll, collectionSummary, commitFetch, commitScan, deleteResources,
  loadCollection, loadGrant, loadResource, loadSnapshot, loadVersion, recordFetchFailure, recordWebcalOpen,
  removeGrant, restoreVersion, setGrant,
} from "../storage/db.js";
import { DETECTOR_NAME, VERSION } from "../shared/version.js";
import { fetchCalendar, FetchError, isRetryable, MAX_SCAN_BYTES, skipFetch } from "./fetch.js";

class UserError extends Error {}

async function detectActivePage(windowId?: number): Promise<DetectionResult> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const unavailable = new UserError("This page cannot be scanned. Use the extension action on the active HTTP(S) page.");
  if (tab?.id === undefined || (windowId !== undefined && tab.windowId !== windowId)) throw unavailable;
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content/inject.js"] });
    if (!injection?.documentId) throw unavailable;
    const [scan] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, documentIds: [injection.documentId] },
      func: (scannedAt: string) => {
        const bridge = (globalThis as unknown as { __purqiekDetect?: (input: DetectContext) => DetectionResult }).__purqiekDetect;
        if (!bridge || !/^https?:$/.test(location.protocol)) return null;
        return bridge({ pageUrl: location.href, pageTitle: document.title, scannedAt });
      },
      args: [new Date().toISOString()],
    });
    if (!scan?.result) throw unavailable;
    return scan.result;
  } catch {
    throw unavailable;
  }
}

function diagnostic(payload: ScanPayload, resource: ResourceRecord, code: string): void {
  resource.diagnosticCodes = [...new Set([...(resource.diagnosticCodes ?? []), code])];
  payload.warnings.push({ code, message: "Calendar capture was incomplete.", resourceId: resource.id });
}

async function capture(resourceId: string, bytes: Uint8Array, captureKind: "http-response" | "dom-text", now: string): Promise<OriginalVersion> {
  return {
    id: "", resourceId, source: "", captureKind,
    capturedAt: now, firstSeen: now, lastSeen: now,
    contentType: "text/calendar", encoding: "base64", sha256: await sha256Hex(bytes),
    data: bytesToBase64(bytes), size: bytes.length,
  };
}

async function scanActiveTab(windowId?: number) {
  const { payload, embedded } = await detectActivePage(windowId);
  const originals: OriginalVersion[] = [];
  let remaining = MAX_SCAN_BYTES;
  for (const snapshot of embedded) {
    const bytes = new TextEncoder().encode(snapshot.text);
    if (bytes.length > remaining || bytes.length > 6_000_000) {
      const resource = payload.resources.find((item) => item.id === snapshot.resourceId);
      if (resource) diagnostic(payload, resource, "DOM_ARCHIVE_LIMIT");
      continue;
    }
    remaining -= bytes.length;
    originals.push(await capture(snapshot.resourceId, bytes, "dom-text", payload.scannedAt));
  }
  const budget = { attempts: 0, remaining: MAX_SCAN_BYTES };
  let fetched = 0;
  for (const resource of payload.resources) {
    if (!resource.sourceUrl) continue;
    const skip = resource.sensitiveUrl ? "SENSITIVE_URL_NOT_FETCHED" : skipFetch(resource.sourceUrl, payload.pageUrl, budget);
    if (skip) {
      diagnostic(payload, resource, skip);
      continue;
    }
    try {
      const { bytes, text } = await fetchCalendar(resource.sourceUrl, payload.pageUrl, budget);
      resource.fetchedAt = new Date().toISOString();
      originals.push(await capture(resource.id, bytes, "http-response", resource.fetchedAt));
      fetched++;
      resource.contentAccess = "read";
      resource.contentType = "text/calendar";
      attachFetchedEvents(payload, resource, text);
    } catch (error) {
      resource.contentAccess = error instanceof FetchError ? "inaccessible" : "error";
      diagnostic(payload, resource, error instanceof FetchError ? error.code : "CALENDAR_PROCESSING_FAILED");
    }
  }
  for (const warning of payload.warnings) {
    if (!warning.resourceId) continue;
    const row = payload.resources.find((item) => item.id === warning.resourceId);
    if (row) row.diagnosticCodes = [...new Set([...(row.diagnosticCodes ?? []), warning.code])];
  }
  return commitScan(sanitizeMetadata(payload), originals, new Date().toISOString(), fetched);
}

function attachFetchedEvents(payload: ScanPayload, resource: ResourceRecord, text: string): void {
  const diagnostics: string[] = [];
  const parsed = parseIcsEvents(text, diagnostics);
  payload.candidates = payload.candidates.filter((candidate) => candidate.resourceId !== resource.id);
  payload.evidence = payload.evidence.filter((item) => item.resourceId !== resource.id);
  if (!parsed.length) diagnostics.push("NO_EVENTS_PARSED");
  if (payload.candidates.length + parsed.length > 500) diagnostics.push("SCAN_EVENT_LIMIT");
  const kept = parsed.slice(0, Math.max(0, 500 - payload.candidates.length));
  const coverage = payload.coverage.find((item) => item.resourceId === resource.id);
  if (coverage) {
    coverage.scope = diagnostics.length ? "partial" : "complete";
    coverage.basis = "VEVENT scan of linked calendar response";
  }
  for (const code of diagnostics) diagnostic(payload, resource, code);
  if (kept.length) resource.contentAccess = "parsed";
  const candidateId = idFactory("evt");
  for (const event of kept) {
    const id = candidateId(JSON.stringify([resource.id, "link", event]));
    const candidate: CandidateRecord = {
      id, resourceId: resource.id,
      timeSemantics: event.semantics, evidenceId: "evd_" + id.slice(4),
      detector: { name: DETECTOR_NAME, version: VERSION }, status: event.status, warnings: event.warnings,
      uid: event.uid, recurrenceId: event.recurrenceId, title: event.summary, fields: event.fields,
      start: event.start, end: event.end,
    };
    payload.evidence.push({
      id: candidate.evidenceId, resourceId: resource.id, candidateId: candidate.id,
      sourceKind: "link", pageUrl: resource.pageUrl, textSnippet: resource.sourceUrl?.slice(0, 280),
    });
    payload.candidates.push(candidate);
  }
  payload.stats.eventsFound += kept.length;
}

function downloadText(text: string, filename: string, mime: string): FilePayload {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 32 * 1024 * 1024) throw new UserError("Export exceeds 32 MiB. Try excluding original bytes.");
  return { filename, mime, base64: bytesToBase64(bytes) };
}

async function handleExport(message: Extract<ExtensionRequest, { type: `export-${string}` }>): Promise<FilePayload> {
  const now = new Date().toISOString();
  const prefix = `purqiek-${now.slice(0, 10)}-`;
  if (message.type === "export-original") {
    const version = await loadVersion(message.versionId);
    await verifyOriginal(version);
    return { filename: prefix + version.captureKind + "-" + version.id + ".ics", mime: "text/calendar", base64: version.data };
  }
  if (message.type === "export-bundle") {
    const snapshot = await loadSnapshot(message.includeOriginals === true);
    const selected = selectCollection({
      resources: snapshot.resources, events: snapshot.events, originals: snapshot.originals,
    }, message.selection);
    const bundle = await verifiedBundle({ ...selected, createdAt: now });
    return downloadText(JSON.stringify(bundle, null, 2) + "\n", prefix + "discovery-bundle.json", "application/json");
  }
  const collection = await loadCollection();
  if (message.type === "export-events") {
    const events = buildEventsIcs(collection.events, { now });
    if (events.included.length === 0) throw new UserError("No events are safe to export. Review the exclusions in the Exports tab.");
    return downloadText(events.text, prefix + "events.ics", "text/calendar");
  }
  return downloadText(buildFeedList(collection.resources).text, prefix + "feeds.txt", "text/plain");
}

async function originGranted(target: URL): Promise<boolean> {
  const record = await loadGrant(target.origin);
  if (!record) return false;
  try {
    return await chrome.permissions.contains({ origins: [`${target.origin}/*`] });
  } catch {
    return false;
  }
}

async function handleFetchResource(resourceId: string): Promise<FetchResourceResult> {
  const resource = await loadResource(resourceId);
  if (!resource || !resource.sourceUrl || resource.sensitiveUrl) {
    throw new UserError("This resource has no fetchable calendar URL.");
  }
  if (!grantPattern(resource.sourceUrl)) throw new UserError("Only HTTP(S) calendar links can be fetched.");
  const now = new Date().toISOString();
  const budget = { attempts: 0, remaining: MAX_SCAN_BYTES };
  try {
    const { bytes, meta } = await fetchCalendar(resource.sourceUrl, resource.pageUrl, budget, originGranted);
    const original = { ...(await capture(resource.id, bytes, "http-response", now)), source: meta.finalUrl };
    return await commitFetch(resource, original, meta, now);
  } catch (error) {
    if (error instanceof FetchError) {
      await recordFetchFailure(resource.id, {
        code: error.code, retryable: isRetryable(error.code),
        ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
        at: now,
      });
    }
    throw error;
  }
}

async function handleGrantOrigin(pattern: string): Promise<GrantResult> {
  const origin = pattern.slice(0, -2);
  try {
    if (!(await chrome.permissions.contains({ origins: [pattern] }))) {
      throw new UserError("Access to this origin was not granted.");
    }
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError("Permission check failed. Grant access from the collection view and try again.");
  }
  await setGrant({ origin, grantedAt: new Date().toISOString() });
  return { granted: true };
}

async function handleRevokeOrigin(pattern: string): Promise<RevokeResult> {
  await removeGrant(pattern.slice(0, -2));
  try {
    await chrome.permissions.remove({ origins: [pattern] });
  } catch {
    throw new UserError("Local grant removed. Check this site's access in the browser extension settings.");
  }
  return { revoked: true };
}

async function handleOpenWebcal(resourceId: string): Promise<WebcalOpenResult> {
  const resource = await loadResource(resourceId);
  if (!resource || resource.detectionMethod !== "webcal-link" || !resource.sourceUrl) {
    throw new UserError("This link is not an openable webcal subscription.");
  }
  await recordWebcalOpen(resourceId);
  void chrome.runtime.sendMessage({ type: "collection-changed" }).catch(() => undefined);
  return { resourceId, state: "can-open" };
}

async function handleRestoreVersion(resourceId: string, versionId: string): Promise<RestoreResult> {
  const restore = await restoreVersion(resourceId, versionId, new Date().toISOString());
  void chrome.runtime.sendMessage({ type: "collection-changed" }).catch(() => undefined);
  return { resourceId, restore };
}

async function handleDeleteResources(resourceIds: string[]): Promise<ArchiveOutcomeResult> {
  const outcome = await deleteResources(resourceIds);
  void chrome.runtime.sendMessage({ type: "collection-changed" }).catch(() => undefined);
  return outcome;
}

async function handleStorageUsage(): Promise<ArchiveStatsResult> {
  return archiveStats();
}

async function handleCleanupOrphans(): Promise<ArchiveOutcomeResult> {
  const outcome = await cleanupOrphans();
  void chrome.runtime.sendMessage({ type: "collection-changed" }).catch(() => undefined);
  return outcome;
}

let writing = false;

async function handleRequest(message: ExtensionRequest, windowId?: number) {
  if (message.type === "get-collection") return collectionSummary();
  if (message.type === "fetch-resource") return handleFetchResource(message.resourceId);
  if (message.type === "open-webcal") return handleOpenWebcal(message.resourceId);
  if (message.type === "restore-version") return handleRestoreVersion(message.resourceId, message.versionId);
  if (message.type === "delete-resources") return handleDeleteResources(message.resourceIds);
  if (message.type === "storage-usage") return handleStorageUsage();
  if (message.type === "cleanup-orphans") return handleCleanupOrphans();
  if (message.type === "grant-origin") return handleGrantOrigin(message.pattern);
  if (message.type === "revoke-origin") return handleRevokeOrigin(message.pattern);
  if (message.type !== "scan" && message.type !== "clear") return handleExport(message);
  if (writing) throw new UserError("A scan or clear is in progress. Try again after it finishes.");
  writing = true;
  try {
    const summary = message.type === "scan"
      ? await scanActiveTab(windowId)
      : await clearAll().then(collectionSummary);
    void chrome.runtime.sendMessage({ type: "collection-changed" }).catch(() => undefined);
    return summary;
  } finally {
    writing = false;
  }
}

function describeError(error: unknown): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof DOMException && error.name === "QuotaExceededError") return "Storage quota exceeded. The scan was rolled back.";
  if (error instanceof Error) {
    if (error.message === "DATABASE_UPGRADE_BLOCKED") return "Close other Purqiek views to finish upgrading the collection.";
    if (error.message === "BUNDLE_CAPTURE_LIMIT") return "Too many current captures. Export metadata and download originals individually.";
    if (error.message === "BUNDLE_RECORD_LIMIT") return "This collection exceeds the Discovery Bundle record limit.";
    if (error.message === "RESTORE_UNCHANGED") return "That version is already the current one.";
    if (/^(?:INVALID_|MISSING_)/.test(error.message)) return "Integrity check failed. No file was written.";
  }
  return "The operation failed. Check local storage and try again.";
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (response: ExtensionResponse) => void) => {
  if (!permittedRequest(message, sender, chrome.runtime.id)) {
    sendResponse({ ok: false, error: "Request denied." });
    return false;
  }
  void handleRequest(message, sender.tab?.windowId).then(
    (data) => sendResponse({ ok: true, data }),
    (error: unknown) => sendResponse({ ok: false, error: describeError(error) }),
  );
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});
