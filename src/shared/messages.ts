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

export type ExtensionRequest =
  | { type: "scan" }
  | { type: "get-collection" }
  | { type: "export-bundle"; includeOriginals?: boolean }
  | { type: "export-events" }
  | { type: "export-feeds" }
  | { type: "export-original"; versionId: string; confirmed: true }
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
  return count === 1 && (message.type === "export-events" || message.type === "export-feeds" || message.type === "clear");
}
