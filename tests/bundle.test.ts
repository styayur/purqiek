import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { buildDiscoveryBundle } from "../src/export/discovery-bundle.js";
import { mergeScan } from "../src/storage/merge.js";
import type { OriginalVersion } from "../src/shared/types.js";
import { FIXED_TIME, ROOT, detectFixture } from "./helpers.js";

const schema = JSON.parse(readFileSync(resolve(ROOT, "src/contract/purqiek-discovery-1.schema.json"), "utf8")) as object;

function validator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(schema);
}

describe("buildDiscoveryBundle", () => {
  it("produces a schema-valid bundle from detected and merged data", () => {
    const { result } = detectFixture("full-event.html");
    const { collection } = mergeScan(result.payload, { resources: [], events: [] }, FIXED_TIME);
    const resource = collection.resources.find((item) => item.detectionMethod === "embedded-ical")!;
    const original: OriginalVersion = {
      id: "org_00000001",
      resourceId: resource.id,
      contentType: "text/calendar",
      sha256: "a".repeat(64),
      encoding: "base64",
      data: "QkVHSU46VkNBTEVOREFS",
      size: 15,
      captureKind: "dom-text",
      source: resource.sourceUrl ?? resource.pageUrl,
    };
    const bundle = buildDiscoveryBundle({ ...collection, originals: [original], createdAt: FIXED_TIME });
    const validate = validator();
    const ok = validate(bundle);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
    expect(bundle.schema).toBe("purqiek-discovery/1");
    expect(bundle.generator).toEqual({ name: "purqiek", version: "0.1.0" });
    expect(bundle.eventCandidates).toHaveLength(9);
    expect(bundle.resources).toHaveLength(8);
    expect(bundle.evidence).toHaveLength(9);
    expect(bundle.originals).toHaveLength(1);
    for (const candidate of bundle.eventCandidates) {
      expect(bundle.resources.some((resource) => resource.id === candidate.resourceId)).toBe(true);
      expect(bundle.evidence.some((evidence) => evidence.id === candidate.evidenceId)).toBe(true);
    }
  });

  it("never leaks sensitive query values into the bundle", () => {
    const { result } = detectFixture("full-event.html");
    const { collection } = mergeScan(result.payload, { resources: [], events: [] }, FIXED_TIME);
    const bundle = buildDiscoveryBundle({ ...collection, originals: [], createdAt: FIXED_TIME });
    const serialized = JSON.stringify(bundle);
    expect(serialized).not.toContain("SECRET123");
    expect(bundle.warnings.some((warning) => warning.code === "SENSITIVE_URL_REDACTED")).toBe(true);
  });

  it("records conflicts as warnings while keeping all candidates", () => {
    const { result } = detectFixture("full-event.html");
    const first = mergeScan(result.payload, { resources: [], events: [] }, FIXED_TIME);
    const conflicting = JSON.parse(JSON.stringify(result.payload)) as typeof result.payload;
    conflicting.candidates.find((candidate) => candidate.uid === "embedded-utc-1")!.start = {
      kind: "date-time",
      value: "2026-11-08T12:00:00Z",
    };
    const second = mergeScan(conflicting, first.collection, "2026-01-02T00:00:00.000Z");
    const bundle = buildDiscoveryBundle({ ...second.collection, originals: [], createdAt: FIXED_TIME });
    expect(validator()(bundle)).toBe(true);
    expect(bundle.eventCandidates.filter((candidate) => candidate.uid === "embedded-utc-1")).toHaveLength(2);
    expect(bundle.warnings.some((warning) => warning.code === "CANDIDATE_CONFLICTS")).toBe(true);
  });

  it("keeps stored resources without any candidates", () => {
    const { result } = detectFixture("empty.html");
    const { collection } = mergeScan(result.payload, { resources: [], events: [] }, FIXED_TIME);
    const bundle = buildDiscoveryBundle({ ...collection, originals: [], createdAt: FIXED_TIME });
    expect(validator()(bundle)).toBe(true);
    expect(bundle.resources).toHaveLength(0);
  });
});
