import { describe, expect, it } from "vitest";
import { parseIcsEvents } from "../src/detectors/embedded-ical.js";
import { fixture } from "./helpers.js";

describe("embedded iCalendar parser", () => {
  const events = parseIcsEvents(fixture("ics/valid.ics"));

  it("parses every VEVENT without inventing times", () => {
    expect(events).toHaveLength(10);
    expect(events.map((event) => event.uid)).toContain("recurring-1");
  });

  it("keeps UTC, date, floating and zoned semantics distinct", () => {
    expect(events.find((event) => event.uid === "utc-meeting-1")?.semantics).toBe("utc");
    expect(events.find((event) => event.uid === "all-day-1")?.semantics).toBe("date");
    expect(events.find((event) => event.uid === "floating-1")?.semantics).toBe("floating");
    const custom = events.find((event) => event.uid === "custom-zone-1");
    expect(custom?.semantics).toBe("zoned");
    expect(custom?.start).toEqual({ kind: "date-time", value: "2026-10-20T09:00:00", timezone: "Custom/Zone" });
    expect(events.find((event) => event.uid === "dst-zone-1")?.start?.timezone).toBe("America/New_York");
  });

  it("preserves recurrence identity and cancellation status", () => {
    const override = events.filter((event) => event.uid === "recurring-1")[1];
    expect(override?.recurrenceId).toBe("2026-11-09T17:00:00Z");
    const cancelled = events.find((event) => event.uid === "cancelled-1");
    expect(cancelled?.status).toBe("cancelled");
  });

  it("reports missing or invalid starts rather than guessing", () => {
    const noStart = events.find((event) => event.uid === "no-start-1");
    expect(noStart?.start).toBeUndefined();
    expect(noStart?.status).toBe("incomplete");
    expect(noStart?.warnings).toContain("missing-start");
    const damaged = parseIcsEvents(fixture("ics/damaged.ics"));
    expect(damaged).toHaveLength(2);
    const invalid = damaged.find((event) => event.uid === "damaged-1");
    expect(invalid?.start).toBeUndefined();
    expect(invalid?.warnings).toContain("invalid-date-time-value");
  });

  it("decodes escaped summary text and retains long values", () => {
    const meeting = events.find((event) => event.uid === "utc-meeting-1");
    expect(meeting?.summary).toContain("comma; semicolon");
    expect(meeting?.summary).toContain("newline");
    const folded = events.find((event) => event.uid === "folded-1");
    expect(folded?.summary?.length).toBeGreaterThan(120);
    const unicode = parseIcsEvents(fixture("ics/unicode.ics"))[0];
    expect(unicode?.summary).toContain("春节聚会 🎉");
  });

  it("caps event output for oversized calendars", () => {
    const huge = `BEGIN:VCALENDAR\n${"BEGIN:VEVENT\nUID:x\nDTSTART:20260101T000000Z\nEND:VEVENT\n".repeat(150)}END:VCALENDAR\n`;
    expect(parseIcsEvents(huge)).toHaveLength(100);
    const oversized = `X`.repeat(2 * 1024 * 1024 + 1);
    expect(parseIcsEvents(oversized)).toHaveLength(0);
  });
});
