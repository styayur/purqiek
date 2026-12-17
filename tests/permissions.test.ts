import { describe, expect, it } from "vitest";
import { coversOrigin, grantPattern, isValidOriginPattern, originOf } from "../src/shared/permissions.js";

describe("origin permission helpers", () => {
  it("derives an exact origin pattern for HTTP(S) URLs only", () => {
    expect(originOf("https://events.example.com/feed.ics")).toBe("https://events.example.com");
    expect(originOf("http://events.example.com:8080/a.ics")).toBe("http://events.example.com:8080");
    expect(originOf("https://user:pass@events.example.com/a")).toBeNull();
    expect(originOf("webcal://events.example.com/a.ics")).toBeNull();
    expect(originOf("file:///a.ics")).toBeNull();
    expect(originOf("not a url")).toBeNull();
    expect(grantPattern("https://events.example.com/feed.ics")).toBe("https://events.example.com/*");
    expect(grantPattern("webcal://events.example.com/a.ics")).toBeNull();
  });

  it("matches a granted pattern against the exact origin only", () => {
    expect(coversOrigin("https://events.example.com/*", "https://events.example.com/feed.ics")).toBe(true);
    expect(coversOrigin("https://events.example.com/*", "https://events.example.com:8443/feed.ics")).toBe(false);
    expect(coversOrigin("https://events.example.com/*", "https://other.example.com/feed.ics")).toBe(false);
    expect(coversOrigin("https://events.example.com/*", "http://events.example.com/feed.ics")).toBe(false);
  });

  it("accepts only exact HTTP(S) origin patterns", () => {
    expect(isValidOriginPattern("https://events.example.com/*")).toBe(true);
    expect(isValidOriginPattern("http://127.0.0.1:4180/*")).toBe(true);
    expect(isValidOriginPattern("https://user@events.example.com/*")).toBe(false);
    expect(isValidOriginPattern("https://events.example.com/path/*")).toBe(false);
    expect(isValidOriginPattern("https://events.example.com/**")).toBe(false);
    for (const pattern of ["<all_urls>", "https://*/*", "https://*.example.org/*", "https://host?x/*", "https://host#fragment/*"]) {
      expect(isValidOriginPattern(pattern)).toBe(false);
    }
  });
});