# ADR 0011 · Scope discovery and version captures

Accepted for implementation on 2026-12-12. Release approval is separate.

## Context

A position-based ID changes on insertion. One original per resource loses history. An event projection alone cannot reconstruct original bytes. The browser needs explicit action consent and has no general host permission.

## Decision

Keep the npm lockfile and the independent MV3 runtime. Use a detector with restricted recognition and bounded reads. Preserve original bodies and DOM snapshots separately from redacted metadata in a transactional IndexedDB v2 archive. Use SHA-256 to scope identities and versions. Keep associations and conflicts visible. Verify the v1 wire graph and bytes on both sides. Retain the normative schema unchanged. Require positive intervals, supporting zone data and explicit field handling to emit ICS.

The SDK is evaluated as an independent consumer. Embedding it would introduce a second distribution and couple the extension to an unapproved runtime. The currently published Genesis SDK predates the repaired conversion policy. Use the published, locked successor in the acceptance environment only after its own release. No new runtime library is included. The installed browser code remains local.

## Consequences

Migration cannot reconstruct already overwritten data. History consumes quota until explicitly cleared or browser data is lost. Conservative exclusions can remove genuine events near transitions. Unknown or partially supported records must retain evidence. Byte-identical public-schema checks and round trips with downloaded packages remain mandatory for promotion.
