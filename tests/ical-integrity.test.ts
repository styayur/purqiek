import { describe, expect, it } from "vitest";
import { parseIcsEvents } from "../src/detectors/embedded-ical.js";
import { buildEventsIcs } from "../src/export/event-ics.js";
import { digestId } from "../src/detectors/ids.js";
import type { StoredEvent } from "../src/shared/types.js";
import { FIXED_TIME, fixture } from "./helpers.js";

const calendar = fixture("ics/extended.ics");
const feed = fixture("site/site-feed.ics");
const run = (events: StoredEvent[]) => buildEventsIcs(events, { now: FIXED_TIME });

function inspect(source: string) {
  const notes: string[] = [];
  const events = parseIcsEvents(source, notes).map((item, index): StoredEvent => ({
    ...item,
    id: "evt_" + index, resourceId: "res_fixture", evidenceId: "evd_" + index,
    title: item.summary, timeSemantics: item.semantics, detector: { name: "fixture", version: "0.1.0" },
    firstSeen: FIXED_TIME, lastSeen: FIXED_TIME, sources: [], conflict: false,
    identityKey: digestId("identity" + index), fingerprint: digestId("event" + index),
  }));
  return { events, notes, ...run(events) };
}

describe("bounded component scopes", () => {
  it("never promotes nested content to an event", () => {
    const nested = calendar.replace("BEGIN:VEVENT", "BEGIN:VTODO\nBEGIN:VEVENT").replace("END:VEVENT", "END:VEVENT\nEND:VTODO");
    const scan = inspect(nested);
    expect(scan.notes).toContain("ICS_INVALID_NESTING");
    expect(scan.events.map(e => e.status)).toEqual(["cancelled"]);
    expect(scan.text).not.toContain("RRULE:");
    expect(inspect(calendar.replace("BEGIN:VCALENDAR", "")).events).toHaveLength(0);
  });

  it("reports incomplete, misnested and deeply nested structures", () => {
    const broken = inspect(calendar.replace("END:VCALENDAR", ""));
    expect(broken.notes).toContain("ICS_INCOMPLETE");
    expect(broken.events).toHaveLength(2);
    expect(broken.included).toEqual([]);
    expect(inspect(calendar.replace("END:VEVENT", "END:VTODO")).notes).toContain("ICS_INVALID_NESTING");
    expect(inspect(calendar.replace("BEGIN:VEVENT", "BEGIN:VALARM\n".repeat(32))).notes).toContain("ICS_LIMIT");
    expect(inspect("日".repeat(720000)).notes).toContain("ICS_LIMIT");
  });

  it("keeps all four events from the live HTTP fixture", () => {
    const result = inspect(feed);
    expect(result.notes).toEqual([]);
    expect(result.included).toHaveLength(4);
    expect(result.text.match(/BEGIN:VEVENT/g)).toHaveLength(4);
    expect(result.text.match(/BEGIN:VTIMEZONE/g)).toHaveLength(1);
    expect(result.text).toContain("DTSTART;TZID=Custom/Office:20260923T090000");
    expect(result.text).toContain("STATUS:CANCELLED");
  });

  it("resolves forward references without crossing calendar boundaries", () => {
    const zone = feed.match(/BEGIN:VTIMEZONE[\s\S]+?END:VTIMEZONE\r?\n/)![0];
    const moved = feed.replace(zone, "").replace("END:VCALENDAR", zone + "END:VCALENDAR");
    expect(inspect(moved).included).toHaveLength(4);
    const stream = parseIcsEvents(feed + "\n" + feed.replace(zone, ""));
    expect(stream[3]?.fields?.vtimezone).toBeDefined();
    expect(stream[7]?.warnings).toContain("missing-vtimezone");
    expect(stream[7]?.fields?.vtimezone).toBeUndefined();
    expect(inspect(feed.replace(zone, zone + zone)).notes).toContain("INVALID_VTIMEZONE");
  });

  it.each([
    ["19700101T000000", "19700101T000000,19710101T000000"],
    ["19700101T000000", "19700101T000000Z"],
    ["19700101T000000", "19700230T000000"],
    ["+0800", "+2400"], ["+0800", "-0000"],
    ["TZOFFSETTO:", "TZOFFSETFROM:"],
    ["END:STANDARD", "RRULE:FREQ=YEARLY;BYMONTH=13;BYDAY=1SU\nEND:STANDARD"],
    ["END:STANDARD", "RRULE:FREQ=YEARLY;BYMONTH=1;BYDAY=1SU\nEND:STANDARD"],
  ])("excludes malformed timezone fields %s → %s", (before, after) => {
    const result = inspect(feed.replace(before, after));
    expect(result.notes).toContain("INVALID_VTIMEZONE");
    expect(result.excluded.map(e => e.id)).toEqual(["evt_3"]);
    expect(result.text).not.toContain("Custom/Office");
  });
});

describe("event time and recurrence projection", () => {
  function zonedInterval(start: string, end: string, zone = fixture("ics/zone-new-york.ics").trim()) {
    return inspect(feed.replace(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE/, zone)
      .replace("DTSTART;TZID=Custom/Office:20260923T090000",
        "DTSTART;TZID=America/New_York:" + start + "\nDTEND;TZID=America/New_York:" + end));
  }

  it.each(["20240310T031500", "20240310T033000"])("omits a spring gap interval ending %s", end => {
    const result = zonedInterval("20240310T023000", end);
    expect(result.notes).toContain("ICS_PARTIAL_EVENT");
    expect(result.events[3]?.warnings).toContain("unsupported-zoned-interval");
    expect(result.included).toHaveLength(3);
    expect(result.excluded.map(e => e.id)).toEqual(["evt_3"]);
    expect(result.text).not.toContain("America/New_York");
    const rechecked = run([{ ...result.events[3]!, warnings: [] }]);
    expect(rechecked.excluded[0]?.code).toBe("UNSAFE_TIME");
  });

  it("keeps short intervals away from transitions and intervals longer than the full offset spread", () => {
    expect(zonedInterval("20240310T015959", "20240310T030000").included).toHaveLength(4);
    expect(zonedInterval("20240310T090000", "20240310T090001").included).toHaveLength(4);
    expect(zonedInterval("20240317T023000", "20240317T023100").included).toHaveLength(4);
    expect(inspect(feed.replace("20260923T090000", "20260923T090000\nDTEND;TZID=Custom/Office:20260923T090001")).included).toHaveLength(4);
  });

  it("checks explicit RDATE onsets and signed offsets precise to the second", () => {
    const zone = fixture("ics/zone-new-york.ics").trim()
      .replace("RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "RDATE:20240317T020000")
      .replaceAll("-0400", "-045959");
    expect(zonedInterval("20240317T020000", "20240317T020001", zone).included).toHaveLength(3);
    expect(zonedInterval("20240317T020000", "20240317T020002", zone).included).toHaveLength(4);
  });

  it("checks the previous year's last weekday when a shift crosses New Year", () => {
    const zone = fixture("ics/zone-new-york.ics").trim()
      .replace("19700308T020000", "19701227T233000")
      .replace("BYMONTH=3;BYDAY=2SU", "BYMONTH=12;BYDAY=-1SU");
    expect(zonedInterval("20240101T001500", "20240101T003000", zone).included).toHaveLength(3);
    expect(zonedInterval("20250101T001500", "20250101T003000", zone).included).toHaveLength(4);
  });

  it.each([
    ["PT1H30M", "PT1H2S"], ["PT1H30M", "P1W2D"], ["PT1H30M", "PT0M"], ["PT1H30M", "P9999999999999999D"],
    ["DURATION:", "DURATION;VALUE=DATE:"], ["DURATION:", "DURATION;TZID=Invalid:"],
    ["DURATION:", "DTEND:20261214T110000Z\nDURATION:"],
    ["DURATION:PT1H30M", "DTEND;VALUE=DATE:20261215"], ["DURATION:PT1H30M", "DTEND:20261214T090000Z"],
    ["RRULE:", "RRULE;VALUE=DATE:"], ["BYDAY=MO", "BYDAY=WE"], ["COUNT=4", "COUNT=0"], ["COUNT=4", "COUNT=4;COUNT=1"],
    ["COUNT=4", "COUNT=4;UNTIL=20270120T090000Z"], ["COUNT=4", "UNTIL=20270120T090000"],
    ["RDATE:", "RDATE;VALUE=PERIOD:"], ["RDATE:", "RDATE;VALUE=DATE:"], ["RDATE:", "RDATE;TZID=Test:"],
    ["RDATE:", "RDATE;VALUE=PERIOD:20270108T090000Z/"],
    ["EXDATE:", "EXDATE;VALUE=TEXT:"], ["SUMMARY:", "SUMMARY;LANGUAGE=en:"],
  ])("diagnoses and rejects %s → %s without losing a sibling", (before, after) => {
    const result = inspect(calendar.replace(before, after));
    expect(result.notes).toContain("ICS_PARTIAL_EVENT");
    expect(result.excluded.map(e => e.id)).toEqual(["evt_0"]);
    expect(result.included).toEqual(["evt_1"]);
  });

  it("validates positive PERIOD forms and inclusive UTC UNTIL", () => {
    const input = calendar.replace("COUNT=4", "UNTIL=20270104T090000Z")
      .replace("RDATE:", "RDATE;VALUE=PERIOD:20270107T090000Z/PT2H,20270108T070000Z/");
    const result = inspect(input);
    expect(result.excluded).toEqual([]);
    expect(result.text.replace(/\r\n /g, "")).toContain("RDATE;VALUE=PERIOD:20270107T090000Z/PT2H,20270108T070000Z/20270108T090000Z");
    expect(result.text).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270104T090000Z");
  });

  it("revalidates stored data independently of detector warnings", () => {
    const [event] = inspect(calendar).events;
    for (const line of ["DURATION:PT0S", "RRULE;VALUE=TEXT:FREQ=DAILY", "EXDATE:20261214T090000", "STATUS:CONFIRMED", "RDATE;VALUE=PERIOD:20270108T090000Z"]) {
      const result = run([{ ...event!, fields: { icalProperties: [line] }, warnings: [] }]);
      expect(result.excluded).toHaveLength(1);
    }
  });

  it("blocks incompatible offsets, unrepresentable instants and all-day clock durations", () => {
    const [event, allDay] = inspect(feed).events;
    for (const [value, offset] of [["0001-01-01T00:00:00+01:00", "+01:00"], ["2026-01-01T12:00:00+01:00", "00"],
      ["2026-01-01T12:00:00Z", "Z"], ["2026-01-01T12:00:60Z", ""]]) {
      const result = run([{ ...event!, end: undefined, timeSemantics: "offset", start: { kind: "date-time", value: value!, offset } }]);
      expect(result.excluded).toHaveLength(1);
    }
    expect(run([{ ...allDay!, fields: { icalProperties: ["DURATION:PT24H"] } }]).excluded).toHaveLength(1);
    expect(run([{ ...allDay!, fields: { icalProperties: ["DURATION:P1D"] } }]).included).toHaveLength(1);
  });

  it("keeps overrides scoped to a resource and compares canonical recurrence identities", () => {
    const [master, changed] = inspect(calendar).events;
    expect(run([master!, { ...changed!, resourceId: "different" }]).excluded[0]?.code).toBe("DUPLICATE_UID");
    expect(run([master!, changed!, { ...changed!, id: "alias", recurrenceId: "2027-01-04T09:00Z" }]).excluded[0]?.code).toBe("DUPLICATE_UID");
    const missing = { ...master!, uid: undefined };
    expect(run([missing]).text.replace(/\r\n /g, "")).toContain("UID:purqiek-" + digestId(missing.identityKey) + "@purqiek.invalid");
  });
});
