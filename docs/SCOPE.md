# Scope and support matrix — v0.1.0

For the current development branch use the [candidate matrix and migration guide](engineering/candidate.md). This page documents the historical release.

This document is the authoritative statement of what Purqiek 0.1.0 detects,
stores, converts, and refuses. "Preserved" or "link-only" is not a claim that
the resource was fetched or understood.

## Detection sources

| Source | Detected | Stored | Events | Notes |
| --- | --- | --- | --- | --- |
| `<a href>` to `.ics`/`.ical`/`.ifb`, or `webcal://` | Yes | URL | Only after a permitted fetch | Relative URLs are resolved and sanitized |
| `<link rel="alternate" type="text/calendar">` | Yes | URL | Only after a permitted fetch | Deduplicated by absolute URL |
| Embedded `BEGIN:VCALENDAR` in `<pre>`, `<code>`, `<script>` | Yes | Text + evidence | Yes | 2 MB cap, 100 events per block |
| JSON-LD `Event`, array, `@graph`, `EventSeries` | Yes | Events + evidence | Yes | Depth 8; broken blocks lower coverage |
| Microdata `itemtype` ending `/Event` or `#Event` | Yes | Events + evidence | Yes | Start, name, identifier |
| h-event (`.h-event`) | Yes | Events + evidence | Yes | `dt-start`, `p-name`, `u-uid` |
| RDFa | — | — | — | Not implemented |
| Other JSON APIs / DOM heuristics | — | — | — | Not implemented |

## Resource access states

| State | Meaning |
| --- | --- |
| `not-read` | Discovered link; no body read |
| `awaiting-permission` | Reading was blocked by browser permissions |
| `read` | Body read but not semantically parsed |
| `parsed` | Events were extracted |
| `inaccessible` | Resource could not be reached |
| `error` | Fetch or parse failed |

Access upgrades over time (`not-read` → `parsed`) and never downgrades.

## Coverage scopes

| Scope | Meaning |
| --- | --- |
| `complete` | The detector covered the whole resource as declared |
| `partial` | Some input was malformed or skipped; warnings explain |
| `viewport-only` | Only a visible region was considered |
| `date-window` | Only a declared date range was considered |
| `unknown` | Coverage cannot be stated |

## Time semantics

| Kind | Input example | Stored | ICS export |
| --- | --- | --- | --- |
| DATE | `VALUE=DATE:20260120` | Date only | `VALUE=DATE` |
| Floating | `DTSTART:20260120T100000` | Wall-clock time | No `Z`, no `TZID` |
| Zoned | `TZID=Europe/Berlin` | Wall time + TZID | `TZID=Europe/Berlin` |
| UTC | `...Z` | UTC instant | `...Z` |
| Numeric offset | `+0200` | Offset retained | Converted to explicit UTC in events ICS |

No floating or zoned value is converted to an implied UTC instant. Events with
missing or unparsable start times are incomplete and excluded from events ICS
with a reason.

## Identity and conflicts

| Rule | Behavior |
| --- | --- |
| Event UID + RECURRENCE-ID | Primary identity |
| Event UID only | Secondary identity |
| No UID | Deterministic `page|resource|candidate` identity |
| Same identity, same fingerprint | Sources and timestamps update |
| Same identity, different fingerprint | New `#cN` variant, `conflict: true`, shared `conflictGroup` |

## Fetching

| Rule | Limit |
| --- | --- |
| Scheme | `http:` or `https:` only |
| Origin | Must equal the scanned page origin |
| Sensitive URL | Never fetched; stored redacted |
| Fetches per scan | 5 |
| Response size | 5 MB |
| Timeout | 15 s |
| Body check | Must contain `BEGIN:VCALENDAR` to replace a link with events |

In v0.1.0, cross-origin and `webcal://` resources remain links. This version has no manual grant option.

## Exports

| Export | Includes | Excludes |
| --- | --- | --- |
| Discovery Bundle | Resources, events, evidence, originals with SHA-256, coverage, warnings | Stored-only fields; unreferenced originals |
| Events ICS | Valid, non-duplicate events | Invalid or unsafe times, duplicate UID + RECURRENCE-ID; reasons recorded |
| Feed list | Sanitized resource URLs | Events, fetched bodies |
| Original file | Exact fetched bytes | Nothing; this is not a reserialization |

## Out of scope

- Accounts, OAuth, CalDAV, cloud sync, store distribution.
- Background or cross-tab scanning; history, cookies, or webRequest access.
- Recurrence expansion; recurrence data is not turned into occurrences.
- Time-zone inference for floating or unknown values.
- Automatic cross-origin fetching and all `webcal://` fetching.
- OCR, LLM extraction, remote code, or server-side processing.
