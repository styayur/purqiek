import { describe, expect, it } from "vitest";
import { sanitizeUrl, isSensitiveUrl } from "../src/shared/url.js";

describe("sanitizeUrl", () => {
  it("strips credentials and flags them", () => {
    const result = sanitizeUrl("https://user:pass@example.com/cal.ics");
    expect(result).toEqual({ url: "https://example.com/cal.ics", sensitive: true });
  });

  it("redacts known credential-like query parameters", () => {
    const result = sanitizeUrl("https://example.com/cal.ics?token=abc&sig=def&view=month");
    expect(result?.url).toContain("token=redacted");
    expect(result?.url).toContain("sig=redacted");
    expect(result?.url).toContain("view=month");
    expect(result?.sensitive).toBe(true);
    expect(isSensitiveUrl("https://example.com/cal.ics?token=abc")).toBe(true);
    expect(isSensitiveUrl("https://example.com/cal.ics?view=month")).toBe(false);
  });

  it("rejects seeded mixtures of encoded credentials, malformed paths and fragments", () => {
    let seed = 0x20261212;
    const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const keys = ["access_token", "refresh_token", "api_key", "sessionid", "jwt", "signature", "auth_token"];
    for (let i = 0; i < 256; i++) {
      const key = keys[next() % keys.length]!;
      const encoded = Array.from(key, c => next() & 8 ? "%" + c.charCodeAt(0).toString(16) : c).join("");
      const path = ["cal.ics", "bad%", "%FE", "a/../b"][next() % 4];
      const url = "https://example.org/" + path + "?" + (next() & 4 ? encodeURIComponent(encoded) : encoded) + "=marker" + i;
      for (const input of [url, url + "#marker"]) {
        const result = sanitizeUrl(input);
        expect(result?.sensitive).toBe(true);
        expect(result?.url).not.toContain("marker");
      }
    }
  });

  it("handles malformed and missing URLs without throwing", () => {
    expect(sanitizeUrl(undefined)).toBeNull();
    const malformed = sanitizeUrl("not a url but https://user:pass@host");
    expect(malformed?.sensitive).toBe(true);
    expect(malformed?.url).not.toContain("user:pass");
    const plain = sanitizeUrl("urn:example:calendar");
    expect(plain).toEqual({ url: "urn:example:calendar", sensitive: false });
  });
});
