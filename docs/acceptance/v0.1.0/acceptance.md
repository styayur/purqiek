# Purqiek 0.1.0 “Genesis” — Acceptance

Status: local gates PASS; public release verification pending.

## Environment

- Windows 10.0.26300, x64
- Node v26.14.0, npm 11.21.3
- Playwright Chromium 160.0.0.0 (headless, `channel: "chromium"`)
- Python 3.15.2 with icalendar 7.3.3 (independent cross-check)
- Microsoft Edge: not installed

## Gate results

| Gate | Status | Evidence |
| --- | --- | --- |
| TypeScript strict typecheck | PASS | `npm run typecheck`, 0 errors |
| Vitest | PASS | 9 files, 43 tests |
| Manifest invariants | PASS | `manifest-validation.json` |
| Schema contract (SHA + byte identity) | PASS | `schema-contract.json`, 69ff354e… |
| Version consistency | PASS | `version.json`, 0.1.0 / Genesis |
| Build | PASS | `dist/extension` |
| Release packaging | PASS | `release-package.json`, contents verified |
| Playwright Chromium E2E | PASS | 4 tests |
| License audit | PASS | 152 packages, 0 disallowed |
| Secret scan | PASS | 70 files, 0 findings |
| Dependency audit | PASS | `npm audit --audit-level=high`, 0 vulnerabilities |
| Joint interchange with Zakruor | PASS | `joint-interchange.json` |
| Edge smoke test | NOT_TESTED | Edge not installed |
| Public CI / CodeQL | NOT_TESTED | Not published yet |
| Public Pages | NOT_TESTED | Not published yet |
| Public release asset re-download | NOT_TESTED | Not published yet |

## E2E coverage and harness disclosure

The Playwright suite runs four tests in real Chromium:

1. Release build loads with zero host permissions, refuses a scan honestly, and
   makes zero HTTP(S) requests.
2. Full pipeline: scan → same-origin fetch → detection → merge → IndexedDB →
   exports → service-worker restart → browser restart → clear.
3. Both release ZIPs extract with forward-slash paths and byte-identical files;
   the extracted extension loads unpacked and its popup and side panel render.
4. The static site renders from `file://` with no external requests.

Chromium automation cannot grant `activeTab`, so test 2 uses
`dist/extension-e2e`, whose manifest adds only
`host_permissions: ["http://127.0.0.1/*"]`. This is a **test harness build, not
a release artifact**. The release manifest is built separately by
`package:release` and asserted to have zero host permissions.

## Observed behavior

- Scan: 7 resources, 10 candidates, 1 fetched file, 10 stored events, 0
  conflicts.
- Fetched requests on the fixture server: exactly `/site-feed.ics`.
- Tokenized and cross-origin links were not requested; they stayed `not-read`
  with `SENSITIVE_URL_NOT_FETCHED` and `CROSS_ORIGIN_NOT_FETCHED`.
- Exported bundle: schema `purqiek-discovery/1`, 10 candidates, 2 originals;
  `SECRET123` absent; `token=redacted` present.
- Exported events ICS: 8 VEVENTs, including an all-day event, a
  `STATUS:CANCELLED` event, and `DTSTART;TZID=Custom/Office` without inventing
  UTC.
- Collection persisted after service-worker stop and full browser restart
  (7/10/2), then cleared to 0/0/0.

## Joint interchange

The joint evidence uses a bundle produced by the real Purqiek E2E export path
(not hand-written JSON). Zakruor imported it and generated ICS, which an
independent Python `icalendar` parser validated:

- 8 events in both ICS outputs; identical UID sets, start kinds, and statuses.
- 2 incomplete candidates excluded with `MISSING_START` and reasons.
- 2 unread resources reported as `BUNDLE_UNREAD_RESOURCES` (PRESERVED).
- Sensitive URL warning emitted; no secret leaked.
- An undefined `Custom/Office` TZID is preserved as a wall time with TZID, not
  as an invented instant.
- Zakruor now blocks ICS writing for `LOSSY` and `BLOCKED` imports by default
  (exit 3, no file). The accepted ICS was produced with the explicit
  `--allow-lossy` flag, and the declared exclusions are in the report.
- Derived negative cases: unsupported schema version, corrupt JSON, and
  duplicate UID each exit 3 with no ICS.

Evidence: `joint-interchange.json` and `joint/`.

## Artifacts

| File | SHA-256 | Bytes |
| --- | --- | --- |
| `purqiek-extension-v0.1.0.zip` | `bb7ea175271cfabb1693946c247cbb92e749b93ba28ef9cc6b1d59c8b78f086d` | 31538 |
| `purqiek-website-v0.1.0.zip` | `b90e5e2f4ffe838353a927de6f266f2c8626a810ce71b3690f697d364589c9f5` | 7757 |

ZIPs are deterministic (fixed timestamps, forward-slash paths, deflate level 9)
and are verified by extraction and byte comparison against the build output.

## Performance

Single-run measurement on the fixture page: scan round trip 48 ms, bundle
export 99 ms, bundle 12 612 bytes, events ICS 1 510 bytes, feed list 352 bytes.
No memory or long-run claim is made.

## Limitations and unexecuted checks

- Edge behavior is NOT_TESTED.
- Public CI, CodeQL, Pages, release assets, and online E2E are NOT_TESTED until
  publication.
- The extension is not distributed through a browser store.
- Recurrence is not expanded; cross-origin and `webcal://` resources are not
  fetched.

## Verdict

Local acceptance: **PASS with declared limitations**.
Public release: **PENDING** until repositories, CI, Pages, tag, and assets are
published and re-verified. This document will be updated with the final
verdict and public URLs after verification.
