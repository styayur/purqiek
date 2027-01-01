# Purqiek candidate guide

## Architecture, permissions and API

This guide describes the development branch. For the published v1.0.0 ZIP, see the [installation guide](../../README.md#install). That ZIP has no optional host access or cross-origin fetch control.

Only an explicit command from the popup or side panel initiates a scan. Read [capture and archive details](archive.md) and [the request definitions](../../src/shared/messages.ts). Injection targets the active document. The worker accepts the defined extension contexts and validates message shapes. The manifest keeps activeTab, scripting, storage and sidePanel, no required host permissions, optional HTTP(S) site access and a self-only script policy. No background scans, remote scripts, telemetry, accounts, sync or backend are involved.

| Entry point | Contract |
| --- | --- |
| detectDocument(document, context) | Returns sanitized metadata plus separate inline DOM text snapshots. Looks for relative and absolute links, alternates, webcal, embedded VCALENDAR, Schema.org events and selected subtypes, Microdata and h-event. |
| parseIcsEvents(text, diagnostics) | Candidate extraction only. Preserves repeated properties in fields.icalProperties and source definitions in fields.vtimezone. Emits truncation diagnostics. |
| mergeScan(payload, previous, now) | Stable resource and candidate identities, current body fingerprints, conflict variants and relationship mapping. |
| verifiedBundle(input) | Validate IDs, links and any supplied original bytes before export. Omit captures by default in the browser. |
| buildEventsIcs(events, options) | Pass an explicit generation instant in now. Review included and excluded IDs. Only representable data is emitted. |
| buildFeedList(resources) | Discovery links only. No implied read or subscription. |

## Compatibility and privacy

The JSON-LD scan does local traversal, with no remote context resolution. It bounds per-script bytes to 512 KiB, cumulative bytes to 1 MiB, depth to 20 and nodes to 10,000. The elapsed time budget is cooperative. DOM matching is a subset and CSS evidence can become stale after page mutation. At most 200 resources and 500 candidates are collected. Embedded text capture is bounded to 2 MiB per block and 8 MiB in aggregate. Calendar event extraction has a separate 100-event cap per file. A successful download can still have partial coverage.

Automatic scans read only same-origin HTTP(S) text/calendar responses. Five attempts, 5 MiB per file, 10 MiB aggregate, 15 seconds per request. Credentials are omitted and redirects refused. A separate manual request can fetch a cross-origin calendar with an explicit site grant. Webcal links remain unread. Purqiek never expands recurrence. A restricted RRULE grammar and matching VTIMEZONE observances can be projected. Unsupported rules, uncertain timezones, unsafe dates, conflicting UID pairs and unsupported fields require reviewing the exclusions. Floating times remain wall times. Calendar snapshots and ordinary metadata may contain personal information. URL heuristics cannot identify every possible secret.

## Migration and retention

Opening an existing database upgrades it transactionally. Back up old originals first. Pre-upgrade overwritten versions cannot be reconstructed. Keep unlinked records for review and avoid guessing identity. Capture versions remain local until cleared. Confirm before exporting raw captures. HTTP body bytes can contain personal information or credentials. A DOM snapshot contains UTF-8 encoded DOM text. Neither a reconstructed ICS nor a metadata-only bundle can recover source bytes. Clear collection removes retained data in the browser. Downloaded files remain under user control.

## Reproduce the checks

Run `npm run typecheck`, `npm test`, `npm run validate:manifest`, `npm run check:schema -- --require-reference`, `npm run build` and `node tools/build.mjs --e2e`. After packaging, set PURQIEK_CANDIDATE=1 for `npm run e2e` to load candidate ZIP files. The Chromium loopback harness is test-only. Chrome acceptance requires the production manifest and a real action grant. Edge support remains unverified.

## Testing and release

Use the committed npm lock with `npm ci`. Run strict checks, the Vitest corpus, builds, license audit, secret scan, npm audit and Playwright on the candidate commit. Pin checks to that commit. Package to a fresh directory with `npm run package:release -- --candidate` and verify each digest in `release/candidate/SHA256SUMS.txt`. Keep existing releases intact. Source builds still report 1.0.0, even with changes made after the release. Keep these artifacts separate from the published ZIPs. Check the release digest before using a ZIP as evidence of shipped behavior.

Review open alerts, archive paths, dependency changes and both sets of acceptance evidence. Resolve any P0/P1 and blocked gates before merging or tagging. After review, coordinate the version, changelog, release asset names and tag workflow. Run the full checks on final main, then tag Zakruor first. Verify its public SDK, CLI and web downloads in a clean environment. Pin the verified published contract for Purqiek, repeat the extension and browser gates, and verify both public ZIP files after publication. Re-run the joint import from freshly downloaded artifacts. Never replace an existing tag or asset.

See [contract](data-contract.md), [audit](final-stable-audit.md) and [decision and remaining checks](../acceptance/v1.0.0/final-report.md).
