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

  it("handles malformed and missing URLs without throwing", () => {
    expect(sanitizeUrl(undefined)).toBeNull();
    const malformed = sanitizeUrl("not a url but https://user:pass@host");
    expect(malformed?.sensitive).toBe(true);
    expect(malformed?.url).not.toContain("user:pass");
    const plain = sanitizeUrl("urn:example:calendar");
    expect(plain).toEqual({ url: "urn:example:calendar", sensitive: false });
  });
});
