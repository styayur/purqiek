import type { DetectionMethod, RestoreRecord } from "./types.js";
import { isValidOriginPattern } from "./permissions.js";

export interface ScanSummary {
  pageUrl: string;
  pageTitle: string;
  scannedAt: string;
  resources: number;
  candidates: number;
  fetched: number;
  addedEvents: number;
  updatedEvents: number;
  conflicts: number;
  storedEvents: number;
  warnings: string[];
}

export interface CollectionSummary {
  resources: number;
  events: number;
  originals: number;
  lastScan?: ScanSummary;
}

export interface FilePayload {
  filename: string;
  mime: string;
  base64: string;
}

export interface FetchResourceResult {
  resourceId: string;
  fetched: boolean;
  sha256?: string;
  size?: number;
  finalUrl?: string;
}

export interface GrantResult {
  granted: boolean;
}

export interface RevokeResult {
  revoked: boolean;
}

export interface WebcalOpenResult {
  resourceId: string;
  state: "can-open";
}

export interface RestoreResult {
  resourceId: string;
  restore: RestoreRecord;
}

export interface BundleSelection {
  resourceIds?: string[];
  eventIds?: string[];
  versionIds?: string[];
  sourceDomains?: string[];
  detectionMethods?: DetectionMethod[];
}

export interface ArchiveStatsResult {
  resources: number;
  events: number;
  versions: number;
  bytes: number;
  restores: number;
  orphanEvents: number;
  orphanVersions: number;
  orphanRestores: number;
}

export interface ArchiveOutcomeResult {
  removed: { resources: number; events: number; versions: number; restores: number };
  stats: ArchiveStatsResult;
}

export type ExtensionRequest =
  | { type: "scan" }
  | { type: "get-collection" }
  | { type: "export-bundle"; includeOriginals?: boolean; selection?: BundleSelection }
  | { type: "export-events" }
  | { type: "export-feeds" }
  | { type: "export-original"; versionId: string; confirmed: true }
  | { type: "fetch-resource"; resourceId: string }
  | { type: "open-webcal"; resourceId: string }
  | { type: "restore-version"; resourceId: string; versionId: string }
  | { type: "grant-origin"; pattern: string }
  | { type: "revoke-origin"; pattern: string }
  | { type: "delete-resources"; resourceIds: string[] }
  | { type: "storage-usage" }
  | { type: "cleanup-orphans" }
  | { type: "clear" };

export type ExtensionResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

const DETECTION_METHODS: ReadonlySet<string> = new Set([
  "link", "alternate-link", "webcal-link", "embedded-ical", "json-ld", "microdata", "microformats",
]);

function isValidIdList(value: unknown, prefix: "res" | "evt" | "org"): value is string[] {
  const pattern = new RegExp(`^${prefix}_[a-f\\d]{64}$`);
  return Array.isArray(value) && value.length > 0 && value.length <= 1000 &&
    value.every((item) => typeof item === "string" && pattern.test(item));
}

function isValidDomainList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 200 &&
    value.every((item) => typeof item === "string" && /^[a-z0-9.-]{1,253}$/i.test(item) &&
      !item.startsWith(".") && !item.endsWith("."));
}

function isValidBundleSelection(value: unknown): value is BundleSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const selection = value as Record<string, unknown>;
  const keys = Object.keys(selection);
  if (!keys.length || keys.some((key) => !["resourceIds", "eventIds", "versionIds", "sourceDomains", "detectionMethods"].includes(key))) {
    return false;
  }
  for (const key of keys) {
    const field = selection[key];
    if (key === "sourceDomains") {
      if (!isValidDomainList(field)) return false;
    } else if (key === "detectionMethods") {
      if (!Array.isArray(field) || !field.length || field.length > 20 ||
          !field.every((item) => typeof item === "string" && DETECTION_METHODS.has(item))) return false;
    } else if (!isValidIdList(field, key === "resourceIds" ? "res" : key === "eventIds" ? "evt" : "org")) {
      return false;
    }
  }
  return true;
}

export function permittedRequest(
  message: unknown, sender: chrome.runtime.MessageSender, extensionId: string,
): message is ExtensionRequest {
  if (sender.id !== extensionId || (sender.frameId !== undefined && sender.frameId !== 0)) return false;
  const base = `chrome-extension://${extensionId}/`;
  const panel = sender.url === base + "sidepanel.html";
  if (!panel && sender.url !== base + "popup.html") return false;
  if (!message || typeof message !== "object" || !("type" in message)) return false;
  const count = Object.keys(message).length;
  if (message.type === "get-collection" || message.type === "scan") return count === 1;
  if (!panel) return false;
  if (message.type === "export-original") {
    return count === 3 && "versionId" in message && typeof message.versionId === "string" &&
      /^org_[a-f\d]{64}$/.test(message.versionId) && "confirmed" in message && message.confirmed === true;
  }
  if (message.type === "export-bundle") {
    const hasInclude = "includeOriginals" in message && typeof message.includeOriginals === "boolean";
    const hasSelection = "selection" in message && isValidBundleSelection(message.selection);
    return count === 1 || (count === 2 && (hasInclude || hasSelection)) || (count === 3 && hasInclude && hasSelection);
  }
  if (message.type === "fetch-resource" || message.type === "open-webcal") {
    return count === 2 && "resourceId" in message && typeof message.resourceId === "string" &&
      /^res_[a-f\d]{64}$/.test(message.resourceId);
  }
  if (message.type === "restore-version") {
    return count === 3 && "resourceId" in message && typeof message.resourceId === "string" &&
      /^res_[a-f\d]{64}$/.test(message.resourceId) && "versionId" in message && typeof message.versionId === "string" &&
      /^org_[a-f\d]{64}$/.test(message.versionId);
  }
  if (message.type === "delete-resources") {
    return count === 2 && "resourceIds" in message && Array.isArray(message.resourceIds) &&
      message.resourceIds.length > 0 && message.resourceIds.length <= 200 &&
      message.resourceIds.every((id) => typeof id === "string" && /^res_[a-f\d]{64}$/.test(id));
  }
  if (message.type === "grant-origin" || message.type === "revoke-origin") {
    return count === 2 && "pattern" in message && typeof message.pattern === "string" &&
      isValidOriginPattern(message.pattern);
  }
  return count === 1 && (message.type === "export-events" || message.type === "export-feeds" || message.type === "storage-usage" || message.type === "cleanup-orphans" || message.type === "clear");
}
