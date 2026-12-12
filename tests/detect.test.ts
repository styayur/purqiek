import { describe, expect, it } from "vitest";
import { detectFixture } from "./helpers.js";

describe("detectDocument", () => {
  it("finds each detector family in the full corpus page", () => {
    const { result } = detectFixture("full-event.html");
    const { payload } = result;
    const methods = new Set(payload.resources.map((resource) => resource.detectionMethod));
    expect(methods).toEqual(new Set(["alternate-link", "link", "webcal-link", "json-ld", "microdata", "microformats", "embedded-ical"]));
    expect(payload.resources).toHaveLength(8);
    expect(payload.candidates).toHaveLength(9);
    expect(payload.evidence).toHaveLength(9);
    expect(payload.stats.jsonLdScripts).toBe(1);
    expect(payload.stats.jsonLdBroken).toBe(0);
    expect(payload.stats.eventsFound).toBe(2);
    expect(payload.stats.limitReached).toBe(false);
  });

  it("parses JSON-LD offsets without inventing a UTC instant", () => {
    const { payload } = detectFixture("full-event.html");
    const candidate = payload.candidates.find((item) => item.title === "Autumn Kickoff");
    expect(candidate?.timeSemantics).toBe("offset");
    expect(candidate?.start).toEqual({ kind: "date-time", value: "2026-09-12T18:30:00-04:00", offset: "-04:00" });
    expect(candidate?.uid).toBe("https://events.example.com/autumn-kickoff");
    expect(candidate?.status).toBe("confirmed");
  });

  it("reads microdata and h-event values with their native semantics", () => {
    const { payload } = detectFixture("full-event.html");
    const microdata = payload.candidates.find((item) => item.title === "Microdata Night");
    expect(microdata?.uid).toBe("micro-42");
    expect(microdata?.timeSemantics).toBe("floating");
    const hEvent = payload.candidates.find((item) => item.title === "h-event Brunch");
    expect(hEvent?.start).toEqual({ kind: "date-time", value: "2026-11-08T11:00:00Z" });
    expect(hEvent?.timeSemantics).toBe("utc");
    expect(hEvent?.uid).toBe("https://example.com/events/brunch-1");
  });

  it("parses embedded VCALENDAR blocks with evidence selectors", () => {
    const { result, payload } = resultOf("full-event.html");
    expect(result.embedded).toHaveLength(1);
    const embeddedResource = payload.resources.find((resource) => resource.detectionMethod === "embedded-ical");
    expect(embeddedResource?.contentAccess).toBe("parsed");
    const embedded = payload.candidates.filter((candidate) => candidate.resourceId === embeddedResource?.id);
    expect(embedded.map((candidate) => candidate.uid)).toEqual(["embedded-utc-1", "embedded-all-day-1"]);
    expect(embedded[0]?.timeSemantics).toBe("utc");
    expect(embedded[1]?.timeSemantics).toBe("date");
    const evidence = payload.evidence.find((item) => item.candidateId === embedded[0]?.id);
    expect(evidence?.selector).toBe("#embedded-calendar");
  });

  it("sanitizes sensitive links and never stores raw secret values", () => {
    const { payload } = detectFixture("full-event.html");
    const tokenLink = payload.resources.find((resource) => resource.sensitiveUrl);
    expect(tokenLink?.sourceUrl).toContain("token=redacted");
    expect(JSON.stringify(payload)).not.toContain("SECRET123");
    const webcal = payload.resources.find((resource) => resource.detectionMethod === "webcal-link");
    expect(webcal?.sourceUrl).toMatch(/^webcal:\/\//);
    const linkCandidates = payload.candidates.filter((candidate) => candidate.warnings.includes("resource-not-read"));
    expect(linkCandidates).toHaveLength(4);
    expect(linkCandidates.every((candidate) => candidate.start === undefined)).toBe(true);
  });

  it("handles JSON-LD arrays, @graph, EventSeries and broken blocks", () => {
    const { payload } = detectFixture("jsonld-graph.html");
    expect(payload.stats.jsonLdScripts).toBe(4);
    expect(payload.stats.jsonLdBroken).toBe(1);
    const titles = payload.candidates.map((candidate) => candidate.title);
    expect(titles).toContain("Array Event");
    expect(titles).toContain("Graph Event");
    expect(titles).toContain("Nested type event");
    expect(titles).toContain("Series without start");
    const series = payload.candidates.find((candidate) => candidate.title === "Series without start");
    expect(series?.status).toBe("incomplete");
    const dateOnly = payload.candidates.find((candidate) => candidate.title === "Nested type event");
    expect(dateOnly?.timeSemantics).toBe("date");
    const resource = payload.resources.find((resource) => resource.detectionMethod === "json-ld");
    expect(resource?.warnings).toContain("json-ld-broken");
    expect(payload.warnings.some((warning) => warning.code === "JSON_LD_PARSE_ERROR")).toBe(true);
    const coverage = payload.coverage.find((item) => item.resourceId === resource?.id);
    expect(coverage?.scope).toBe("partial");
  });

  it("marks incomplete events instead of inventing times", () => {
    const { payload } = detectFixture("incomplete.html");
    const noTime = payload.candidates.find((candidate) => candidate.title === "No time event");
    expect(noTime?.start).toBeUndefined();
    expect(noTime?.status).toBe("incomplete");
    expect(noTime?.warnings).toEqual(expect.arrayContaining(["missing-uid", "missing-start"]));
    const vague = payload.candidates.find((candidate) => candidate.title === "Vague h-event");
    expect(vague?.start).toBeUndefined();
    expect(vague?.warnings).toContain("unparsed-time");
    const ics = payload.candidates.find((candidate) => candidate.uid === "missing-start-1");
    expect(ics?.status).toBe("incomplete");
    const typed = payload.resources.find((resource) => resource.sourceUrl?.endsWith("/feeds/typed-calendar"));
    expect(typed?.detectionMethod).toBe("link");
    expect(payload.resources.some((resource) => resource.sourceUrl?.endsWith("notes.pdf"))).toBe(false);
  });

  it("ignores unsafe URL schemes and redacts credentials and keyed params", () => {
    const { payload } = detectFixture("hostile.html");
    const urls = payload.resources.map((resource) => resource.sourceUrl ?? "");
    expect(urls.some((url) => url.startsWith("data:"))).toBe(false);
    expect(urls.some((url) => url.startsWith("//"))).toBe(false);
    const credential = payload.resources.find((resource) => resource.sourceUrl && new URL(resource.sourceUrl).hostname === "calendar.example.com");
    expect(credential?.sourceUrl).not.toContain("user:pass");
    expect(credential?.sensitiveUrl).toBe(true);
    const keyed = payload.resources.find((resource) => resource.sourceUrl?.includes("api_key"));
    expect(keyed?.sourceUrl).toContain("api_key=redacted");
    expect(keyed?.sourceUrl).toContain("sig=redacted");
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("abc123");
    expect(serialized).not.toContain("deadbeef");
    const hostileEvent = payload.candidates.find((candidate) => candidate.uid === "javascript:alert(1)");
    expect(hostileEvent?.status).toBe("incomplete");
    expect(hostileEvent?.warnings).toContain("unparsed-time");
  });

  it("records RSS and Atom declared feed links as unread calendar feeds", () => {
    const { payload } = detectFixture("feed-links.html");
    const feeds = payload.resources.filter((resource) => resource.resourceType === "calendar-feed");
    expect(feeds).toHaveLength(2);
    expect(feeds.map((resource) => resource.contentType)).toEqual(["application/rss+xml", "application/atom+xml"]);
    expect(feeds.map((resource) => resource.title)).toEqual(["Event RSS", "Event Atom"]);
    expect(feeds.every((resource) => resource.contentAccess === "not-read")).toBe(true);
    const ics = payload.resources.find((resource) => resource.resourceType === "calendar-file");
    expect(ics?.detectionMethod).toBe("alternate-link");
    expect(ics?.sourceUrl?.endsWith("/feeds/xcal.ics")).toBe(true);
  });

  it("returns an empty payload for pages without calendar data", () => {
    const { payload } = detectFixture("empty.html");
    expect(payload.resources).toHaveLength(0);
    expect(payload.candidates).toHaveLength(0);
    expect(payload.evidence).toHaveLength(0);
    expect(payload.warnings).toHaveLength(0);
  });
});

function resultOf(name: string) {
  const { result, pageUrl, pageTitle } = detectFixture(name);
  return { result, payload: result.payload, pageUrl, pageTitle };
}
