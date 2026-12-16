import { fixture } from "./helpers.js";
import { describe, expect, it } from "vitest";
import { buildEventsIcs } from "../src/export/event-ics.js";
import { buildFeedList } from "../src/export/feed-list.js";
import type { StoredEvent, StoredResource } from "../src/shared/types.js";

const NOW = "2026-01-01T00:00:00Z";
const BASE = {
  resourceId: "res_00000001",
  evidenceId: "evd_00000001",
  detector: { name: "purqiek", version: "0.1.0" },
  status: "confirmed" as const,
  warnings: [] as string[],
  conflict: false,
  sources: ["https://events.example.com/page"],
  firstSeen: NOW,
  lastSeen: NOW,
};

let counter = 0;
function event(overrides: Partial<StoredEvent>): StoredEvent {
  counter += 1;
  const id = overrides.id ?? `evt_test${String(counter).padStart(4, "0")}`;
  return {
    ...BASE,
    id,
    identityKey: overrides.identityKey ?? `test|${id}`,
    fingerprint: overrides.fingerprint ?? `fp|${id}`,
    timeSemantics: "utc",
    uid: `uid-${id}`,
    start: { kind: "date-time", value: "2026-09-12T18:30:00Z" },
    ...overrides,
  };
}

describe("buildEventsIcs", () => {
  it("writes UTC, offset, floating, zoned and all-day times faithfully", () => {
    const { text } = buildEventsIcs(
      [
        event({ uid: "utc-1", start: { kind: "date-time", value: "2026-09-13T08:00:00Z" } }),
        event({
          uid: "offset-1",
          timeSemantics: "offset",
          start: { kind: "date-time", value: "2026-09-12T18:30:00-04:00", offset: "-04:00" },
        }),
        event({ uid: "floating-1", timeSemantics: "floating", start: { kind: "date-time", value: "2026-09-12T18:30:00" } }),
        event({
          uid: "zoned-1",
          fields: { vtimezone: fixture("ics/zone-new-york.ics").trim() },
          timeSemantics: "zoned",
          start: { kind: "date-time", value: "2026-09-12T18:30:00", timezone: "America/New_York" },
        }),
        event({ uid: "date-1", timeSemantics: "date", start: { kind: "date", value: "2026-09-12" } }),
      ],
      { now: NOW },
    );
    expect(text).toContain("DTSTART:20260913T080000Z");
    expect(text).toContain("DTSTART:20260912T223000Z");
    expect(text).toContain("DTSTART:20260912T183000\r\n");
    expect(text).not.toContain("DTSTART:20260912T183000Z\r\n");
    expect(text).toContain("DTSTART;TZID=America/New_York:20260912T183000");
    expect(text).toContain("DTSTART;VALUE=DATE:20260912");
    expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("excludes unsafe times with explicit reasons", () => {
    const result = buildEventsIcs(
      [
        event({ uid: "no-start", start: undefined }),
        event({ uid: "bad", start: { kind: "date-time", value: "next thursday" } }),
        event({ uid: "zoned-no-tz", timeSemantics: "zoned", start: { kind: "date-time", value: "2026-09-12T18:30:00" } }),
        event({ uid: "unknown-semantics", timeSemantics: "unknown" }),
      ],
      { now: NOW },
    );
    expect(result.included).toHaveLength(0);
    expect(result.excluded.map((item) => item.code).sort()).toEqual(["INVALID_TIME", "NO_START", "UNSAFE_TIME", "ZONED_WITHOUT_TIMEZONE"]);
    expect(result.excluded.every((item) => item.reason.length > 0)).toBe(true);
  });

  it("excludes duplicate UID/RECURRENCE-ID pairs deterministically", () => {
    const result = buildEventsIcs(
      [
        event({ uid: "same-uid" }),
        event({ uid: "same-uid" }),
        event({ uid: "same-uid", recurrenceId: "2026-09-19T18:30:00Z" }),
      ],
      { now: NOW },
    );
    expect(result.included).toHaveLength(2);
    expect(result.excluded).toHaveLength(1);
    expect(result.excluded[0]?.code).toBe("DUPLICATE_UID");
  });

  it("keeps cancelled events and marks postponed/rescheduled without inventing STATUS", () => {
    const result = buildEventsIcs(
      [event({ uid: "cancelled", status: "cancelled" }), event({ uid: "postponed", status: "postponed" })],
      { now: NOW },
    );
    expect(result.text).toContain("STATUS:CANCELLED");
    expect(result.text).toContain("X-PURQIEK-STATUS:POSTPONED");
    expect(result.text).not.toContain("STATUS:TENTATIVE");
  });

  it("escapes text and folds long lines at 75 octets without splitting UTF-8", () => {
    const longTitle = `Comma, semicolon; slash\\ newline\n${"長".repeat(80)} ${"x".repeat(80)}`;
    const { text } = buildEventsIcs([event({ uid: "escape-1", title: longTitle })], { now: NOW });
    const rawLines = text.split("\r\n");
    const encoder = new TextEncoder();
    for (const line of rawLines) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = rawLines.join("\r\n").replace(/\r\n[ \t]/g, "");
    expect(unfolded).toContain("SUMMARY:Comma\\, semicolon\\; slash\\\\ newline\\n");
    const summaryLine = unfolded.split("\r\n").find((line) => line.startsWith("SUMMARY:"));
    expect(summaryLine).toBe(`SUMMARY:${longTitle.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n")}`);
  });

  it("synthesizes a deterministic UID only when the source lacks one", () => {
    const source = event({ uid: undefined });
    const first = buildEventsIcs([source], { now: NOW }).text;
    const second = buildEventsIcs([source], { now: NOW }).text;
    expect(first).toBe(second);
    expect(first).toMatch(/UID:purqiek-[0-9a-f]{8}@purqiek\.invalid/);
  });
});

describe("buildFeedList", () => {
  it("lists discovered links only, with sanitized URLs", () => {
    const resources: StoredResource[] = [
      {
        id: "res_00000001",
        identityKey: "url|https://example.com/feed.ics",
        resourceType: "calendar-file",
        detectionMethod: "link",
        sourceKind: "url",
        title: "Team feed",
        sourceUrl: "https://example.com/feed.ics?token=redacted",
        sensitiveUrl: true,
        pageUrl: "https://example.com/page",
        contentAccess: "not-read",
        coverageId: "cov_00000001",
        sources: ["https://example.com/page"],
        firstSeen: NOW,
        lastSeen: NOW,
      },
      {
        id: "res_00000002",
        identityKey: "page|embedded",
        resourceType: "embedded-calendar",
        detectionMethod: "embedded-ical",
        sourceKind: "page",
        pageUrl: "https://example.com/page",
        contentAccess: "parsed",
        coverageId: "cov_00000002",
        sources: ["https://example.com/page"],
        firstSeen: NOW,
        lastSeen: NOW,
      },
    ];
    const feeds = buildFeedList(resources);
    expect(feeds.count).toBe(1);
    expect(feeds.text).toContain("https://example.com/feed.ics?token=redacted");
    expect(feeds.text).toContain("Links only");
    expect(feeds.text).not.toContain("redactedToken");
  });
});
