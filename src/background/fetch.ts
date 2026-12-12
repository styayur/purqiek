import { isSensitiveUrl } from "../shared/url.js";

export const MAX_FETCH_BYTES = 5 * 1024 * 1024;
export const MAX_SCAN_BYTES = 10 * 1024 * 1024;
export const MAX_FETCHES_PER_SCAN = 5;
export const FETCH_TIMEOUT_MS = 15_000;

export interface FetchBudget {
  remaining: number;
  attempts: number;
}

export class FetchError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function skipFetch(url: string, pageUrl: string, budget: FetchBudget): string | undefined {
  if (isSensitiveUrl(url)) return "SENSITIVE_URL_NOT_FETCHED";
  const target = new URL(url);
  if (target.protocol === "webcal:") return "WEBCAL_NOT_FETCHED";
  if (!/^https?:$/.test(target.protocol)) return "UNSUPPORTED_PROTOCOL";
  if (!URL.canParse(pageUrl) || target.origin !== new URL(pageUrl).origin) return "CROSS_ORIGIN_NOT_FETCHED";
  if (budget.attempts >= MAX_FETCHES_PER_SCAN) return "FETCH_COUNT_LIMIT";
  if (budget.remaining <= 0) return "SCAN_BYTE_LIMIT";
}

function checkSize(size: number, budget: FetchBudget): void {
  if (size > MAX_FETCH_BYTES) throw new FetchError("RESPONSE_TOO_LARGE");
  if (size > budget.remaining) throw new FetchError("SCAN_BYTE_LIMIT");
}

async function readBody(response: Response, budget: FetchBudget): Promise<Uint8Array> {
  if (!response.body) throw new FetchError("EMPTY_RESPONSE");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(Math.min(MAX_FETCH_BYTES, budget.remaining));
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      const available = budget.remaining;
      // Count failed and rejected reads too. An overshooting chunk is discarded.
      budget.remaining = Math.max(0, available - value.length);
      if (size > MAX_FETCH_BYTES) throw new FetchError("RESPONSE_TOO_LARGE");
      if (value.length > available) throw new FetchError("SCAN_BYTE_LIMIT");
      bytes.set(value, size - value.length);
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return bytes.slice(0, size);
}

export async function fetchCalendar(url: string, pageUrl: string, budget: FetchBudget) {
  const skip = skipFetch(url, pageUrl, budget);
  if (skip) throw new FetchError(skip);
  budget.attempts++;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let response: Response | undefined;
  try {
    response = await fetch(url, {
      credentials: "omit", cache: "no-store", signal: controller.signal,
      redirect: "error", referrerPolicy: "no-referrer",
    });
    if (response.redirected || response.url !== new URL(url).href) throw new FetchError("UNEXPECTED_FINAL_URL");
    if (!response.ok) throw new FetchError("HTTP_" + response.status);
    const type = response.headers.get("content-type") ?? "";
    if (type.split(";")[0]!.trim().toLowerCase() !== "text/calendar") throw new FetchError("NOT_CALENDAR_MEDIA_TYPE");
    const charset = /;\s*charset\s*=\s*"?([^";\s]*)/i.exec(type);
    if (charset && !/^utf-?8$/i.test(charset[1]!)) throw new FetchError("UNSUPPORTED_CHARSET");
    const length = response.headers.get("content-length");
    if (length !== null) {
      if (!/^\d+$/.test(length)) throw new FetchError("INVALID_CONTENT_LENGTH");
      checkSize(Number(length), budget);
    }
    const bytes = await readBody(response, budget);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new FetchError("INVALID_UTF8");
    }
    if (!/^BEGIN:VCALENDAR\r?\n/i.test(text) || !/\r?\nEND:VCALENDAR(?:\r?\n)*$/i.test(text)) {
      throw new FetchError("NOT_A_CALENDAR");
    }
    return { text, bytes };
  } catch (error) {
    const timedOut = controller.signal.aborted;
    controller.abort();
    if (response?.body && !response.bodyUsed) void response.body.cancel().catch(() => undefined);
    if (error instanceof FetchError) throw error;
    throw new FetchError(timedOut ? "FETCH_TIMEOUT" : "FETCH_FAILED");
  } finally {
    clearTimeout(timer);
  }
}
