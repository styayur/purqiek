import { describe, expect, it } from "vitest";
import { selectCollection } from "../src/export/selection.js";
import type { SelectableCollection } from "../src/export/selection.js";
import { mergeScan } from "../src/storage/merge.js";
import type { StoredCollection } from "../src/storage/merge.js";
import { detectFixture, FIXED_TIME } from "./helpers.js";

function collection(): SelectableCollection {
  const { result } = detectFixture("full-event.html");
  const merged = mergeScan(result.payload, { resources: [], events: [] } satisfies StoredCollection, FIXED_TIME);
  return { resources: merged.collection.resources, events: merged.collection.events, originals: [] };
}

function domainsOf(input: SelectableCollection): string[] {
  return [...new Set(input.resources.map((resource) => {
    try {
      return new URL(resource.sourceUrl ?? resource.pageUrl).hostname;
    } catch {
      return "";
    }
  }))];
}

describe("selectCollection", () => {
  it("returns the input unchanged when no filter is given", () => {
    const input = collection();
    expect(selectCollection(input)).toBe(input);
    expect(selectCollection(input, {})).toBe(input);
  });

  it("filters resources by source domain and detection method", () => {
    const input = collection();
    const domains = domainsOf(input);
    expect(domains).toContain("calendar.example.com");
    const webcalOnly = selectCollection(input, { sourceDomains: ["calendar.example.com"] });
    expect(webcalOnly.resources.length).toBeGreaterThan(0);
    expect(webcalOnly.resources.every((resource) =>
      new URL(resource.sourceUrl ?? resource.pageUrl).hostname === "calendar.example.com")).toBe(true);
    const linksOnly = selectCollection(input, { detectionMethods: ["json-ld"] });
    expect(linksOnly.resources.every((resource) => resource.detectionMethod === "json-ld")).toBe(true);
    expect(linksOnly.events.every((event) => linksOnly.resources.some((resource) => resource.id === event.resourceId))).toBe(true);
  });

  it("keeps referential integrity when events are selected explicitly", () => {
    const input = collection();
    const target = input.events.slice(0, 2).map((event) => event.id);
    const selected = selectCollection(input, { eventIds: target });
    expect(selected.events.map((event) => event.id).sort()).toEqual([...target].sort());
    expect(selected.events.every((event) => selected.resources.some((resource) => resource.id === event.resourceId))).toBe(true);
  });

  it("filters originals by version id within selected resources", () => {
    const input = collection();
    const resource = input.resources[0]!;
    const original = {
      id: "org_" + "a".repeat(64), resourceId: resource.id, contentType: "text/calendar" as const,
      sha256: "b".repeat(64), encoding: "base64" as const, data: "YWJj", size: 3,
      captureKind: "http-response" as const, source: resource.sourceUrl ?? resource.pageUrl,
    };
    const withBytes = { ...input, originals: [original] };
    expect(selectCollection(withBytes, { versionIds: [original.id], resourceIds: [resource.id] }).originals).toEqual([original]);
    expect(selectCollection(withBytes, { versionIds: ["org_" + "c".repeat(64)] }).originals).toEqual([]);
  });

  it("rejects a selected event whose resource is missing from the collection", () => {
    const input = collection();
    const event = input.events[0]!;
    const broken = { ...input, resources: input.resources.filter((resource) => resource.id !== event.resourceId) };
    expect(() => selectCollection(broken, { eventIds: [event.id] })).toThrow("INVALID_EVENT_REFERENCE");
  });
});