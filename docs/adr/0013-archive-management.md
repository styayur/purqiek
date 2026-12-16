# ADR 0013 — local archive history, restore, comparison and batch management

Status: accepted (RC2)

## Context

RC1 stored content-addressed versions and could download a single capture, but
it had no way to browse resource history, compare two captures, mark an older
capture as current, or delete part of the archive. These are local-only
operations: the Discovery Bundle contract stays byte-identical.

## Decision

- History is shown from the stored resource fields already kept for provenance:
  name, source domain, type, first and last seen, current version, version
  count, SHA-256, size and per-version capture kind. No new bundle fields.
- Version comparison is a pure, local computation over stored bytes. It reports
  digests and sizes, a raw line diff, and an ICS component diff (added, removed
  and modified VEVENTs with UID, DTSTART, DTEND, RRULE and STATUS changes, plus
  VTIMEZONE definition changes). Unparseable versions are never discarded; the
  raw diff still applies.
- Restore is an explicit, confirmed action. It points the resource at a chosen
  stored version and appends a `restores` record (before and after SHA-256,
  timestamp). It never deletes the replaced version or its bytes.
- Selective export projects a collection in memory before building a bundle.
  Selection is by resource, event, version, source domain and detection method;
  metadata stays the default and originals still require an explicit include.
  The projection re-attaches every event and original to a present resource, so
  referential integrity is preserved by construction.
- Batch deletion and orphan cleanup are planned ahead of any write, target only
  the selected resources plus their events, versions and restore records, and
  report the post-operation counts and byte total back to the panel.

## Consequences

- The `restores` object store is added to the same additive DB schema v3 in
  which ADR 0012 introduced `grants`; an upgrade from v2 creates both without
  touching v1 migration.
- All of this stays local. `purqiek-discovery/1` gains no fields, so Zakruor
  import is unaffected.
- Deletion is explicit, confirmed and bounded by ID lists validated at the
  message boundary; there is no whole-database wipe beyond the existing `clear`.