import { redactText } from "../shared/url.js";
import type { CandidateStatus, TimeSemantics, TimeValue } from "../shared/types.js";

export interface ParsedIcsEvent {
  fields?: Record<string, string | string[]>;
  uid?: string;
  recurrenceId?: string;
  summary?: string;
  start?: TimeValue;
  end?: TimeValue;
  semantics: TimeSemantics;
  status: CandidateStatus;
  warnings: string[];
}

interface IcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

export function parseProperty(line: string): IcsProperty | null {
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(line) || line.length > 32768) return null;
  const parts: string[] = [];
  let quoted = false, start = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    if (quoted || (ch !== ";" && ch !== ":")) continue;
    if (parts.length > 64) return null;
    parts.push(line.slice(start, i));
    start = i + 1;
    if (ch !== ":") continue;
    const name = parts.shift()?.toUpperCase() ?? "";
    if (!/^[A-Z0-9-]+$/.test(name)) return null;
    const params: Record<string, string> = Object.create(null);
    for (const token of parts) {
      const eq = token.indexOf("=");
      const key = token.slice(0, eq).toUpperCase();
      if (eq <= 0 || !/^[A-Z0-9-]+$/.test(key) || Object.hasOwn(params, key)) return null;
      const value = token.slice(eq + 1);
      if (!/^(?:"[^"]*"|[^",;:]*)(?:,(?:"[^"]*"|[^",;:]*))*$/.test(value)) return null;
      if ((key === "TZID" || key === "VALUE") && !/^(?:"[^"]+"|[^",;:]+)$/.test(value)) return null;
      params[key] = value.replace(/^"|"$/g, "").replace(/\^['n^]/g, v => v === "^n" ? "\n" : v === "^'" ? '"' : "^");
    }
    return { name, params, value: line.slice(start) };
  }
  return null;
}

function unescapeText(value: string): string {
  return value.replace(/\\[\\,;nN]/g, v => /[nN]/.test(v) ? "\n" : v[1]!);
}

function validDate(y: number, m: number, d: number): boolean {
  const check = new Date(0);
  check.setUTCFullYear(y, m - 1, d);
  return y > 0 && check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
}

function isoFromDigits(digits: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(digits);
  if (!match || !validDate(Number(match[1]), Number(match[2]), Number(match[3]))) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function isoFromDateTime(digits: string): { value: string; kind: "utc" | "offset" | "local"; offset?: string } | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z|[+-]\d{4})?$/.exec(digits);
  if (!match || !isoFromDigits(digits.slice(0, 8)) || Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 60) return null;
  if (match[7] && match[7] !== "Z" && (Number(match[7].slice(1, 3)) > 23 || Number(match[7].slice(3)) > 59 || match[7] === "-0000")) return null;
  const base = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? "00"}`;
  if (match[7] === "Z") return { value: `${base}Z`, kind: "utc" };
  if (match[7] && /^[+-]/.test(match[7])) {
    const offset = `${match[7].slice(0, 3)}:${match[7].slice(3)}`;
    return { value: `${base}${offset}`, kind: "offset", offset };
  }
  return { value: base, kind: "local" };
}

function parseTimeValue(property: IcsProperty | undefined): { time?: TimeValue; semantics: TimeSemantics; warning?: string } {
  if (!property) return { semantics: "unknown" };
  const tzid = property.params.TZID;
  const kind = property.params.VALUE?.toUpperCase() ?? "DATE-TIME";
  if (kind !== "DATE" && kind !== "DATE-TIME" || tzid && (kind === "DATE" || /Z$|[+-]\d{4}$/.test(property.value))) {
    return { semantics: "unknown", warning: "invalid-time-parameters" };
  }
  if (kind === "DATE") {
    const iso = isoFromDigits(property.value.trim());
    if (!iso) return { semantics: "unknown", warning: "invalid-date-value" };
    return { time: { kind: "date", value: iso }, semantics: "date" };
  }
  const parsed = isoFromDateTime(property.value.trim());
  if (!parsed) return { semantics: "unknown", warning: "invalid-date-time-value" };
  if (parsed.kind === "utc") return { time: { kind: "date-time", value: parsed.value }, semantics: "utc" };
  if (parsed.kind === "offset") return { time: { kind: "date-time", value: parsed.value, offset: parsed.offset }, semantics: "offset" };
  if (tzid) return { time: { kind: "date-time", value: parsed.value, timezone: tzid }, semantics: "zoned" };
  return { time: { kind: "date-time", value: parsed.value }, semantics: "floating" };
}

function statusFromIcs(value: string | undefined): CandidateStatus {
  switch ((value ?? "").toUpperCase()) {
    case "CANCELLED":
      return "cancelled";
    case "TENTATIVE":
      return "unknown";
    case "CONFIRMED":
      return "confirmed";
    default:
      return "unknown";
  }
}

const MAX_EVENTS = 100;

export function parseIcsEvents(text: string, diagnostics: string[] = []): ParsedIcsEvent[] {
  if (text.length > 2 * 1024 * 1024 || text.split("\n", 100001).length > 100000) {
    diagnostics.push("ICS_LIMIT");
    return [];
  }
  const lines = unfold(text);
  const zones = new Map<string, string>();
  let zoneStart = -1;
  for (const [i, line] of lines.entries()) {
    if (/^BEGIN:VTIMEZONE$/i.test(line)) zoneStart = i;
    if (/^END:VTIMEZONE$/i.test(line) && zoneStart >= 0) {
      const block = lines.slice(zoneStart, i + 1);
      const id = block.find(s => /^TZID:/i.test(s))?.slice(5);
      const value = block.join("\r\n");
      if (id && value.length < 32768 && redactText(value) === value) zones.set(id, zones.has(id) ? "" : value);
      else diagnostics.push("INVALID_VTIMEZONE");
      zoneStart = -1;
    }
  }
  const events: ParsedIcsEvent[] = [];
  let current: Map<string, IcsProperty> | null = null;
  let extra: string[] = [], issues: string[] = [];
  let nested = 0;
  for (const line of lines) {
    const trimmed = line;
    if (/^BEGIN:VEVENT$/i.test(trimmed)) {
      if (current) diagnostics.push("ICS_INVALID_NESTING");
      current = new Map();
      extra = [];
      issues = [];
      nested = 0;
      continue;
    }
    if (!current) continue;
    if (/^BEGIN:/i.test(line)) { nested++; issues.push("unsupported-child"); continue; }
    if (nested) { if (/^END:/i.test(line)) nested--; continue; }
    if (/^END:VEVENT$/i.test(trimmed)) {
      if (events.length >= MAX_EVENTS) { diagnostics.push("ICS_EVENTS_TRUNCATED"); break; }
      {
        const start = parseTimeValue(current.get("DTSTART"));
        const end = parseTimeValue(current.get("DTEND"));
        const warnings = [...new Set([...issues, start.warning, end.warning].filter((value): value is string => Boolean(value)))];
        const event: ParsedIcsEvent = {
          semantics: start.semantics,
          status: statusFromIcs(current.get("STATUS")?.value),
          warnings,
        };
        const fields: Record<string, string | string[]> = {};
        if (extra.length) fields.icalProperties = extra;
        if (start.time?.timezone) {
          const zone = zones.get(start.time.timezone);
          if (zone) fields.vtimezone = zone;
          else warnings.push("missing-vtimezone");
        }
        if (Object.keys(fields).length) event.fields = fields;
        const uid = current.get("UID")?.value;
        if (uid) event.uid = unescapeText(uid);
        const recurrenceId = current.get("RECURRENCE-ID");
        if (recurrenceId) {
          const parsedRecurrence = parseTimeValue(recurrenceId);
          if (parsedRecurrence.semantics !== start.semantics || parsedRecurrence.time?.timezone !== start.time?.timezone || !parsedRecurrence.time || recurrenceId.params.RANGE) {
            warnings.push("unsupported-recurrence-id");
          } else event.recurrenceId = parsedRecurrence.time.value;
        }
        const summary = current.get("SUMMARY")?.value;
        if (summary) event.summary = unescapeText(summary);
        if (start.time) event.start = start.time;
        if (end.time) event.end = end.time;
        if (!start.time) event.warnings.push("missing-start");
        if (!start.time && event.status === "unknown") event.status = "incomplete";
        events.push(event);
        if (warnings.length) diagnostics.push("ICS_PARTIAL_EVENT");
      }
      current = null;
      continue;
    }
    if (line) {
      const prop = parseProperty(line);
      if (!prop) { issues.push("invalid-property"); continue; }
      if (redactText(line) !== line) { issues.push("redacted-property"); continue; }
      if (current.has(prop.name) && !["RDATE", "EXDATE", "ATTENDEE"].includes(prop.name)) issues.push("duplicate-property");
      if (current.size > 256 || extra.length >= 256) { issues.push("property-truncated"); continue; }
      if (!current.has(prop.name)) current.set(prop.name, prop);
      if (["DURATION", "RDATE", "RRULE", "EXDATE", "DESCRIPTION", "LOCATION", "ORGANIZER", "ATTENDEE", "URL"].includes(prop.name)) extra.push(line);
      else if (prop.name === "STATUS") {
        if (prop.value === "TENTATIVE") extra.push(line);
        else if (!/^(?:CANCELLED|CONFIRMED)$/i.test(prop.value)) issues.push("invalid-status");
      } else if (!["DTSTAMP", "UID", "SUMMARY", "DTSTART", "DTEND", "RECURRENCE-ID"].includes(prop.name)) issues.push("unsupported-property");
    }
  }
  if (current || !/^END:VCALENDAR\s*$/im.test(text)) diagnostics.push("ICS_INCOMPLETE");
  return events;
}
