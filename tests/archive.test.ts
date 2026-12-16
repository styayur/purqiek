import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { digestId } from "../src/detectors/ids.js";
import { buildDiscoveryBundle, verifyOriginal } from "../src/export/discovery-bundle.js";
import { permittedRequest } from "../src/shared/messages.js";
import { redactText, sanitizeMetadata, sanitizeUrl } from "../src/shared/url.js";
import { candidateFingerprint, mergeScan, remapOriginals } from "../src/storage/merge.js";
import { detectFixture, FIXED_TIME } from "./helpers.js";

const empty = { resources: [], events: [] };
const raw = "example-sealed-value";
const uid = "same-uid";

describe("metadata privacy", () => {
  it.each(["access_token", "refresh_token", "sessionid", "jwt", "signature", "auth_token", "api%255Fkey", "%61uthToken", "X-Amz-Signature"])(
    "redacts %s in metadata before storage and export",
    (key) => {
      const url = "https://user:pass@example.org/?x=1&" + key + "=" + raw + "#fragment";
      const safe = sanitizeUrl(url);
      expect(safe?.sensitive).toBe(true);
      expect(safe?.url).not.toMatch(/user|pass|sealed|fragment/);
      const item = { pageUrl: url, nested: [{ textSnippet: JSON.stringify({ url }), title: "see " + url }] };
      expect(JSON.stringify(sanitizeMetadata(item))).not.toMatch(/user|pass|sealed|fragment/);
      expect(redactText(encodeURIComponent(url))).not.toContain(raw);
    },
  );

  it("fails closed on malformed, encoded and nested values", () => {
    for (const url of [
      "https://example.org/#" + raw, "https://example.org/?q=foo%26jwt%3D" + raw,
      "https://example.org/?jwt%3D" + raw, "https://example.org/?sig=%xx" + raw,
      "https://@/bad?token=" + raw, "broken?api_key=" + raw, "https://example.org/?a=1;refresh_token=" + raw,
    ]) {
      expect(sanitizeUrl(url)?.sensitive).toBe(true);
      expect(sanitizeUrl(url)?.url).not.toContain(raw);
      expect(redactText(url)).not.toContain(raw);
    }
  });

  it("rejects non-extension pages, unexpected fields, wrong senders and unconfirmed exports", () => {
    const panel = { id: "abc", url: "chrome-extension://abc/sidepanel.html" };
    const popup = { ...panel, url: "chrome-extension://abc/popup.html" };
    const versionId = "org_" + "a".repeat(64);
    expect(permittedRequest({ type: "scan" }, popup, "abc")).toBe(true);
    expect(permittedRequest({ type: "clear" }, panel, "abc")).toBe(true);
    expect(permittedRequest({ type: "clear" }, popup, "abc")).toBe(false);
    expect(permittedRequest({ type: "scan", url: "https://example.org/" }, panel, "abc")).toBe(false);
    expect(permittedRequest({ type: "scan" }, { ...panel, frameId: 2 }, "abc")).toBe(false);
    expect(permittedRequest({ type: "scan" }, { ...panel, id: "other" }, "abc")).toBe(false);
    expect(permittedRequest({ type: "scan" }, { ...panel, url: "https://example.org" }, "abc")).toBe(false);
    expect(permittedRequest({ type: "export-original", versionId }, panel, "abc")).toBe(false);
    expect(permittedRequest({ type: "export-original", versionId, confirmed: true }, panel, "abc")).toBe(true);
  });
});

describe("stable resource and event identities", () => {
  it("matches independent SHA-256 across padding boundaries, UTF-8 and a known former FNV collision", () => {
    for (const sample of ["", "abc", "lzjxve", "jawuyo", "会議📆", ...[55, 56, 63, 64, 65, 119, 120, 1000].map((n) => "x".repeat(n))]) {
      expect(digestId(sample)).toBe(createHash("sha256").update(sample).digest("hex"));
    }
    expect(digestId("lzjxve")).not.toBe(digestId("jawuyo"));
  });

  it("remaps all incoming references after insertion and preserves distinct same-name embedded calendars", () => {
    const { payload } = detectFixture("identity.html");
    const a = mergeScan(payload, empty, FIXED_TIME);
    expect(a.collection.resources.filter((r) => r.detectionMethod === "embedded-ical")).toHaveLength(2);
    expect(a.collection.events.filter((event) => event.uid === uid)).toHaveLength(2);
    const privateIds = a.collection.events.filter((event) => event.warnings.includes("redacted-uid"));
    expect(privateIds).toHaveLength(2);
    expect(privateIds.every((event) => !event.uid)).toBe(true);
    expect(new Set(privateIds.map((event) => event.id)).size).toBe(2);
    expect(a.collection.events.every((event) => !event.conflict)).toBe(true);
    expect(a.collection.resources.filter((r) => r.sensitiveUrl)).toHaveLength(2);
    const repeat = structuredClone(payload);
    const resource = repeat.resources.find((row) => row.sourceUrl?.endsWith("/a.ics"))!;
    const prior = resource.id;
    resource.id = "res_12345678";
    for (const row of [...repeat.candidates, ...repeat.coverage, ...repeat.evidence]) {
      if (row.resourceId === prior) row.resourceId = resource.id;
    }
    repeat.resources.reverse();
    repeat.candidates.reverse();
    const b = mergeScan(repeat, a.collection, FIXED_TIME);
    expect(b.addedResources).toBe(0);
    expect(b.addedEvents).toBe(0);
    expect(b.resourceIdMap.get(resource.id)).toBe(a.resourceIdMap.get(prior));
    const original = {
      id: "", resourceId: resource.id, sha256: digestId("abc"), data: "YWJj", size: 3, encoding: "base64" as const,
      contentType: "text/calendar" as const, captureKind: "http-response" as const, capturedAt: FIXED_TIME, source: "",
    };
    const versions = remapOriginals([original], b);
    const bundle = buildDiscoveryBundle({ ...b.collection, originals: versions, createdAt: FIXED_TIME });
    expect(bundle.originals[0]?.resourceId).toBe(a.resourceIdMap.get(prior));
    expect(bundle.evidence.every((item) => bundle.eventCandidates.some((row) => item.candidateId === row.id && item.id === row.evidenceId && item.resourceId === row.resourceId))).toBe(true);
    expect(JSON.stringify(bundle)).not.toContain(raw);
    const broken = structuredClone(b.collection);
    broken.events[0]!.resourceId = "res_ffffffff";
    expect(() => buildDiscoveryBundle({ ...broken, originals: [], createdAt: FIXED_TIME })).toThrow("INVALID_EVIDENCE_REFERENCE");
  });

  it("distinguishes end zone, offset, UID, recurrence identity and rules, without relying on object key order", () => {
    const { payload } = detectFixture("identity.html");
    const base = { ...payload.candidates[0]!, end: { kind: "date-time" as const, value: "2026-06-07T12:00:00", timezone: "Europe/Berlin" } };
    const changed = [
      { end: { ...base.end, timezone: "America/New_York" } }, { end: { ...base.end, offset: "-04:00" } },
      { uid: "other" }, { recurrenceId: "2026-06-07" }, { fields: { rrule: "FREQ=DAILY" } },
    ];
    for (const patch of changed) expect(candidateFingerprint({ ...base, ...patch })).not.toBe(candidateFingerprint(base));
    expect(candidateFingerprint({ ...base, fields: { a: "1", b: "2" } })).toBe(candidateFingerprint({ ...base, fields: { b: "2", a: "1" } }));
  });

  it("verifies bytes independently before exporting a capture", async () => {
    const record = {
      id: "org_12345678", resourceId: "res_12345678", contentType: "text/calendar" as const,
      sha256: digestId("abc"), size: 3, encoding: "base64" as const, data: "YWJj",
    };
    await expect(verifyOriginal(record)).resolves.toBeUndefined();
    for (const change of [{ size: 4 }, { data: "YWJj\n" }, { data: "not base64!" }, { sha256: "0".repeat(64) }]) {
      await expect(verifyOriginal({ ...record, ...change })).rejects.toThrow();
    }
  });
});
