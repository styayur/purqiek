# ADR 0006 — time kinds, no implied UTC

Status: accepted (v0.1.0)

## Context

Calendar data mixes all-day dates, floating wall-clock times, zoned times, UTC
instants, and non-standard numeric offsets. Converting everything to a
JavaScript `Date` would silently invent an instant for floating and zoned
values.

## Decision

Represent time as a discriminated union: `date`, `floating`, `zoned`, `utc`,
`offset`, `unknown`. Store the original value and, where present, the TZID or
offset. Never infer a zone. ICS export writes each kind back in its own form.

## Consequences

- No event time is fabricated or shifted by the local time zone.
- Numeric offsets are the only kind converted to UTC in events ICS, because
  that conversion is exact.
- Consumers that need an instant must supply their own zone policy.
