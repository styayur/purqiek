// Pure origin/permission helpers. chrome.permissions is only touched in the
// side panel and service worker; these stay callable from unit tests.

export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** The exact host pattern we request for a URL: "https://host/*". */
export function grantPattern(url: string): string | null {
  const origin = originOf(url);
  return origin ? `${origin}/*` : null;
}

/** True when a granted pattern (origin + "/*") covers the target URL. */
export function coversOrigin(pattern: string, url: string): boolean {
  const origin = originOf(url);
  if (!origin) return false;
  const base = pattern.endsWith("/*") ? pattern.slice(0, -2) : pattern;
  return base === origin;
}

/** The pattern must be a single exact HTTP(S) origin with a path wildcard. */
export function isValidOriginPattern(pattern: string): boolean {
  if (!/^https?:\/\/[^/]+\/\*$/.test(pattern)) return false;
  return !pattern.slice(0, -2).includes("*") && grantPattern(pattern.slice(0, -2)) === pattern;
}