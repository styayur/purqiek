import type { CandidateStatus, TimeSemantics, TimeValue } from "../shared/types.js";

export interface ParsedIcsEvent {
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

function parseProperty(line: string): IcsProperty | null {
  const colon = line.indexOf(":");
  if (colon <= 0) return null;
  const left = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = left.split(";");
  const name = parts[0]?.trim().toUpperCase() ?? "";
  if (!/^[A-Z0-9-]+$/.test(name)) return null;
  const params: Record<string, string> = {};
  for (const part of parts.slice(1)) {
    const equals = part.indexOf("=");
    if (equals === -1) continue;
    params[part.slice(0, equals).trim().toUpperCase()] = part.slice(equals + 1).replace(/^"|"$/g, "");
  }
  return { name, params, value };
}

function unescapeText(value: string): string {
  return value.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

function isoFromDigits(digits: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(digits);
  if (!match) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function isoFromDateTime(digits: string): { value: string; kind: "utc" | "offset" | "local"; offset?: string } | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{4})?$/.exec(digits);
  if (!match) return null;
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
  if (property.params.VALUE === "DATE" || /^\d{8}$/.test(property.value.trim())) {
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

export function parseIcsEvents(text: string): ParsedIcsEvent[] {
  if (text.length > 2 * 1024 * 1024) return [];
  const lines = unfold(text);
  const events: ParsedIcsEvent[] = [];
  let current: Map<string, IcsProperty> | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^BEGIN:VEVENT$/i.test(trimmed)) {
      current = new Map();
      continue;
    }
    if (/^END:VEVENT$/i.test(trimmed)) {
      if (current) {
        const start = parseTimeValue(current.get("DTSTART"));
        const end = parseTimeValue(current.get("DTEND") ?? current.get("DURATION"));
        const warnings = [...new Set([start.warning, end.warning].filter((value): value is string => Boolean(value)))];
        const event: ParsedIcsEvent = {
          semantics: start.semantics,
          status: statusFromIcs(current.get("STATUS")?.value),
          warnings,
        };
        const uid = current.get("UID")?.value;
        if (uid) event.uid = uid;
        const recurrenceId = current.get("RECURRENCE-ID");
        if (recurrenceId) {
          const parsedRecurrence = parseTimeValue(recurrenceId);
          event.recurrenceId = parsedRecurrence.time?.value ?? recurrenceId.value;
        }
        const summary = current.get("SUMMARY")?.value;
        if (summary) event.summary = unescapeText(summary);
        if (start.time) event.start = start.time;
        if (end.time) event.end = end.time;
        if (!start.time) event.warnings.push("missing-start");
        if (!start.time && event.status === "unknown") event.status = "incomplete";
        events.push(event);
        if (events.length >= MAX_EVENTS) break;
      }
      current = null;
      continue;
    }
    if (current) {
      const property = parseProperty(line);
      if (property) current.set(property.name, property);
    }
  }
  return events;
}
