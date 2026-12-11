const SENSITIVE_PARAM_RE = /^(token|key|apikey|api_key|sig|signature|auth|password|passwd|secret|private|session|code|access_token)$/i;

export interface SanitizedUrl {
  url: string;
  sensitive: boolean;
}

/** Removes credentials and redacts credential-like query values before display or export. */
export function sanitizeUrl(input: string | undefined): SanitizedUrl | null {
  if (!input) return null;
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    if (/:\/\/[^/@]+@/.test(input)) return { url: input.replace(/\/\/[^/@]+@/, "//redacted@"), sensitive: true };
    return { url: input.slice(0, 4000), sensitive: false };
  }
  let sensitive = Boolean(parsed.username || parsed.password);
  parsed.username = "";
  parsed.password = "";
  for (const key of [...parsed.searchParams.keys()]) {
    if (SENSITIVE_PARAM_RE.test(key)) {
      parsed.searchParams.set(key, "redacted");
      sensitive = true;
    }
  }
  return { url: parsed.toString().slice(0, 4000), sensitive };
}

export function isSensitiveUrl(input: string | undefined): boolean {
  return sanitizeUrl(input)?.sensitive ?? false;
}
