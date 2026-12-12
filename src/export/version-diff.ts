import { parseProperty } from "../detectors/embedded-ical.js";

export interface VersionSnapshot {
  id: string;
  sha256: string;
  size: number;
  text: string;
}

export interface RawDiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

export interface PropertyChange {
  property: string;
  before?: string;
  after: string;
}

export interface ModifiedEvent {
  uid: string;
  changes: PropertyChange[];
}

export interface ComponentDiff {
  parseable: boolean;
  note?: string;
  addedEvents: string[];
  removedEvents: string[];
  modifiedEvents: ModifiedEvent[];
  timezoneChanges: PropertyChange[];
}

export interface VersionComparison {
  before: { id: string; sha256: string; size: number };
  after: { id: string; sha256: string; size: number };
  rawEqual: boolean;
  rawDiff: RawDiffLine[];
  components: ComponentDiff;
}

const MAX_DIFF_LINES = 40_000;
const COMPARED_PROPERTIES = ["UID", "DTSTART", "DTEND", "RRULE", "STATUS"] as const;

function rawDiff(before: string, after: string): RawDiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length * b.length > 4_000_000) return [{ kind: "added", text: "…too large to line-diff…" }];
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const out: RawDiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      if (out.length < MAX_DIFF_LINES) out.push({ kind: "same", text: a[i]! });
      i++; j++;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      if (out.length < MAX_DIFF_LINES) out.push({ kind: "removed", text: a[i]! });
      i++;
    } else {
      if (out.length < MAX_DIFF_LINES) out.push({ kind: "added", text: b[j]! });
      j++;
    }
  }
  while (i < a.length) {
    if (out.length < MAX_DIFF_LINES) out.push({ kind: "removed", text: a[i]! });
    i++;
  }
  while (j < b.length) {
    if (out.length < MAX_DIFF_LINES) out.push({ kind: "added", text: b[j]! });
    j++;
  }
  return out;
}

function unfold(text: string): string[] {
  return text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

interface EventShape {
  uid?: string;
  properties: Map<string, string>;
}

interface CalendarShape {
  events: EventShape[];
  zones: Map<string, string[]>;
  complete: boolean;
}

function firstProperty(lines: string[], name: string): string | undefined {
  for (const line of lines) {
    const prop = parseProperty(line);
    if (prop?.name === name) return prop.value;
  }
  return undefined;
}

function propertyValue(event: string[], name: string): string | undefined {
  for (const line of event) {
    const prop = parseProperty(line);
    if (prop?.name === name) return prop.value;
  }
  return undefined;
}

function shapeOf(text: string): CalendarShape | undefined {
  const lines = unfold(text);
  if (!lines.some((line) => /^BEGIN:VCALENDAR/i.test(line))) return undefined;
  const events: EventShape[] = [];
  const zones = new Map<string, string[]>();
  let block = -1;
  const stack: string[] = [];
  for (const [index, line] of lines.entries()) {
    const control = /^(BEGIN|END):([a-z0-9-]+)$/i.exec(line);
    if (!control) {
      if (/^(BEGIN|END)[;:]/i.test(line)) return undefined;
      continue;
    }
    const kind = control[1]!.toUpperCase();
    const name = control[2]!.toUpperCase();
    if (kind === "BEGIN") {
      if ((name === "VEVENT" || name === "VTIMEZONE") && stack.length === 1) block = index;
      stack.push(name);
      continue;
    }
    stack.pop();
    if (stack.length !== 1 || stack[0] !== "VCALENDAR") continue;
    const range = lines.slice(block, index + 1);
    if (name === "VEVENT") {
      events.push({ uid: propertyValue(range, "UID"), properties: COMPARED_PROPERTIES.filter((p) => p !== "UID").reduce<Map<string, string>>((map, p) => {
        const value = propertyValue(range, p);
        if (value !== undefined) map.set(p, value);
        return map;
      }, new Map()) });
    } else if (name === "VTIMEZONE") {
      const tzid = firstProperty(range, "TZID");
      if (tzid) zones.set(tzid, range.filter((line) => !/^\s*$/.test(line)));
    }
  }
  if (stack.length) return undefined;
  return { events, zones, complete: true };
}

function eventKey(event: EventShape, index: number): string {
  return event.uid ?? `#${index + 1}`;
}

function componentDiff(before: CalendarShape | undefined, after: CalendarShape | undefined): ComponentDiff {
  if (!before || !after) {
    return {
      parseable: false,
      note: "One or both versions are not parseable calendars; only the raw text diff is shown.",
      addedEvents: [], removedEvents: [], modifiedEvents: [], timezoneChanges: [],
    };
  }
  const beforeEvents = new Map<string, EventShape>();
  before.events.forEach((event, index) => beforeEvents.set(eventKey(event, index), event));
  const afterEvents = new Map<string, EventShape>();
  after.events.forEach((event, index) => {
    const key = eventKey(event, index);
    if (!afterEvents.has(key)) afterEvents.set(key, event);
  });
  const addedEvents: string[] = [];
  const removedEvents: string[] = [];
  const modifiedEvents: ModifiedEvent[] = [];
  for (const [key, previous] of beforeEvents) {
    const next = afterEvents.get(key);
    if (!next) {
      removedEvents.push(key);
      continue;
    }
    const changes: PropertyChange[] = [];
    for (const property of COMPARED_PROPERTIES.filter((p) => p !== "UID")) {
      const a = previous.properties.get(property);
      const b = next.properties.get(property);
      if (a !== b && (a !== undefined || b !== undefined)) changes.push({ property, ...(a !== undefined ? { before: a } : {}), after: b ?? "(removed)" });
    }
    if (changes.length) modifiedEvents.push({ uid: key, changes });
  }
  for (const [key] of afterEvents) if (!beforeEvents.has(key)) addedEvents.push(key);
  addedEvents.sort();
  removedEvents.sort();
  modifiedEvents.sort((x, y) => x.uid.localeCompare(y.uid));
  const timezoneChanges: PropertyChange[] = [];
  for (const [tzid, previous] of [...before.zones].sort(([a], [b]) => a.localeCompare(b))) {
    const next = after.zones.get(tzid);
    if (!next) {
      timezoneChanges.push({ property: tzid, before: previous.join("\n"), after: "(removed)" });
    } else if (next.join("\n") !== previous.join("\n")) {
      timezoneChanges.push({ property: tzid, before: previous.join("\n"), after: next.join("\n") });
    }
  }
  for (const [tzid, next] of [...after.zones].sort(([a], [b]) => a.localeCompare(b))) {
    if (!before.zones.has(tzid)) timezoneChanges.push({ property: tzid, after: next.join("\n") });
  }
  return { parseable: true, addedEvents, removedEvents, modifiedEvents, timezoneChanges };
}

export function compareVersions(before: VersionSnapshot, after: VersionSnapshot): VersionComparison {
  const same = before.sha256 === after.sha256 && before.size === after.size;
  return {
    before: { id: before.id, sha256: before.sha256, size: before.size },
    after: { id: after.id, sha256: after.sha256, size: after.size },
    rawEqual: same,
    rawDiff: same ? [] : rawDiff(before.text, after.text),
    components: componentDiff(shapeOf(before.text), shapeOf(after.text)),
  };
}