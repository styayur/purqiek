import { describe, expect, it } from "vitest";
import { planArchiveDeletion, planOrphanCleanup } from "../src/storage/archive-cleanup.js";
import { mergeScan } from "../src/storage/merge.js";
import type { StoredCollection } from "../src/storage/merge.js";
import type { RestoreRecord, VersionInfo } from "../src/shared/types.js";
import { detectFixture, FIXED_TIME } from "./helpers.js";

function collection() {
  const { result } = detectFixture("full-event.html");
  const merged = mergeScan(result.payload, { resources: [], events: [] } satisfies StoredCollection, FIXED_TIME);
  const versions: VersionInfo[] = merged.collection.resources
    .filter((resource, index) => index === 0)
    .map((resource) => ({
      id: `org_${"a".repeat(64)}`, resourceId: resource.id, contentType: "text/calendar",
      sha256: "b".repeat(64), encoding: "base64", size: 3, captureKind: "http-response",
      source: resource.sourceUrl ?? resource.pageUrl, capturedAt: FIXED_TIME, firstSeen: FIXED_TIME, lastSeen: FIXED_TIME,
    }));
  const restores: RestoreRecord[] = [{
    id: "rst_" + "c".repeat(64), resourceId: merged.collection.resources[0]!.id,
    toVersionId: versions[0]!.id, after: versions[0]!.sha256, at: FIXED_TIME,
  }];
  return { ...merged.collection, versions, restores };
}

describe("archive planners", () => {
  it("plans a cascading delete for selected resources only", () => {
    const input = collection();
    const target = input.resources[0]!.id;
    const plan = planArchiveDeletion(input.resources, input.events, input.versions, input.restores, [target]);
    expect(plan.resourceKeys).toHaveLength(1);
    expect(plan.eventKeys).toEqual(input.events.filter((event) => event.resourceId === target).map((event) => event.identityKey));
    expect(plan.versionIds).toEqual(input.versions.filter((version) => version.resourceId === target).map((version) => version.id));
    expect(plan.restoreIds).toEqual([input.restores[0]!.id]);
  });

  it("rejects a delete target that is not a stored resource", () => {
    const input = collection();
    expect(() => planArchiveDeletion(input.resources, input.events, input.versions, input.restores, ["res_" + "f".repeat(64)]))
      .toThrow("INVALID_DELETE_TARGET");
  });

  it("finds orphaned events, versions and restores without touching resources", () => {
    const input = collection();
    const missingId = "res_" + "e".repeat(64);
    const orphanEvents = input.events.slice(0, 1).map((event) => ({ ...event, resourceId: missingId }));
    const orphanVersions = input.versions.slice(0, 1).map((version) => ({ ...version, resourceId: missingId }));
    const orphanRestores = input.restores.map((restore) => ({ ...restore, resourceId: missingId }));
    const plan = planOrphanCleanup(input.resources, orphanEvents, orphanVersions, orphanRestores);
    expect(plan.resourceKeys).toEqual([]);
    expect(plan.eventKeys).toEqual(orphanEvents.map((event) => event.identityKey));
    expect(plan.versionIds).toEqual(orphanVersions.map((version) => version.id));
    expect(plan.restoreIds).toEqual(orphanRestores.map((restore) => restore.id));
  });
});