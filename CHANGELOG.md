# Changelog

## Unreleased

- Allow user-initiated cross-origin HTTP(S) calendar retrieval after an optional host grant. Scans still skip cross-origin links. Revoking access preserves local copies.

## 1.0.0

Search collected events by title, UID or date and filter conflicts. Review version history, restore captures and export selected sources. Scans remain user initiated and same-origin. Raw captures may expose private data. Metadata-only bundles are the default. Upgrades cannot recover previously overwritten originals.

Bounded calendar discovery and reads, resource-scoped identities, versioned IndexedDB capture, guarded raw export and verified Bundle relationships. See the [candidate migration guide](docs/engineering/candidate.md).

## 0.1.0 — Genesis (2026-12-12)

First public release. Local-first calendar discovery for Chrome and Edge
(Manifest V3, unpacked installation).

- Explicit active-tab scanning from the popup or side panel.
- Detectors for ICS links, `text/calendar` alternates, `webcal` links, embedded
  `VCALENDAR`, JSON-LD (`Event`, `@graph`, `EventSeries`), Microdata, and h-event.
- Evidence and coverage recorded per resource; broken input lowers coverage
  instead of fabricating events.
- Same-origin HTTP(S) ICS fetching with original bytes, SHA-256, size, count,
  and time limits. Sensitive URLs are redacted and never fetched.
- IndexedDB collection that survives service-worker and browser restarts.
- Identity merge on UID + RECURRENCE-ID or a deterministic page-scoped id;
  conflicting bodies are preserved as variants.
- Exports: `purqiek-discovery/1` Discovery Bundle, collected events ICS, feed
  list, and original file.
- Byte-identical copy of the normative Discovery Bundle schema with SHA-256
  contract check.
- Static product site and privacy page with no scripts, remote fonts, or
  telemetry.

### Known limitations

- No Chrome Web Store or Edge Add-ons listing; install from the release ZIP.
- Cross-origin and `webcal://` resources remain link-only.
- Recurrence is not expanded.
- Floating and zoned times are never converted to UTC.
