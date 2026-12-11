# ADR 0005 — certain identity, preserved conflicts

Status: accepted (v0.1.0)

## Context

The same event may appear as an embedded calendar entry, a JSON-LD object, and
an entry in a fetched ICS file. Premature merging could hide real differences.
Aggressive deduplication by title or time would risk losing events.

## Decision

Merge resources by sanitized URL. Merge events only on `uid|recurrenceId`, then
`uid`, then a deterministic page/resource/candidate id when no UID exists.
Compare a fingerprint of title, times, time semantics, and status. If identity
matches but the fingerprint differs, keep the new body as a `#cN` variant with a
shared `conflictGroup`; never overwrite.

## Consequences

- Duplicate copies of identical data collapse.
- Ambiguous or conflicting data stays visible for review.
- Some genuine duplicates without UIDs remain separate; that is preferred over
  a wrongful merge.
