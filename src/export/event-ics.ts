import type { EventExportResult, ExportExclusion, StoredEvent, TimeValue } from "../shared/types.js";
import { parseProperty } from "../detectors/embedded-ical.js";
import { redactText } from "../shared/url.js";
import { fnv1a } from "../detectors/ids.js";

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
  if ((time.offset && parts.zone !== time.offset) || (time.timezone && (parts.zone || !parts.hasTime))) return null;
  const check = new Date(0);
  check.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  if (check.getUTCFullYear() !== parts.year || check.getUTCMonth() !== parts.month - 1 || check.getUTCDate() !== parts.day) return null;
  if (parts.hour > 23 || parts.minute > 59 || parts.second > 60) return null;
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

function validCalendarDate(text: string): boolean {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(text);
  if (!m) return false;
  const date = m[1] + "-" + m[2] + "-" + m[3];
  return !!parseTime(m[4] ? { kind: "date-time", value: date + "T" + m[4] + ":" + m[5] + ":" + m[6] + m[7] } : { kind: "date", value: date });
}

function validRule(value: string): boolean {
  const seen = new Set<string>();
  for (const part of value.split(";")) {
    const [name, raw, ...rest] = part.split("=");
    if (!name || !raw || rest.length || seen.has(name)) return false;
    seen.add(name);
    if (name === "FREQ" && /^(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(raw)) continue;
    if (/^(COUNT|INTERVAL)$/.test(name) && /^[1-9]\d{0,8}$/.test(raw)) continue;
    if (name === "BYDAY" && raw.split(",").every(s => /^(MO|TU|WE|TH|FR|SA|SU)$/.test(s))) continue;
    return false;
  }
  return seen.has("FREQ");
}

function zoneLines(event: StoredEvent): string[] | null {
  if (!event.start?.timezone) return [];
  const zone = event.fields?.vtimezone;
  if (typeof zone !== "string" || zone.length > 32768 || redactText(zone) !== zone) return null;
  const lines = zone.split(/\r?\n/);
  if (lines[0] !== "BEGIN:VTIMEZONE" || lines.at(-1) !== "END:VTIMEZONE" ||
      lines[1] !== "TZID:" + event.start.timezone) return null;
  let observance = "", count = 0;
  const seen = new Set<string>();
  for (const line of lines.slice(2, -1)) {
    const p = parseProperty(line);
    if (!p || Object.keys(p.params).length) return null;
    if (p.name === "BEGIN" && !observance && /^(STANDARD|DAYLIGHT)$/.test(p.value)) {
      observance = p.value;
      seen.clear();
      continue;
    }
    if (!observance) return null;
    if (p.name === "END" && p.value === observance) {
      if (!["DTSTART", "TZOFFSETFROM", "TZOFFSETTO"].every(k => seen.has(k))) return null;
      count++;
      observance = "";
      continue;
    }
    if (seen.has(p.name) && p.name !== "RDATE" && p.name !== "TZNAME") return null;
    seen.add(p.name);
    if (/^TZOFFSET(FROM|TO)$/.test(p.name) && /^[+-](?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?$/.test(p.value) && !/^-0+$/.test(p.value)) continue;
    if (/^(DTSTART|RDATE)$/.test(p.name) && p.value.split(",").every(v => v.length === 15 && validCalendarDate(v))) continue;
    if (p.name === "TZNAME") continue;
    if (p.name === "RRULE" && /^FREQ=YEARLY;BYMONTH=(?:[1-9]|1[012]);BYDAY=-?[1-5](?:MO|TU|WE|TH|FR|SA|SU)$/.test(p.value)) continue;
    return null;
  }
  return !observance && count ? lines : null;
}

function additionalLines(event: StoredEvent): string[] | null {
  if (event.warnings.some(w => /invalid|unsupported|truncated|redacted|duplicate|unparsed|partial-/.test(w))) return null;
  const fields = event.fields ?? {};
  const extra = fields.icalProperties ?? [];
  if (!Array.isArray(extra) || extra.length > 256) return null;
  const names = new Set<string>();
  for (const line of extra) {
    const p = parseProperty(line);
    if (!p || redactText(line) !== line || !p.value || (names.has(p.name) && !["RDATE", "EXDATE", "ATTENDEE"].includes(p.name))) return null;
    names.add(p.name);
    if (p.name === "DURATION" && !event.end && /^\+?P(?:\d+W|(?:\d+D)?(?:T(?:\d+H(?:\d+M(?:\d+S)?)?|\d+M(?:\d+S)?|\d+S))?)$/.test(p.value)
      && /[1-9]/.test(p.value) && !(event.timeSemantics === "date" && p.value.includes("T"))) continue;
    if (p.name === "RRULE" && validRule(p.value) && event.timeSemantics !== "offset") continue;
    if (p.name === "RDATE" || p.name === "EXDATE") {
      if (p.params.TZID !== event.start?.timezone || (event.timeSemantics === "date") !== (p.params.VALUE === "DATE")) return null;
      if (p.value.split(",").every(v => validCalendarDate(v) &&
        (v.length === 8 ? "date" : v.endsWith("Z") ? "utc" : p.params.TZID ? "zoned" : "floating") === event.timeSemantics)) continue;
      return null;
    }
    if (p.name === "STATUS" && p.value === "TENTATIVE" && event.status === "unknown") continue;
    if (["DESCRIPTION", "LOCATION"].includes(p.name)) continue;
    if (["ORGANIZER", "ATTENDEE", "URL"].includes(p.name) && /^(?:mailto|https?):\S+$/i.test(p.value)) continue;
    return null;
  }
  const result = [...extra];
  for (const [name, value] of Object.entries(fields)) {
    if (name === "icalProperties" || name === "vtimezone") continue;
    if (typeof value !== "string" || redactText(value) !== value || names.has(name.toUpperCase())) return null;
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
  const uid = event.uid?.trim();
  if (uid) return uid;
  return `purqiek-${fnv1a(event.identityKey)}@purqiek.invalid`;
}

export function buildEventsIcs(events: StoredEvent[], options: EventExportOptions): EventExportResult {
  const included: string[] = [];
  const excluded: ExportExclusion[] = [];
  const usedIdentity = new Map<string, string>();
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Purqiek//Purqiek 0.1.0//EN",
    "CALSCALE:GREGORIAN",
    "X-PURQIEK-EXPORT:collected-events",
  ];
  const now = parseTime({ kind: "date-time", value: options.now });
  if (!now?.zone) throw new Error("An explicit generation instant is required.");
  const stamp = utcBasic(now);
  const zones = new Map<string, string[]>();
  for (const event of events) {
    const exclusion = exclusionFor(event);
    if (exclusion) {
      excluded.push(exclusion);
      continue;
    }
    const uid = icsUid(event);
    const tzid = event.start?.timezone;
    if (tzid) {
      const zone = zoneLines(event)!;
      if (zones.has(tzid) && zones.get(tzid)!.join("\n") !== zone.join("\n")) {
        excluded.push({ id: event.id, code: "UNSAFE_TIME", reason: "Conflicting definitions for the same TZID." });
        continue;
      }
      zones.set(tzid, zone);
    }
    const identity = `${uid}|${event.recurrenceId ?? ""}`;
    const duplicateOf = usedIdentity.get(identity);
    if (duplicateOf) {
      excluded.push({
        id: event.id,
        code: "DUPLICATE_UID",
        reason: `UID ${uid}${event.recurrenceId ? ` at RECURRENCE-ID ${event.recurrenceId}` : ""} was already exported (${duplicateOf}).`,
      });
      continue;
    }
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
  lines.splice(5, 0, ...[...zones.values()].flat());
  lines.push("END:VCALENDAR");
  const text = `${lines.map(foldLine).join("\r\n")}\r\n`;
  return { text, included, excluded };
}
