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
  | { type: "export-bundle" }
  | { type: "export-events" }
  | { type: "export-feeds" }
  | { type: "export-original"; resourceId: string }
  | { type: "clear" };

export type ExtensionResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: string };
