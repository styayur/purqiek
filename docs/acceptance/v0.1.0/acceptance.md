# Purqiek 0.1.0 “Genesis” — Acceptance

Status: released with declared limitations; public verification PASS.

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
| Public CI | PASS | run 48825552185 on `b054ad3` |
| Public CodeQL | PASS | run 48825552286 |
| Public Pages | PASS | https://styayur.github.io/purqiek/ (HTTP 200) |
| Public release and asset re-download | PASS | `SHA256SUMS.txt` verified; extension bytes match build |
| Downloaded extension load | PASS | unpacked in Chromium; honest refusal; 0 requests |
| Online Playwright site test | PASS | `PURQIEK_BASE_URL` run |
| Public joint interchange | PASS | public Zakruor CLI, 18/18 checks |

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

### Public re-verification

The joint check was repeated after publication with the re-downloaded public
Zakruor CLI and a fresh export from the tagged revision's E2E harness:

- Bundle SHA-256 `345854f0…`, 7 resources, 10 candidates, 2 originals.
- Default import exited 3 with no ICS; `--allow-lossy` produced 8 events and
  declared 2 `MISSING_START` exclusions.
- The independent Python `icalendar` cross-check passed 18/18 checks,
  including UID/start/status equality, byte-verified originals, redaction, and
  the undefined `Custom/Office` wall time.

Evidence: `public-joint/`.

## Public verification

- Repository: https://github.com/styayur/purqiek (public, branch `main`).
- Annotated tag `v0.1.0` targets
  `b054ad3bf1ba5a0b83b76616d30acffe1c106675`.
- CI, CodeQL, and the Pages deployment succeed; the deployed site commit
  differs only in test files from the tag, with `site/` unchanged.
- Release https://github.com/styayur/purqiek/releases/tag/v0.1.0 is published,
  not a draft and not a prerelease.
- Re-downloaded assets match `SHA256SUMS.txt`. The extracted extension is
  byte-identical to the build (12 files), reports version 0.1.0, carries only
  `activeTab`, `scripting`, `storage`, `sidePanel` and zero host permissions.
- The downloaded extension loads unpacked in Playwright Chromium: popup and
  side panel render, a scan is refused honestly, and no HTTP(S) request is
  made. Chromium automation cannot grant `activeTab`, so the collection
  pipeline remains verified through the disclosed E2E harness build.
- Playwright passed the online site test against the Pages URL.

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
- The extension is not distributed through a browser store; installation is
  unpacked.
- Chromium automation cannot grant `activeTab`, so the collection pipeline is
  verified with the disclosed E2E harness build, not the release manifest.
- Recurrence is not expanded; cross-origin and `webcal://` resources are not
  fetched.

## Verdict

Public release: **RELEASED_WITH_DECLARED_LIMITATIONS**.

All local and public gates above ran in this revision. The release is complete
and re-verified; Edge, store distribution, and the listed scope limits remain
declared limitations, not failures.
