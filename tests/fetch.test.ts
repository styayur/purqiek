import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCalendar, FETCH_TIMEOUT_MS, MAX_FETCH_BYTES, MAX_SCAN_BYTES, skipFetch } from "../src/background/fetch.js";

const url = "https://example.org/calendar.ics";
const page = "https://example.org/";
const encode = (text: string) => new TextEncoder().encode(text);
const bytes = encode("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n");

function stub(chunks: Uint8Array[], headers: Record<string, string> = {}, final = url) {
  const cancel = vi.fn();
  let position = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[position++];
      if (!next) controller.close();
      else controller.enqueue(next);
    },
    cancel,
  }, { highWaterMark: 0 });
  const response = new Response(body, { headers: { "Content-Type": "text/calendar; charset=UTF-8", ...headers } });
  Object.defineProperty(response, "url", { value: final });
  const request = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", request);
  return { cancel, request, reads: () => position };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("bounded calendar reads", () => {
  it("collects chunks exactly once with restrictive request settings", async () => {
    const { request } = stub([bytes.slice(0, 7), bytes.slice(7)]);
    const budget = { remaining: MAX_SCAN_BYTES, attempts: 0 };
    const read = await fetchCalendar(url, page, budget);
    expect(read.bytes).toEqual(bytes);
    expect(request).toHaveBeenCalledWith(url, expect.objectContaining({
      credentials: "omit", redirect: "manual", referrerPolicy: "no-referrer", cache: "no-store",
    }));
    expect(budget).toEqual({ remaining: MAX_SCAN_BYTES - bytes.length, attempts: 1 });
  });

  it("skips sensitive, cross-origin, discovery-only and over-count resources before issuing a request", async () => {
    const { request } = stub([]);
    const budget = { remaining: 500, attempts: 0 };
    for (const target of [url + "?jwt=raw", "https://other.org/feed.ics", "webcal://example.org/a.ics", "file:///a.ics"]) {
      await expect(fetchCalendar(target, page, budget)).rejects.toThrow();
    }
    expect(skipFetch(url, page, { ...budget, attempts: 5 })).toBe("FETCH_COUNT_LIMIT");
    expect(skipFetch(url, page, { ...budget, remaining: 0 })).toBe("SCAN_BYTE_LIMIT");
    expect(request).not.toHaveBeenCalled();
  });

  it("flags a cross-origin target for user grant and records the final URL", async () => {
    const none = stub([bytes]);
    await expect(fetchCalendar("https://other.org/feed.ics", page, { remaining: MAX_SCAN_BYTES, attempts: 0 }))
      .rejects.toThrow("CROSS_ORIGIN_NOT_FETCHED");
    expect(none.request).not.toHaveBeenCalled();

    const granted = stub([bytes], {}, "https://other.org/feed.ics");
    const policy = vi.fn().mockResolvedValue(true);
    const read = await fetchCalendar("https://other.org/feed.ics", page, { remaining: MAX_SCAN_BYTES, attempts: 0 }, policy);
    expect(policy).toHaveBeenCalledOnce();
    expect(read.text).toContain("BEGIN:VCALENDAR");
    expect(read.meta.finalUrl).toBe("https://other.org/feed.ics");
    expect(read.meta.mediaType).toBe("text/calendar");

    const denied = stub([bytes], {}, "https://other.org/feed.ics");
    await expect(fetchCalendar("https://other.org/feed.ics", page, { remaining: MAX_SCAN_BYTES, attempts: 0 }, vi.fn().mockResolvedValue(false)))
      .rejects.toThrow("CROSS_ORIGIN_NOT_GRANTED");
    expect(denied.request).not.toHaveBeenCalled();
  });

  it("blocks cross-origin targets and records the final URL", async () => {
    const none = stub([bytes]);
    await expect(fetchCalendar("https://other.org/feed.ics", page, { remaining: MAX_SCAN_BYTES, attempts: 0 }))
      .rejects.toThrow("CROSS_ORIGIN_NOT_FETCHED");
    expect(none.request).not.toHaveBeenCalled();

    stub([bytes]);
    const read = await fetchCalendar(url, page, { remaining: MAX_SCAN_BYTES, attempts: 0 });
    expect(read.meta.finalUrl).toBe(url);
  });

  it("refuses opaque redirects and opaque responses without reading a body", async () => {
    const redirect = new Response(null, { status: 302 });
    Object.defineProperty(redirect, "type", { value: "opaqueredirect" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(redirect));
    await expect(fetchCalendar(url, page, { remaining: MAX_SCAN_BYTES, attempts: 0 })).rejects.toThrow("REDIRECT_REFUSED");

    const opaque = new Response(null, { status: 200 });
    Object.defineProperty(opaque, "type", { value: "opaque" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(opaque));
    await expect(fetchCalendar(url, page, { remaining: MAX_SCAN_BYTES, attempts: 0 })).rejects.toThrow("OPAQUE_RESPONSE_BLOCKED");
  });

  it("rejects headers and final URL before pulling any bytes", async () => {
    for (const headers of [
      { "Content-Length": String(MAX_FETCH_BYTES + 1) }, { "Content-Type": "text/html" },
      { "Content-Type": "text/calendar; charset=iso-8859-1" }, { "Content-Length": "-1" },
    ] as Record<string, string>[]) {
      const { reads, cancel } = stub([bytes], headers);
      await expect(fetchCalendar(url, page, { remaining: MAX_SCAN_BYTES, attempts: 0 })).rejects.toThrow();
      expect(reads()).toBe(0);
      expect(cancel).toHaveBeenCalledOnce();
    }
    stub([bytes], {}, "https://other.org/calendar.ics");
    await expect(fetchCalendar(url, page, { remaining: MAX_SCAN_BYTES, attempts: 0 })).rejects.toThrow("UNEXPECTED_FINAL_URL");
  });

  it("cancels the first over-budget chunk, including on understated length and cumulative read limits", async () => {
    const file = stub([new Uint8Array(MAX_FETCH_BYTES), bytes, bytes], { "Content-Length": "10" });
    await expect(fetchCalendar(url, page, { remaining: MAX_SCAN_BYTES, attempts: 0 })).rejects.toThrow("RESPONSE_TOO_LARGE");
    expect(file.reads()).toBe(2);
    expect(file.cancel).toHaveBeenCalledOnce();
    const scan = stub([bytes, bytes, bytes]);
    const budget = { remaining: bytes.length + 2, attempts: 0 };
    await expect(fetchCalendar(url, page, budget)).rejects.toThrow("SCAN_BYTE_LIMIT");
    expect(budget.remaining).toBe(0);
    expect(scan.reads()).toBe(2);
    expect(scan.cancel).toHaveBeenCalledOnce();
  });

  it("reports invalid UTF-8, non-calendar bodies and timeout without echoing data", async () => {
    stub([new Uint8Array([0xff])]);
    await expect(fetchCalendar(url, page, { remaining: 200, attempts: 0 })).rejects.toThrow("INVALID_UTF8");
    stub([encode("<html>BEGIN:VCALENDAR</html>")]);
    await expect(fetchCalendar(url, page, { remaining: 200, attempts: 0 })).rejects.toThrow("NOT_A_CALENDAR");
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_url: string, options: RequestInit) => new Promise((_, reject) => {
      options.signal?.addEventListener("abort", () => reject(new Error("private data")));
    }));
    const expired = expect(fetchCalendar(url, page, { remaining: 200, attempts: 0 })).rejects.toThrow("FETCH_TIMEOUT");
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS);
    await expired;
  });
});
