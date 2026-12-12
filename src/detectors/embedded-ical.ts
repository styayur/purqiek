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
  if (kind !== "DATE" && kind !== "DATE-TIME" || tzid && (!tzid.trim() || tzid.length > 128 || /[\x00-\x1F\x7F]/.test(tzid) || kind === "DATE" || /Z$|[+-]\d{4}$/.test(property.value))) {
    return { semantics: "unknown", warning: "invalid-time-parameters" };
  }
  if (kind === "DATE") {
    const iso = isoFromDigits(property.value);
    if (!iso) return { semantics: "unknown", warning: "invalid-date-value" };
    return { time: { kind: "date", value: iso }, semantics: "date" };
  }
  const parsed = isoFromDateTime(property.value);
  if (!parsed) return { semantics: "unknown", warning: "invalid-date-time-value" };
  if (property.value.slice(13, 15) === "60") return { semantics: "unknown", warning: "unsupported-leap-second" };
  if (parsed.kind === "utc") return { time: { kind: "date-time", value: parsed.value }, semantics: "utc" };
  if (parsed.kind === "offset") return { time: { kind: "date-time", value: parsed.value, offset: parsed.offset }, semantics: "offset", warning: "unsupported-ical-offset" };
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


function allowedParams(property: IcsProperty, names: string[], type: string): boolean {
  return Object.keys(property.params).every(k => names.includes(k)) &&
    (property.params.VALUE?.toUpperCase() ?? type) === type;
}

function positiveDuration(value: string, allDay: boolean): boolean {
  const match = /^\+?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H(?:([0-9]+)M(?:(\d+)S)?)?|(\d+)M(?:(\d+)S)?|(\d+)S))?)$/i.exec(value);
  if (!match || allDay && /T/i.test(value)) return false;
  const days = 7 * Number(match[1] ?? 0) + Number(match[2] ?? 0);
  const seconds = days * 86400 + Number(match[3] ?? 0) * 3600 +
    Number(match[4] ?? match[6] ?? 0) * 60 + Number(match[5] ?? match[7] ?? match[8] ?? 0);
  return seconds > 0 && Number.isSafeInteger(seconds) && seconds < 3652059 * 86400;
}

const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function validRule(value: string, start: TimeValue, semantics: TimeSemantics): boolean {
  if (semantics === "offset" || semantics === "unknown" || !/^FREQ=/i.test(value)) return false;
  const parts = new Map<string, string>();
  for (const item of value.toUpperCase().split(";")) {
    const pair = /^([A-Z]+)=([^=;]+)$/.exec(item);
    if (!pair || parts.has(pair[1]!)) return false;
    parts.set(pair[1]!, pair[2]!);
  }
  const freq = parts.get("FREQ");
  if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return false;
  const day = new Date(0);
  day.setUTCFullYear(Number(start.value.slice(0, 4)), Number(start.value.slice(5, 7)) - 1, Number(start.value.slice(8, 10)));
  const weekday = weekdays[day.getUTCDay()]!;
  for (const [key, raw] of parts) {
    if (key === "FREQ") continue;
    if (["COUNT", "INTERVAL"].includes(key) && /^[1-9]\d{0,8}$/.test(raw)) continue;
    if (key === "WKST" && weekdays.includes(raw)) continue;
    if (key === "BYDAY") {
      const days = raw.split(",");
      if (!days.every(d => weekdays.includes(d)) || !days.includes(weekday)) return false;
      continue;
    }
    if (key === "BYMONTH") {
      const months = raw.split(",");
      if (!months.every(m => /^(?:0?[1-9]|1[012])$/.test(m)) || !months.map(Number).includes(day.getUTCMonth() + 1)) return false;
      continue;
    }
    if (key === "UNTIL" && !parts.has("COUNT")) {
      const until = parseTimeValue({ name: "UNTIL", params: { VALUE: semantics === "date" ? "DATE" : "DATE-TIME" }, value: raw });
      if (!until.time || until.warning || until.semantics !== (semantics === "zoned" ? "utc" : semantics)) return false;
      if (semantics !== "zoned" && until.time.value < start.value) return false;
      continue;
    }
    return false;
  }
  return true;
}

export function validTemporalProperty(p: IcsProperty, start: TimeValue, semantics: TimeSemantics, hasEnd: boolean): boolean {
  if (p.name === "DURATION") return !hasEnd && allowedParams(p, ["VALUE"], "DURATION") && positiveDuration(p.value, semantics === "date");
  if (p.name === "RRULE") return allowedParams(p, ["VALUE"], "RECUR") && validRule(p.value, start, semantics);
  if (p.name !== "RDATE" && p.name !== "EXDATE") return false;
  const period = p.name === "RDATE" && p.params.VALUE?.toUpperCase() === "PERIOD";
  if (Object.keys(p.params).some(k => k !== "TZID" && k !== "VALUE") || p.params.TZID !== start.timezone) return false;
  if (period && semantics === "date") return false;
  const params = period ? { ...p.params, VALUE: "DATE-TIME" } : p.params;
  return p.value.split(",").every(value => {
    if (!period) {
      const time = parseTimeValue({ ...p, params, value });
      return !!time.time && !time.warning && time.semantics === semantics;
    }
    const [from, to, ...rest] = value.split("/");
    if (!from || !to || rest.length) return false;
    const first = parseTimeValue({ ...p, params, value: from });
    if (first.warning || first.semantics !== semantics || !first.time) return false;
    if (positiveDuration(to, false)) return true;
    const last = parseTimeValue({ ...p, params, value: to });
    return !last.warning && last.semantics === semantics && !!last.time && last.time.value > first.time.value;
  });
}

// Use Gregorian field arithmetic only. These counts represent wall clocks, not instants.
function wallSeconds(value: string): number {
  const raw = value.replace(/[-:]/g, "");
  const date = new Date(0);
  date.setUTCFullYear(Number(raw.slice(0, 4)), Number(raw.slice(4, 6)) - 1, Number(raw.slice(6, 8)));
  date.setUTCHours(Number(raw.slice(9, 11)), Number(raw.slice(11, 13)), Number(raw.slice(13, 15)));
  return date.getTime() / 1000;
}

function annualOnset(year: number, rule: RegExpExecArray, clock: number): number {
  const month = Number(rule[1]) - 1, ordinal = Number(rule[2]);
  const date = new Date(0);
  date.setUTCFullYear(year, ordinal > 0 ? month : month + 1, ordinal > 0 ? 1 : 0);
  const direction = Math.sign(ordinal);
  const delta = direction * (weekdays.indexOf(rule[3]!) - date.getUTCDay());
  const days = (delta + 7) % 7 + (Math.abs(ordinal) - 1) * 7;
  return date.getTime() / 1000 + direction * days * 86400 + clock;
}

// The extension carries validated observances verbatim. It never substitutes a host timezone.
export function validatedZone(value: unknown, id: string, start?: TimeValue, end?: TimeValue): string[] | null {
  if (typeof value !== "string" || value.length > 32768 || !id.trim() || id.length > 128 ||
      /[\x00-\x1F\x7F\\,;]/.test(id) || redactText(value) !== value) return null;
  const lines = value.split(/\r?\n/);
  if (lines[0] !== "BEGIN:VTIMEZONE" || lines.at(-1) !== "END:VTIMEZONE" || lines[1] !== "TZID:" + id) return null;
  const onsets = new Set<string>();
  const offsets: number[] = [];
  const rules: { rule: RegExpExecArray; first: number; clock: number }[] = [];
  let observance = "", earliest = "", onset = "", annual = "";
  const seen = new Set<string>();
  for (const line of lines.slice(2, -1)) {
    const p = parseProperty(line);
    if (!p || Object.keys(p.params).length) return null;
    if (p.name === "BEGIN" && !observance && /^(STANDARD|DAYLIGHT)$/.test(p.value)) {
      observance = p.value;
      onset = annual = "";
      seen.clear();
      continue;
    }
    if (!observance) return null;
    if (p.name === "END" && p.value === observance) {
      if (!["DTSTART", "TZOFFSETFROM", "TZOFFSETTO"].every(k => seen.has(k))) return null;
      if (annual) {
        const rule = /^FREQ=YEARLY;BYMONTH=([1-9]|1[012]);BYDAY=(-?[1-4])(MO|TU|WE|TH|FR|SA|SU)$/.exec(annual);
        if (!rule || Number(rule[1]) !== Number(onset.slice(4, 6))) return null;
        const first = wallSeconds(onset);
        const clock = (first % 86400 + 86400) % 86400;
        if (annualOnset(Number(onset.slice(0, 4)), rule, clock) !== first) return null;
        rules.push({ rule, first, clock });
      }
      observance = "";
      continue;
    }
    if (seen.has(p.name) && p.name !== "RDATE" && p.name !== "TZNAME") return null;
    seen.add(p.name);
    if (/^TZOFFSET(FROM|TO)$/.test(p.name) && /^[+-](?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?$/.test(p.value) && !/^-0+$/.test(p.value)) {
      const seconds = Number(p.value.slice(1, 3)) * 3600 + Number(p.value.slice(3, 5)) * 60 + Number(p.value.slice(5));
      offsets.push(p.value[0] === "-" ? -seconds : seconds);
      continue;
    }
    if (p.name === "DTSTART" || p.name === "RDATE") {
      for (const date of p.name === "DTSTART" ? [p.value] : p.value.split(",")) {
        const parsed = isoFromDateTime(date);
        if (parsed?.kind !== "local" || date.endsWith("60") || onsets.has(date) || onsets.size >= 256) return null;
        onsets.add(date);
        if (p.name === "DTSTART") onset = date;
        if (!earliest || parsed.value < earliest) earliest = parsed.value;
      }
      continue;
    }
    if (p.name === "TZNAME" && p.value.trim() && /^(?:[^\\,;]|\\[\\,;nN])*$/.test(p.value)) continue;
    if (p.name === "RRULE" && p.value) { annual = p.value; continue; }
    return null;
  }
  if (observance || !earliest || start && earliest > start.value) return null;
  if (start && end) {
    const from = wallSeconds(start.value), to = wallSeconds(end.value);
    const spread = Math.max(...offsets) - Math.min(...offsets);
    if (!(to > from)) return null;
    // A short interval is safe only if no supplied onset can separate its endpoints.
    // Spread is under 48 hours, so this window intersects at most two calendar years.
    if (to - from <= spread) {
      const near = (time: number) => time >= from - spread && time <= to + spread;
      for (const date of onsets) if (near(wallSeconds(date))) return null;
      const firstYear = new Date((from - spread) * 1000).getUTCFullYear();
      const lastYear = new Date((to + spread) * 1000).getUTCFullYear();
      for (const { rule, first, clock } of rules) {
        for (let year = firstYear; year <= lastYear; year++) {
          const time = annualOnset(year, rule, clock);
          if (time >= first && near(time)) return null;
        }
      }
    }
  }
  return lines;
}

const MAX_EVENTS = 100;
const temporal = ["DURATION", "RRULE", "RDATE", "EXDATE"];
const attached = [...temporal, "DESCRIPTION", "LOCATION", "ORGANIZER", "ATTENDEE", "URL"];
const retained = ["DTSTAMP", "UID", "SUMMARY", "DTSTART", "DTEND", "RECURRENCE-ID"];

function readEvent(lines: string[], zones: Map<string, string>, incomplete: boolean): ParsedIcsEvent {
  const first = new Map<string, IcsProperty>();
  const extra: string[] = [];
  const checks: IcsProperty[] = [];
  const issues = new Set<string>();
  if (incomplete) issues.add("invalid-calendar-structure");
  let depth = 0;
  for (const line of lines) {
    if (/^BEGIN:/i.test(line)) {
      issues.add(/^BEGIN:VALARM$/i.test(line) ? "unsupported-child" : "invalid-nesting");
      depth++;
      continue;
    }
    if (depth) {
      if (/^END:/i.test(line)) depth--;
      continue;
    }
    if (!line) continue;
    const prop = parseProperty(line);
    if (!prop) { issues.add("invalid-property"); continue; }
    if (redactText(line) !== line) { issues.add("redacted-property"); continue; }
    if (first.has(prop.name) && !["RDATE", "EXDATE", "ATTENDEE"].includes(prop.name)) issues.add("duplicate-property");
    if (first.size >= 256 || extra.length >= 256) { issues.add("property-truncated"); continue; }
    if (!first.has(prop.name)) first.set(prop.name, prop);
    if (attached.includes(prop.name)) {
      extra.push(line);
      if (temporal.includes(prop.name)) checks.push(prop);
    } else if (prop.name === "STATUS") {
      if (prop.value === "TENTATIVE") extra.push(line);
      else if (!/^(?:CANCELLED|CONFIRMED)$/i.test(prop.value)) issues.add("invalid-status");
      if (!allowedParams(prop, ["VALUE"], "TEXT")) issues.add("unsupported-parameter");
    } else if (!retained.includes(prop.name)) {
      issues.add("unsupported-property");
    } else if (prop.name === "SUMMARY" || prop.name === "UID") {
      if (!allowedParams(prop, ["VALUE"], "TEXT")) issues.add("unsupported-parameter");
      if (/\\(?![\\,;nN])/.test(prop.value)) issues.add("invalid-text");
    } else if (prop.name === "DTSTAMP") {
      const stamp = parseTimeValue(prop);
      if (stamp.semantics !== "utc" || stamp.warning) issues.add("invalid-dtstamp");
    } else if (Object.keys(prop.params).some(k => !["TZID", "VALUE"].includes(k))) issues.add("unsupported-parameter");
  }
  const start = parseTimeValue(first.get("DTSTART"));
  const end = parseTimeValue(first.get("DTEND"));
  if (start.warning) issues.add(start.warning);
  if (end.warning) issues.add(end.warning);
  if (!start.time) issues.add("missing-start");
  if (end.time && (!start.time || end.semantics !== start.semantics || start.time.timezone !== end.time.timezone ||
      end.time.value <= start.time.value)) issues.add("invalid-end");
  for (const check of checks) {
    if (!start.time || !validTemporalProperty(check, start.time, start.semantics, first.has("DTEND"))) {
      issues.add("invalid-or-unsupported-" + check.name.toLowerCase());
    }
  }
  const fields: Record<string, string | string[]> = {};
  if (extra.length) fields.icalProperties = extra;
  if (start.time?.timezone) {
    const zone = zones.get(start.time.timezone);
    if (zone && validatedZone(zone, start.time.timezone, start.time, end.time)) fields.vtimezone = zone;
    else if (zone && end.time && validatedZone(zone, start.time.timezone, start.time)) {
      fields.vtimezone = zone;
      issues.add("unsupported-zoned-interval");
    } else issues.add(zone === undefined ? "missing-vtimezone" : "invalid-vtimezone");
  }
  const uid = first.get("UID")?.value;
  const recurrenceId = first.get("RECURRENCE-ID");
  let recurrence: string | undefined;
  if (recurrenceId) {
    const parsed = parseTimeValue(recurrenceId);
    if (!uid || !parsed.time || parsed.warning || parsed.semantics !== start.semantics ||
        parsed.time.timezone !== start.time?.timezone || recurrenceId.params.RANGE !== undefined) {
      issues.add("unsupported-recurrence-id");
    } else recurrence = parsed.time.value;
  }
  const status = statusFromIcs(first.get("STATUS")?.value);
  const event: ParsedIcsEvent = {
    semantics: start.semantics,
    status: !start.time && status === "unknown" ? "incomplete" : status,
    warnings: [...issues],
  };
  if (Object.keys(fields).length) event.fields = fields;
  if (uid) event.uid = unescapeText(uid);
  if (recurrence) event.recurrenceId = recurrence;
  const summary = first.get("SUMMARY")?.value;
  if (summary) event.summary = unescapeText(summary);
  if (start.time) event.start = start.time;
  if (end.time) event.end = end.time;
  return event;
}

export function parseIcsEvents(text: string, diagnostics: string[] = []): ParsedIcsEvent[] {
  const maxBytes = 2 * 1024 * 1024;
  if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes || text.split("\n", 100001).length > 100000) {
    diagnostics.push("ICS_LIMIT");
    return [];
  }
  const lines = unfold(text.replace(/^\uFEFF/, ""));
  const events: ParsedIcsEvent[] = [];
  const notes = new Set<string>();
  const stack: string[] = [];
  const zones = new Map<string, string>();
  const pending: [number, number][] = [];
  let block = 0;
  let calendars = 0;
  let incomplete = false;
  function closeCalendar() {
    for (const [from, to] of pending) {
      const event = readEvent(lines.slice(from + 1, to), zones, incomplete);
      if (event.warnings.length) notes.add("ICS_PARTIAL_EVENT");
      events.push(event);
    }
    zones.clear();
    pending.length = 0;
    incomplete = false;
  }
  for (const [index, line] of lines.entries()) {
    const control = /^(BEGIN|END):([a-z0-9-]+)$/i.exec(line);
    if (!control) {
      if (/^(BEGIN|END)[;:]/i.test(line)) {
        incomplete = true;
        notes.add("ICS_INVALID_NESTING");
      }
      continue;
    }
    const name = control[2]!.toUpperCase();
    if (control[1]!.toUpperCase() === "BEGIN") {
      if (stack.length >= 16) {
        notes.add("ICS_LIMIT");
        incomplete = true;
        break;
      }
      if (!stack.length && name === "VCALENDAR") calendars++;
      else if (!stack.length || name === "VCALENDAR" || (name === "VEVENT" || name === "VTIMEZONE") && stack.at(-1) !== "VCALENDAR") {
        notes.add("ICS_INVALID_NESTING");
      }
      if (stack.length === 1) block = index;
      stack.push(name);
      continue;
    }
    if (stack.at(-1) !== name) {
      incomplete = true;
      notes.add("ICS_INVALID_NESTING");
      continue;
    }
    stack.pop();
    if (!stack.length && name === "VCALENDAR") closeCalendar();
    if (stack.length !== 1 || stack[0] !== "VCALENDAR") continue;
    if (name === "VEVENT") {
      if (pending.length + events.length < MAX_EVENTS) pending.push([block, index]);
      else notes.add("ICS_EVENTS_TRUNCATED");
    } else if (name === "VTIMEZONE") {
      const raw = lines.slice(block, index + 1);
      const id = raw.find(s => /^TZID:/i.test(s))?.slice(5);
      const value = raw.join("\r\n");
      if (!id || zones.has(id) || !validatedZone(value, id)) {
        notes.add("INVALID_VTIMEZONE");
        if (id) zones.set(id, "");
      } else zones.set(id, value);
    } else if (["VALARM", "STANDARD", "DAYLIGHT"].includes(name)) {
      notes.add("ICS_INVALID_NESTING");
    } else notes.add("ICS_UNSUPPORTED_COMPONENT");
  }
  if (stack.length || !calendars) {
    notes.add("ICS_INCOMPLETE");
    incomplete = true;
    closeCalendar();
  }
  diagnostics.push(...notes);
  return events;
}
