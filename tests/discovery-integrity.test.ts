import { expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { detectDocument, parseIsoTime } from "../src/detectors/detect.js";
import { parseIcsEvents } from "../src/detectors/embedded-ical.js";
import { buildEventsIcs } from "../src/export/event-ics.js";
import { mergeScan } from "../src/storage/merge.js";
import { loadPage, detectFixture, FIXED_TIME, fixture, PAGE_URL } from "./helpers.js";

function scan(html: string) {
  const doc = new JSDOM(html, { url: PAGE_URL }).window.document;
  const result = detectDocument(doc, { pageUrl: PAGE_URL, pageTitle: "Sample", scannedAt: FIXED_TIME });
  doc.defaultView!.close();
  return result;
}

it("isolates nested scopes, resolves itemref, value classes and plain relative links", () => {
  const { payload } = detectFixture("extended.html");
  const event = (title: string) => payload.candidates.find(c => c.title === title);
  expect(event("Live")).toMatchObject({ uid: "tour-1", end: { value: "2026-12-01T10:00Z" }, fields: { location: "Town hall" } });
  expect(event("Live")?.warnings).toContain("unsupported-schedule");
  expect(event("Run")?.timeSemantics).toBe("date");
  expect(event("Parent")?.start?.value).toBe("2026-12-04");
  expect(event("Child")?.start?.value).toBe("2026-12-05");
  expect(event("Show")).toMatchObject({ start: { value: "2026-12-06T13:00" }, fields: { location: "Venue", description: "Program" } });
  expect(payload.resources.filter(r => r.sourceUrl)).toHaveLength(3);
  expect(JSON.stringify(payload)).not.toContain("privatevalue");
});

it("resolves evidence on the captured page and rejects impossible structured times", () => {
  const { payload } = detectFixture("extended.html");
  const document = loadPage("extended.html");
  for (const item of payload.evidence) expect(document.querySelectorAll(item.selector!).length).toBe(1);
  for (const time of ["0100-02-29", "2026-04-31", "2026-04-01T25:00", "2026-04-01T08:00+10:60"]) {
    expect(parseIsoTime(time).time).toBeUndefined();
  }
  expect(parseIsoTime("0004-02-29").time?.kind).toBe("date");
});

function exportIcs(source: string) {
  const { payload } = scan("<pre>" + source + "</pre>");
  const { collection } = mergeScan(payload, { resources: [], events: [] }, FIXED_TIME);
  return buildEventsIcs(collection.events, { now: FIXED_TIME });
}

it("retains repeated properties, duration, cancellation and detached identity", () => {
  const { text, excluded } = exportIcs(fixture("ics/extended.ics"));
  expect(excluded).toEqual([]);
  const unfolded = text.replace(/\r\n /g, "");
  for (const line of fixture("ics/extended.ics").split(/\r?\n/).filter(s => /^(?:RDATE|EXDATE|DURATION|RRULE|ATTENDEE|ORGANIZER|RECURRENCE-ID|STATUS|DESCRIPTION|LOCATION)/.test(s))) {
    expect(unfolded.split("\r\n")).toContain(line);
  }
  expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
});

it("reports missing definitions, duplicate DTSTART, invalid dates and truncation", () => {
  const bad = exportIcs(fixture("ics/missing-zone.ics"));
  expect(bad.excluded).toHaveLength(1);
  expect(bad.text).not.toContain("Custom/Office");
  for (const replacement of ["20260230T090000Z", "20261214T090000Z\nDTSTART:20261215T090000Z"]) {
    expect(exportIcs(fixture("ics/extended.ics").replace("20261214T090000Z", replacement)).excluded).toHaveLength(1);
  }
  const issues: string[] = [];
  parseIcsEvents(fixture("ics/extended.ics").repeat(51), issues);
  expect(issues).toContain("ICS_EVENTS_TRUNCATED");
});

it("bounds scripts, calendar snapshots, links and candidate counts", () => {
  const json = (content: string) => '<script type="application/ld+json">' + content + "</script>";
  for (const content of ["[".repeat(40) + "]".repeat(40), " ".repeat(524289), JSON.stringify(Array(10001).fill(null))]) {
    expect(scan(json(content)).payload.warnings.some(w => w.code === "JSON_LD_LIMIT")).toBe(true);
  }
  expect(scan("<pre>BEGIN:VCALENDAR\n" + "x".repeat(2097152) + "</pre>").embedded).toHaveLength(0);
  const links = Array.from({ length: 400 }, (_, i) => '<a href="' + i + '.ics">feed</a>').join("");
  const result = scan(links);
  expect(result.payload.resources).toHaveLength(200);
  expect(result.payload.stats.limitReached).toBe(true);
});
