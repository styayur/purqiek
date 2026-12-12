import { describe, expect, it } from "vitest";
import { mergeScan } from "../src/storage/merge.js";
import type { StoredCollection } from "../src/storage/merge.js";
import type { ScanPayload } from "../src/shared/types.js";
import { FIXED_TIME, detectFixture } from "./helpers.js";

const EMPTY: StoredCollection = { resources: [], events: [] };

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("mergeScan", () => {
  it("is idempotent for an unchanged rescan", () => {
    const { result } = detectFixture("full-event.html");
    const first = mergeScan(result.payload, EMPTY, FIXED_TIME);
    expect(first.addedEvents).toBe(9);
    expect(first.addedResources).toBe(8);
    const second = mergeScan(clone(result.payload), first.collection, "2026-01-02T00:00:00.000Z");
    expect(second.addedEvents).toBe(0);
    expect(second.collection.events).toHaveLength(9);
    expect(second.collection.resources).toHaveLength(8);
    expect(second.updatedEvents).toBe(9);
  });

  it("upgrades resource access without downgrading stored results", () => {
    const { result } = detectFixture("full-event.html");
    const first = mergeScan(result.payload, EMPTY, FIXED_TIME);
    const pageUrl = result.payload.pageUrl;
    const scanned: ScanPayload = {
      ...clone(result.payload),
      scannedAt: "2026-02-01T00:00:00.000Z",
      resources: result.payload.resources.map((resource) => ({
        ...clone(resource),
        contentAccess: resource.detectionMethod === "link" ? "inaccessible" : resource.contentAccess,
        diagnosticCodes: resource.detectionMethod === "link" ? ["HTTP_404"] : undefined,
      })),
    };
    const second = mergeScan(scanned, first.collection, "2026-02-01T00:00:00.000Z");
    const link = second.collection.resources.find((resource) => resource.detectionMethod === "link");
    expect(link?.contentAccess).not.toBe("inaccessible");
    expect(link?.diagnosticCodes).toContain("HTTP_404");
    expect(second.collection.events.every((event) => event.sources.includes(pageUrl))).toBe(true);
  });

  it("records webcal links as discovered and preserves their open state", () => {
    const { result } = detectFixture("full-event.html");
    const first = mergeScan(result.payload, EMPTY, FIXED_TIME);
    const webcal = first.collection.resources.find((resource) => resource.detectionMethod === "webcal-link");
    expect(webcal?.webcalState).toBe("discovered");
    const second = mergeScan(clone(result.payload), first.collection, "2026-01-02T00:00:00.000Z");
    const rescanned = second.collection.resources.find((resource) => resource.detectionMethod === "webcal-link");
    expect(rescanned?.webcalState).toBe("discovered");
  });

  it("preserves conflicting versions instead of choosing one", () => {
    const { result } = detectFixture("full-event.html");
    const first = mergeScan(result.payload, EMPTY, FIXED_TIME);
    const conflicting = clone(result.payload);
    const target = conflicting.candidates.find((candidate) => candidate.uid === "embedded-utc-1");
    target!.start = { kind: "date-time", value: "2026-11-08T12:00:00Z" };
    target!.title = "Embedded UTC meetup (moved)";
    const second = mergeScan(conflicting, first.collection, "2026-01-03T00:00:00.000Z");
    expect(second.conflicts).toBe(1);
    expect(second.collection.events).toHaveLength(10);
    const versions = second.collection.events.filter((event) => event.uid === "embedded-utc-1");
    expect(versions).toHaveLength(2);
    expect(versions.map((event) => event.start?.value).sort()).toEqual(["2026-11-08T11:00:00Z", "2026-11-08T12:00:00Z"]);
    expect(versions.every((event) => event.conflict)).toBe(true);
    expect(new Set(versions.map((event) => event.conflictGroup)).size).toBe(1);
  });

  it("merges the same UID across pages and records both sources", () => {
    const { result } = detectFixture("full-event.html");
    const first = mergeScan(result.payload, EMPTY, FIXED_TIME);
    const other = clone(result.payload);
    other.pageUrl = "https://events.example.com/pages/other.html";
    other.resources = other.resources.map((resource) => ({ ...resource, pageUrl: other.pageUrl }));
    for (const item of other.evidence) item.pageUrl = other.pageUrl;
    const second = mergeScan(other, first.collection, "2026-01-04T00:00:00.000Z");
    expect(second.addedEvents).toBe(0);
    const embedded = second.collection.events.find((event) => event.uid === "embedded-utc-1");
    expect(embedded?.sources).toEqual(["https://events.example.com/pages/full-event.html", "https://events.example.com/pages/other.html"]);
  });
});
