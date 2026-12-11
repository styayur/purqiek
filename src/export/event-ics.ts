import type { EventExportResult, ExportExclusion, StoredEvent, TimeValue } from "../shared/types.js";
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
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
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
  const stamp = new Date(
    Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second, time.millisecond) - zone * 60_000,
  );
  return `${pad(stamp.getUTCFullYear(), 4)}${pad(stamp.getUTCMonth() + 1)}${pad(stamp.getUTCDate())}T${pad(stamp.getUTCHours())}${pad(stamp.getUTCMinutes())}${pad(stamp.getUTCSeconds())}Z`;
}

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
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

function exclusionFor(event: StoredEvent): ExportExclusion | null {
  if (!event.start) return { id: event.id, code: "NO_START", reason: "Event has no start time and cannot be exported." };
  const parsed = parseTime(event.start);
  if (!parsed) return { id: event.id, code: "INVALID_TIME", reason: `Start value "${event.start.value}" is not a valid calendar time.` };
  if (event.timeSemantics === "zoned" && !event.start.timezone) {
    return { id: event.id, code: "ZONED_WITHOUT_TIMEZONE", reason: "Zoned event has no TZID; exporting would imply a timezone." };
  }
  if (event.timeSemantics === "unknown") {
    return { id: event.id, code: "UNSAFE_TIME", reason: "Time semantics are unknown, so no safe ICS representation exists." };
  }
  if (event.start.kind === "date" && parsed.hasTime) {
    return { id: event.id, code: "UNSAFE_TIME", reason: "All-day event carries a time-of-day value." };
  }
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
  return value.replace(/"/g, "");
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
  const parsed = parseTime({ kind: "date-time", value: event.recurrenceId });
  if (!parsed || !parsed.hasTime) return null;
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

/** Builds a VERIFIED-INDEPENDENT ICS feed from stored candidates. Events that cannot be
 * represented honestly (missing/unsafe time, duplicate identity) are excluded with reasons. */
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
  const stamp = utcBasic(parseTime({ kind: "date-time", value: options.now }) ?? {
    year: 1970,
    month: 1,
    day: 1,
    hour: 0,
    minute: 0,
    second: 0,
    millisecond: 0,
    hasTime: true,
  });
  for (const event of events) {
    const exclusion = exclusionFor(event);
    if (exclusion) {
      excluded.push(exclusion);
      continue;
    }
    const uid = icsUid(event);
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
  lines.push("END:VCALENDAR");
  const text = `${lines.map(foldLine).join("\r\n")}\r\n`;
  return { text, included, excluded };
}
