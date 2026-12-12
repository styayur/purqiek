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

export type ExtensionRequest =
  | { type: "scan" }
  | { type: "get-collection" }
  | { type: "export-bundle"; includeOriginals?: boolean }
  | { type: "export-events" }
  | { type: "export-feeds" }
  | { type: "export-original"; versionId: string; confirmed: true }
  | { type: "fetch-resource"; resourceId: string }
  | { type: "open-webcal"; resourceId: string }
  | { type: "grant-origin"; pattern: string }
  | { type: "revoke-origin"; pattern: string }
  | { type: "clear" };

export type ExtensionResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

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
    return count === 1 || (count === 2 && "includeOriginals" in message && typeof message.includeOriginals === "boolean");
  }
  if (message.type === "fetch-resource" || message.type === "open-webcal") {
    return count === 2 && "resourceId" in message && typeof message.resourceId === "string" &&
      /^res_[a-f\d]{64}$/.test(message.resourceId);
  }
  if (message.type === "grant-origin" || message.type === "revoke-origin") {
    return count === 2 && "pattern" in message && typeof message.pattern === "string" &&
      isValidOriginPattern(message.pattern);
  }
  return count === 1 && (message.type === "export-events" || message.type === "export-feeds" || message.type === "clear");
}
