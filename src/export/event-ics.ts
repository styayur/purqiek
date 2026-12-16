import type { EventExportResult, ExportExclusion, StoredEvent, TimeValue } from "../shared/types.js";
import { parseProperty, validTemporalProperty, validatedZone } from "../detectors/embedded-ical.js";
import { redactText } from "../shared/url.js";
import { digestId, fnv1a } from "../detectors/ids.js";

const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/;

interface ParsedTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
  zone?: string;
  hasTime: boolean;
}

function parseTime(time: TimeValue): ParsedTime | null {
  const match = TIME_RE.exec(time.value);
  if (!match) return null;
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4] ?? 0),
    minute: Number(match[5] ?? 0),
    second: Number(match[6] ?? 0),
    millisecond: Number((match[7] ?? "0").slice(0, 3).padEnd(3, "0")),
    zone: match[8],
    hasTime: match[4] !== undefined,
  };
  if (!parts.year || parts.hasTime !== (time.kind === "date-time") || time.kind === "unknown") return null;
  if (parts.zone && parts.zone !== "Z" && (Number(parts.zone.slice(1,3)) > 23 || Number(parts.zone.slice(4)) > 59 || parts.zone === "-00:00")) return null;
  if (time.offset !== undefined && (!/^[+-]\d{2}:\d{2}$/.test(time.offset) || parts.zone !== time.offset)) return null;
  if (time.timezone !== undefined && (!time.timezone.trim() || parts.zone || !parts.hasTime)) return null;
  const check = new Date(0);
  check.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  if (check.getUTCFullYear() !== parts.year || check.getUTCMonth() !== parts.month - 1 || check.getUTCDate() !== parts.day) return null;
  if (parts.hour > 23 || parts.minute > 59 || parts.second > 59) return null;
  return parts;
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

function basicDate(time: ParsedTime): string {
  return `${pad(time.year, 4)}${pad(time.month)}${pad(time.day)}`;
}

function basicDateTime(time: ParsedTime): string {
  return `${basicDate(time)}T${pad(time.hour)}${pad(time.minute)}${pad(time.second)}`;
}

function offsetMinutes(zone: string): number {
  const sign = zone.startsWith("-") ? -1 : 1;
  const hours = Number(zone.slice(1, 3));
  const minutes = Number(zone.slice(4, 6));
  return sign * (hours * 60 + minutes);
}

function utcBasic(time: ParsedTime): string {
  const zone = time.zone && time.zone !== "Z" ? offsetMinutes(time.zone) : 0;
  const stamp = new Date(0);
  stamp.setUTCFullYear(time.year, time.month - 1, time.day);
  stamp.setUTCHours(time.hour, time.minute - zone, Math.min(59, time.second), time.millisecond);
  if (stamp.getUTCFullYear() < 1 || stamp.getUTCFullYear() > 9999) return "";
  return `${pad(stamp.getUTCFullYear(), 4)}${pad(stamp.getUTCMonth() + 1)}${pad(stamp.getUTCDate())}T${pad(stamp.getUTCHours())}${pad(stamp.getUTCMinutes())}${pad(time.second)}Z`;
}

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
}

/** Folds a content line at 75 octets without splitting UTF-8 sequences. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = ` ${char}`;
      bytes = 1 + size;
      limit = 75;
    } else {
      current += char;
      bytes += size;
    }
  }
  parts.push(current);
  return parts.join("\r\n");
}

export interface EventExportOptions {
  now: string;
}

function compatible(time: TimeValue, event: StoredEvent): boolean {
  const parsed = parseTime(time);
  if (!parsed || parsed.millisecond || /\.\d*[1-9]/.test(time.value)) return false;
  if (parsed.zone && !/^\d{8}T\d{6}Z$/.test(utcBasic(parsed))) return false;
  const semantics = !parsed.hasTime ? "date" : parsed.zone === "Z" ? "utc" : parsed.zone ? "offset" : time.timezone ? "zoned" : "floating";
  return event.timeSemantics === semantics && time.timezone === event.start?.timezone;
}

function zoneLines(event: StoredEvent): string[] | null {
  const id = event.start?.timezone;
  if (!id) return event.fields?.vtimezone === undefined ? [] : null;
  return validatedZone(event.fields?.vtimezone, id, event.start, event.end);
}

function additionalLines(event: StoredEvent): string[] | null {
  if (event.warnings.some(w => /invalid|unsupported|truncated|redacted|duplicate|unparsed|partial-|missing-vtimezone/i.test(w))) return null;
  const fields = event.fields ?? {};
  const extra = fields.icalProperties ?? [];
  if (!Array.isArray(extra) || extra.length > 256) return null;
  const names = new Set<string>();
  for (const line of extra) {
    if (typeof line !== "string") return null;
    const p = parseProperty(line);
    if (!p || redactText(line) !== line || !p.value || (names.has(p.name) && !["RDATE", "EXDATE", "ATTENDEE"].includes(p.name))) return null;
    names.add(p.name);
    if (["DURATION", "RRULE", "RDATE", "EXDATE"].includes(p.name)) {
      if (!event.start || !validTemporalProperty(p, event.start, event.timeSemantics, !!event.end)) return null;
      continue;
    }
    const type = p.params.VALUE?.toUpperCase();
    if (p.params.TZID !== undefined || type && type !== (p.name === "URL" ? "URI" :
        ["ATTENDEE", "ORGANIZER"].includes(p.name) ? "CAL-ADDRESS" : "TEXT")) return null;
    if (p.name === "STATUS" && p.value === "TENTATIVE" && event.status === "unknown") continue;
    if (["DESCRIPTION", "LOCATION"].includes(p.name) && /^(?:[^\\,;]|\\[\\,;nN])*$/.test(p.value)) continue;
    if (["ORGANIZER", "ATTENDEE", "URL"].includes(p.name) && /^(?:mailto|https?):\S+$/i.test(p.value)) continue;
    return null;
  }
  const result = [...extra];
  for (const [name, value] of Object.entries(fields)) {
    if (name === "icalProperties" || name === "vtimezone") continue;
    if (typeof value !== "string" || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || redactText(value) !== value || names.has(name.toUpperCase())) return null;
    if (name === "location" || name === "description") result.push(name.toUpperCase() + ":" + escapeText(value));
    else if (name === "url" && /^https?:\/\/\S+$/i.test(value)) result.push("URL:" + value);
    else if (name === "organizer") result.push(/^mailto:\S+$/i.test(value) ? "ORGANIZER:" + value : "X-PURQIEK-ORGANIZER:" + escapeText(value));
    else return null;
  }
  return result;
}

function exclusionFor(event: StoredEvent): ExportExclusion | null {
  if (!event.start) return { id: event.id, code: "NO_START", reason: "Event has no start time and cannot be exported." };
  const parsed = parseTime(event.start);
  if (!parsed) return { id: event.id, code: "INVALID_TIME", reason: "Invalid calendar time." };
  if (event.timeSemantics === "zoned" && !event.start.timezone) {
    return { id: event.id, code: "ZONED_WITHOUT_TIMEZONE", reason: "Zoned event has no TZID; exporting would imply a timezone." };
  }
  if (event.timeSemantics === "unknown") {
    return { id: event.id, code: "UNSAFE_TIME", reason: "Time semantics are unknown, so no safe ICS representation exists." };
  }
  if (event.start.kind === "date" && parsed.hasTime) {
    return { id: event.id, code: "UNSAFE_TIME", reason: "All-day event carries a time-of-day value." };
  }
  const unsafe = { id: event.id, code: "UNSAFE_TIME" as const, reason: "Time, recurrence or source fields cannot be represented faithfully." };
  if (event.recurrenceId !== undefined && !event.uid?.trim()) return unsafe;
  if (!compatible(event.start, event) || event.recurrenceId !== undefined && !compatible({ kind: event.start.kind, value: event.recurrenceId, timezone: event.start.timezone }, event)) return unsafe;
  if (event.end) {
    if (!compatible(event.end, event)) return unsafe;
    const key = (t: ParsedTime) => t.zone ? utcBasic(t) : basicDateTime(t);
    if (key(parseTime(event.end)!) <= key(parsed)) return unsafe;
  }
  if ([event.uid, event.title, event.start.timezone, event.id, ...event.warnings].some(s => s && (redactText(s) !== s || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)))) return unsafe;
  if (/[\r\n]/.test(event.id) || !zoneLines(event) || !additionalLines(event)) return unsafe;
  return null;
}

function formatStart(event: StoredEvent): string {
  const time = event.start!;
  const parsed = parseTime(time)!;
  if (time.kind === "date") return `DTSTART;VALUE=DATE:${basicDate(parsed)}`;
  if (event.timeSemantics === "utc") return `DTSTART:${utcBasic(parsed)}`;
  if (time.offset || parsed.zone) return `DTSTART:${utcBasic(parsed)}`;
  if (event.timeSemantics === "zoned" && time.timezone) {
    return `DTSTART;TZID=${escapeParam(time.timezone)}:${basicDateTime(parsed)}`;
  }
  return `DTSTART:${basicDateTime(parsed)}`;
}

function escapeParam(value: string): string {
  const encoded = value.replace(/\^/g, "^^").replace(/"/g, "^'").replace(/\r\n?|\n/g, "^n");
  return /[,;:]/.test(encoded) ? '"' + encoded + '"' : encoded;
}

function formatEnd(event: StoredEvent): string | null {
  const end = event.end;
  if (!end || !event.start) return null;
  const parsed = parseTime(end);
  if (!parsed) return null;
  if (end.kind === "date" && event.start.kind === "date") return `DTEND;VALUE=DATE:${basicDate(parsed)}`;
  if (end.kind !== event.start.kind) return null;
  if (event.timeSemantics === "utc" || end.offset || parsed.zone) return `DTEND:${utcBasic(parsed)}`;
  if (event.timeSemantics === "zoned" && end.timezone) return `DTEND;TZID=${escapeParam(end.timezone)}:${basicDateTime(parsed)}`;
  return `DTEND:${basicDateTime(parsed)}`;
}

function formatRecurrenceId(event: StoredEvent): string | null {
  if (!event.recurrenceId) return null;
  const parsed = parseTime({ kind: event.start!.kind, value: event.recurrenceId })!;
  if (!parsed.hasTime) return "RECURRENCE-ID;VALUE=DATE:" + basicDate(parsed);
  if (event.start?.timezone) return "RECURRENCE-ID;TZID=" + escapeParam(event.start.timezone) + ":" + basicDateTime(parsed);
  return parsed.zone ? `RECURRENCE-ID:${utcBasic(parsed)}` : `RECURRENCE-ID:${basicDateTime(parsed)}`;
}

function statusLine(event: StoredEvent): string | null {
  if (event.status === "cancelled") return "STATUS:CANCELLED";
  if (event.status === "confirmed") return "STATUS:CONFIRMED";
  return null;
}

function icsUid(event: StoredEvent): string {
  if (event.uid?.trim()) return event.uid;
  const key = /^[0-9a-f]{64}(?:#[0-9a-f]{64})?$/.test(event.identityKey) ? digestId(event.identityKey) : fnv1a(event.identityKey);
  return "purqiek-" + key + "@purqiek.invalid";
}

export function buildEventsIcs(events: StoredEvent[], options: EventExportOptions): EventExportResult {
  const included: string[] = [];
  const excluded: ExportExclusion[] = [];
  const usedIdentity = new Map<string, string>();
  const uidScopes = new Map<string, string>();
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Purqiek//Purqiek 1.0.0//EN",
    "CALSCALE:GREGORIAN",
    "X-PURQIEK-EXPORT:collected-events",
  ];
  const now = parseTime({ kind: "date-time", value: options.now });
  if (!now?.zone) throw new Error("An explicit generation instant is required.");
  const stamp = utcBasic(now);
  if (!stamp) throw new Error("Generation instant is out of range.");
  const zones = new Map<string, string[]>();
  for (const event of events) {
    const exclusion = exclusionFor(event);
    if (exclusion) {
      excluded.push(exclusion);
      continue;
    }
    const uid = icsUid(event);
    const tzid = event.start?.timezone;
    const scope = JSON.stringify([event.resourceId, event.timeSemantics, tzid]);
    if (uidScopes.has(uid) && uidScopes.get(uid) !== scope) {
      excluded.push({ id: event.id, code: "DUPLICATE_UID", reason: "The UID belongs to another resource or time domain." });
      continue;
    }
    if (tzid) {
      const zone = zoneLines(event)!;
      if (zones.has(tzid) && zones.get(tzid)!.join("\n") !== zone.join("\n")) {
        excluded.push({ id: event.id, code: "UNSAFE_TIME", reason: "Conflicting definitions for the same TZID." });
        continue;
      }
      zones.set(tzid, zone);
    }
    const identity = JSON.stringify([uid, formatRecurrenceId(event)]);
    const duplicateOf = usedIdentity.get(identity);
    if (duplicateOf) {
      excluded.push({
        id: event.id,
        code: "DUPLICATE_UID",
        reason: `UID ${uid}${event.recurrenceId ? ` at RECURRENCE-ID ${event.recurrenceId}` : ""} was already exported (${duplicateOf}).`,
      });
      continue;
    }
    uidScopes.set(uid, scope);
    usedIdentity.set(identity, event.id);
    const eventLines: string[] = ["BEGIN:VEVENT", `UID:${escapeText(uid)}`, `DTSTAMP:${stamp}`, formatStart(event)];
    eventLines.push(...additionalLines(event)!);
    const end = formatEnd(event);
    if (end) eventLines.push(end);
    const recurrence = formatRecurrenceId(event);
    if (recurrence) eventLines.push(recurrence);
    if (event.title) eventLines.push(`SUMMARY:${escapeText(event.title)}`);
    const status = statusLine(event);
    if (status) eventLines.push(status);
    if (event.status === "postponed" || event.status === "rescheduled") eventLines.push(`X-PURQIEK-STATUS:${event.status.toUpperCase()}`);
    if (event.warnings.length > 0) eventLines.push(`X-PURQIEK-WARNINGS:${escapeText([...new Set(event.warnings)].join(","))}`);
    eventLines.push(`X-PURQIEK-EVENT-ID:${event.id}`, "END:VEVENT");
    lines.push(...eventLines);
    included.push(event.id);
  }
  const output = [...lines.slice(0, 5), ...[...zones.values()].flat(), ...lines.slice(5), "END:VCALENDAR"];
  const text = output.map(foldLine).join("\r\n") + "\r\n";
  return { text, included, excluded };
}
