import { describe, expect, it } from "vitest";
import { compareVersions } from "../src/export/version-diff.js";
import { fixture } from "./helpers.js";

const before = fixture("ics/diff-before.ics");
const after = fixture("ics/diff-after.ics");

describe("compareVersions", () => {
  it("reports digest, size and a livable raw diff", () => {
    const result = compareVersions(
      { id: "org_a", sha256: "a".repeat(64), size: before.length, text: before },
      { id: "org_b", sha256: "b".repeat(64), size: after.length, text: after },
    );
    expect(result.rawEqual).toBe(false);
    expect(result.before).toEqual({ id: "org_a", sha256: "a".repeat(64), size: before.length });
    const removed = result.rawDiff.filter((line) => line.kind === "removed").map((line) => line.text);
    const added = result.rawDiff.filter((line) => line.kind === "added").map((line) => line.text);
    expect(removed).toContain("UID:removed-1");
    expect(added).toContain("UID:added-1");
    expect(result.rawDiff.filter((line) => line.kind === "same").length).toBeGreaterThan(0);
  });

  it("sees component additions, removals and property-level modifications", () => {
    const result = compareVersions(
      { id: "org_a", sha256: "a".repeat(64), size: before.length, text: before },
      { id: "org_b", sha256: "b".repeat(64), size: after.length, text: after },
    );
    expect(result.components.parseable).toBe(true);
    expect(result.components.addedEvents).toEqual(["added-1"]);
    expect(result.components.removedEvents).toEqual(["removed-1"]);
    expect(result.components.modifiedEvents).toHaveLength(1);
    const shared = result.components.modifiedEvents[0]!;
    expect(shared.uid).toBe("shared-1");
    expect(shared.changes.map((change) => change.property)).toEqual(["DTSTART", "DTEND", "RRULE"]);
    expect(shared.changes[0]).toEqual({ property: "DTSTART", before: "20260920T160000Z", after: "20260921T160000Z" });
  });

  it("marks identical versions with no diff and stays honest about unparseable bytes", () => {
    const same = compareVersions(
      { id: "org_a", sha256: "a".repeat(64), size: before.length, text: before },
      { id: "org_b", sha256: "a".repeat(64), size: before.length, text: before },
    );
    expect(same.rawEqual).toBe(true);
    expect(same.rawDiff).toEqual([]);
    expect(same.components.parseable).toBe(true);

    const damaged = compareVersions(
      { id: "org_a", sha256: "a".repeat(64), size: 1, text: "BEGIN:VCALENDAR" },
      { id: "org_b", sha256: "b".repeat(64), size: 3, text: before },
    );
    expect(damaged.rawEqual).toBe(false);
    expect(damaged.components.parseable).toBe(false);
    expect(damaged.components.note).toMatch(/raw text diff/);
    expect(damaged.rawDiff.length).toBeGreaterThan(0);
  });
});