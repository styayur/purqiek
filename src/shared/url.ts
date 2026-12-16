const CREDENTIAL = /^(?:token|key|apikey|sig|signature|auth|password|passwd|secret|private|session|sessionid|sid|code|accesstoken|refreshtoken|authtoken|idtoken|jwt|authorization|clientsecret|xamzsignature|xamzcredential|xamzsecuritytoken|xgoogsignature|xgoogcredential)$/i;
const ASSIGNMENT = /(?:^|[^a-z0-9])(?:access[-_]?token|auth[-_]?token|refresh[-_]?token|id[-_]?token|api[-_]?key|session[-_]?id|token|key|sig(?:nature)?|auth(?:orization)?|password|passwd|secret|private|session|sid|jwt|code|client[-_]?secret|x-(?:amz|goog)-(?:signature|credential|security-token))["']?\s*[:=]/i;
const USERINFO = /\/\/[^\s/?#]*@/;
const JWT = /\beyJ[\w-]+\.[\w-]+\.[\w-]+/;
const PLACEHOLDER = "[redacted]";

export interface SanitizedUrl {
  url: string;
  sensitive: boolean;
}

function decode(value: string): string | undefined {
  for (let i = 0; i < 4 && /%[a-f\d]{2}/i.test(value); i++) {
    try {
      value = decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return /%[a-f\d]{2}/i.test(value) ? undefined : value;
}

function containsSecret(value: string): boolean {
  return USERINFO.test(value) || ASSIGNMENT.test(value) || JWT.test(value) || /\bbearer\s+\S+/i.test(value);
}

function sensitiveKey(value: string): boolean {
  const key = decode(value);
  return key === undefined || CREDENTIAL.test(key.replace(/[^a-z\d]/gi, ""));
}

export function sanitizeUrl(input: string | undefined): SanitizedUrl | null {
  if (!input) return null;
  const unsafe = { url: PLACEHOLDER, sensitive: true };
  if (input.length > 4000 || /[\u0000-\u001f]/.test(input) || /%(?![a-f\d]{2})/i.test(input)) return unsafe;
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return unsafe;
  }
  if (!["http:", "https:", "webcal:", "urn:"].includes(parsed.protocol)) return unsafe;
  const path = decode(parsed.pathname);
  if (path === undefined || containsSecret(path) || /[?#]/.test(path)) return unsafe;
  let sensitive = Boolean(parsed.username || parsed.password || parsed.hash || input.includes("#"));
  parsed.username = "";
  parsed.password = "";
  parsed.hash = "";
  const safe = new URLSearchParams();
  for (const [key, value] of parsed.searchParams) {
    const plainKey = decode(key);
    const plain = decode(value);
    if (plainKey === undefined || containsSecret(plainKey) || /[?#&=;]/.test(plainKey)) return unsafe;
    if (sensitiveKey(key) || plain === undefined || containsSecret(plain) || plain.includes("#")) {
      safe.append(key, "redacted");
      sensitive = true;
    } else {
      safe.append(key, value);
    }
  }
  if (sensitive) parsed.search = safe.toString();
  if (parsed.href.length > 4000) return unsafe;
  return { url: parsed.href, sensitive };
}

export function isSensitiveUrl(input: string | undefined): boolean {
  return sanitizeUrl(input)?.sensitive ?? false;
}

// Redact a whole field when its free-form text could contain credentials.
// Reconstructing a half-parsed snippet could expose the tail of a secret.
export function redactText(value: string): string {
  const decoded = decode(value);
  if (decoded === undefined || containsSecret(decoded)) return PLACEHOLDER;
  for (const token of decoded.match(/(?:https?|webcal):[^\s"'<>]+/gi) ?? []) {
    if (isSensitiveUrl(token)) return PLACEHOLDER;
  }
  return value;
}

// Precompute only fixed schema keys. Never cache page-supplied strings across scans.
const safeKeys = new Set([
  "id", "resourceId", "evidenceId", "coverageId", "candidateId", "uid", "title", "pageTitle",
  "start", "end", "kind", "value", "timezone", "offset", "timeSemantics", "status", "fields",
  "detector", "name", "version", "warnings", "description", "location", "sourceKind", "detectionMethod",
  "contentAccess", "resourceType", "scope", "basis", "snippet", "diagnosticCodes", "sensitiveUrl",
].filter(key => !sensitiveKey(key) && redactText(key) === key));

/** Only metadata goes through here. Original bytes always travel separately. */
export function sanitizeMetadata<T>(value: T): T {
  if (typeof value === "string") return redactText(value) as T;
  if (Array.isArray(value)) return value.map(sanitizeMetadata) as T;
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value).map(([key, item]) => {
    if (typeof item === "string" && (key === "pageUrl" || key === "sourceUrl")) {
      return [key, sanitizeUrl(item)?.url ?? PLACEHOLDER];
    }
    if (safeKeys.has(key)) return [key, sanitizeMetadata(item)];
    if (key !== "code" && sensitiveKey(key)) return [key, PLACEHOLDER];
    return [redactText(key), sanitizeMetadata(item)];
  });
  const result = Object.fromEntries(entries);
  if ("sourceUrl" in value && typeof value.sourceUrl === "string" && isSensitiveUrl(value.sourceUrl)) result.sensitiveUrl = true;
  if ("timeSemantics" in result && "resourceId" in result && Array.isArray(result.warnings)) {
    if (result.uid === PLACEHOLDER) {
      delete result.uid;
      result.warnings = [...new Set([...result.warnings, "redacted-uid"])];
    }
    if (result.title === PLACEHOLDER || (result.fields && Object.values(result.fields).flat().includes(PLACEHOLDER))) {
      result.warnings = [...new Set([...result.warnings, "redacted-property"])];
    }
  }
  return result as T;
}
