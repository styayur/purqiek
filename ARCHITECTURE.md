# Candidate architecture

The worker validates sender context, reads bounded response streams and commits resource links and capture versions in one IndexedDB transaction. See [current API and data flow](docs/engineering/candidate.md). The [archive guide](docs/engineering/archive.md) covers the current database and the differences between v1.0.0 and source builds. The following sections document Genesis (v0.1.0).

# Architecture

Purqiek is a Manifest V3 extension with three runtime contexts: an injected
detector in the page's isolated world, a service worker, and extension pages
(popup and side panel). Data flows in one direction: page → worker → IndexedDB
→ side panel → user-initiated file downloads. The collection stays on the device. Fetching a linked calendar sends a request to the page’s server.

## Contexts

```
page DOM
  │  (explicit user action only)
  ▼
content/inject.ts            isolated world, synchronous detection
  │  ScanPayload (resources, candidates, evidence, diagnostics)
  ▼
chrome.runtime message
  ▼
background/background.ts     fetch policy, merge, persistence, export building
  │
  ├─ storage/db.ts ──────────► IndexedDB: resources, events, originals, meta
  │
  ├─ same-origin HTTP(S) fetch of linked ICS (bounded)
  │
  └─ export/* ───────────────► FilePayload (base64) ──► sidepanel download
```

- `src/detectors/` — pure, synchronous detection over a `Document`. No network.
- `src/content/inject.ts` — installs `globalThis.__purqiekDetect` in the isolated
  world and returns a structured payload.
- `src/background/background.ts` — the only context that performs network I/O;
  it also owns merging and export construction.
- `src/storage/` — identity, merge/conflict rules, and IndexedDB access.
- `src/export/` — events ICS, Discovery Bundle, and feed list builders.
- `src/shared/` — types, URL sanitization, hashing, message contracts, version.

## Detection

`detectDocument(document, context)` runs synchronously and returns resources
and event candidates plus warnings. Detectors:

| Detector | Source | Coverage |
| --- | --- | --- |
| links | `<a href>`, `<link rel="alternate" type="text/calendar">`, `webcal://` | Link-only until fetched |
| embedded | `<pre>`, `<code>`, `<script>` containing `BEGIN:VCALENDAR` | Complete if parsed |
| JSON-LD | `script[type="application/ld+json"]`, arrays, `@graph`, `EventSeries` | Complete or partial |
| Microdata | `itemtype` ending `/Event` or `#Event` | Complete or partial |
| h-event | `.h-event` with `dt-start`/`p-name`/`u-uid` | Complete or partial |

Each candidate carries an evidence item (detector, source kind, selector or
URL, method). Broken JSON-LD blocks produce warnings and lower coverage to
partial; they never fabricate events. Limit: 200 resources and 500 candidates
per scan.

## Time semantics

Event times are a discriminated union: `date`, `floating`, `zoned`, `utc`,
`offset`. Detection and export never coerce floating or zoned values into a UTC
instant. ICS export writes `VALUE=DATE` for dates, no `Z` for floating, and
`TZID=` for zoned values. Missing or unparsable start times make an event
incomplete and exclude it from ICS export with a reason.

## Fetch policy

The worker fetches a linked resource only when all hold:

1. The scheme is `http:` or `https:`, and the origin equals the scanned page's
   origin.
2. The URL is not classified as sensitive (credentials or credential-like query
   parameters); sensitive URLs are stored redacted and never fetched.
3. Fewer than 5 files have been fetched in this scan.
4. The response is under 5 MB and completes within 15 s.

`webcal://`, cross-origin, and sensitive URLs remain link-only, with diagnostic
codes recorded on the resource. Fetched bytes are hashed with SHA-256 and stored
as originals. A link placeholder is replaced by parsed events only when the
response actually contains `BEGIN:VCALENDAR`.

## Identity and merge

- Resource identity: sanitized absolute URL.
- Event identity: `uid|recurrenceId` when a UID exists, else `uid`, else a
  deterministic `page|resource|candidateId` key.
- Fingerprint: title, start/end, time semantics, status. Same identity and same
  fingerprint updates sources and timestamps. Same identity with a different
  fingerprint is kept as a separate `#cN` variant with `conflict: true` and a
  shared `conflictGroup`; the canonical event is also flagged.
- Access state only upgrades (for example `not-read` → `parsed`); it is never
  downgraded by a later weaker scan.

## Storage

IndexedDB database `purqiek` version 1: `resources` and `events` keyed by
identity, `originals` keyed by resource id, and a `meta` store for the last scan
summary. Clearing removes all stores. Exports strip stored-only fields and
include only schema-defined data.

## Exports

- `buildEventsIcs` validates time values, excludes invalid or unsafe events with
  reasons, folds lines at 75 octets, escapes text, and emits deterministic
  synthetic UIDs only for candidates without one.
- `buildDiscoveryBundle` validates against the normative schema, synthesizes
  missing evidence from the detection method, filters originals to referenced
  resources, redacts sensitive URLs, and reports conflicts.
- `buildFeedList` exports only sanitized links.

The side panel receives a base64 `FilePayload` from the worker and triggers a
real download with a Blob and an anchor. No `downloads` permission is requested.

## Trust boundaries

- The page is untrusted: detection only reads the DOM and applies size limits.
- The worker trusts only messages from its own extension pages (`sender.id`
  check) and never evaluates remote code.
- Extension pages run under `script-src 'self'` with no remote resources.
- The site is static with no scripts, fonts, or analytics.

## Test harness

The release manifest has zero host permissions, so automated Chromium cannot
grant `activeTab`. Full-pipeline E2E therefore uses `dist/extension-e2e`, whose
manifest adds only `host_permissions: ["http://127.0.0.1/*"]` for the local
fixture origin. This is a test artifact, is never packaged, and is disclosed in
the acceptance record. The release build is tested separately for zero host
permissions and no network requests while idle.
