# RC2 functional plan — Purqiek

| Item | Value |
| --- | --- |
| RC1 baseline | `9ffe759f555a0e6209719409a5dbaf79a5b43007` |
| RC2 branch | `qoder/rc2-purqiek` |
| Extension version | 0.1.0 (unchanged; RC2 is a feature-complete candidate, not a stable release) |
| Companion repository | Zakruor, branch `qoder/rc2-zakruor`, baseline `a889311e56ef32f8c854825dfedbf611fef59a23` |

Priority order for every decision in this plan: functional correctness, protocol compatibility, data integrity, security, user experience, performance. Performance work is deferred to v1.0.0 final stabilization: no raised resource limits, no removed integrity checks, no detector restructuring for benchmarks.

## 1. Current feature matrix at RC1

Verified in this revision by `npm run typecheck` and `npm test` (113 tests, 13 files).

| Area | State at RC1 |
| --- | --- |
| Manifest | MV3, Chrome 120+. Permissions `activeTab`, `scripting`, `storage`, `sidePanel`. `host_permissions` is empty. CSP `script-src 'self'`. |
| Trigger | User-initiated scan of the active tab only. No background scanning, no history, no cookies. |
| Detection | JSON-LD, microdata, microformats, markup, plain and alternate links, embedded iCalendar blocks. |
| Fetch | Same-origin HTTP(S) only. Five reads per scan, 15 s timeout, 5 MiB per response, 10 MiB per scan, `redirect: "error"`, `credentials: "omit"`, `referrerPolicy: "no-referrer"`, `cache: "no-store"`. |
| Skips | Cross-origin links are recorded as `CROSS_ORIGIN_NOT_FETCHED`, webcal links as `WEBCAL_NOT_FETCHED`, sensitive URLs as `SENSITIVE_URL_NOT_FETCHED`. |
| Storage | IndexedDB `purqiek` version 2 with `resources`, `events`, `versions`, `bytes`, `meta`, `unlinked`. Versions are keyed by resource, capture kind and content digest, so an unchanged rescan reuses the version. |
| Capture kinds | `http-response`, `dom-text`, `legacy-unknown`, each with byte count and SHA-256. |
| Panel | Resource and event tables, per-resource version list with capture kind, capture time, size, SHA-256 and a verified single-version download. |
| Export | `export-bundle` (Discovery v1, metadata only unless `includeOriginals`), `export-events`, `export-feeds`, `export-original` (explicit `confirmed`), `clear` (all stores, after a prompt). |
| Privacy | URL and free-text redaction before persistence; sensitive URLs are never fetched. |

## 2. Completed capabilities carried into RC2

- Local-only operation: no backend, no telemetry, no remote fonts or scripts.
- Content-addressed version history with digest verification on every download.
- Honest provenance: a DOM text snapshot is never described as an HTTP response.
- Bundle integrity: canonical Base64, byte count and Web Crypto SHA-256 are checked before any export.

## 3. Missing capabilities that RC2 must add

| ID | Capability | Why it is missing today |
| --- | --- | --- |
| P-RC2-01 | Cross-origin resource identification across plain links, `rel=alternate`, `type=text/calendar`, relative and absolute URLs, webcal, RSS and Atom declared calendar links, embedded calendars and multi-level references, with discovery and read recorded separately | Cross-origin links are only skipped; there is no identification pass and no separate discovery record. |
| P-RC2-02 | `optional_host_permissions` with a gesture-bound `chrome.permissions.request()` for one exact origin | The manifest declares no optional origins and the worker has no permission path. |
| P-RC2-03 | Cross-origin fetch with final URL, redirect, media type, length, streaming, timeout, `AbortController`, raw bytes and SHA-256 recorded | `skipFetch` refuses every cross-origin target. |
| P-RC2-04 | webcal states: discovered, can open, can read, archived | webcal is a single skip code. |
| P-RC2-05 | Failure resource management: retry, permission diagnostics, HTTP status, inaccessible, redirect refusal, timeout, content change notices | Failures are one-shot diagnostic codes with no retry or state. |
| P-RC2-06 | History browsing with name, source domain, type, first discovered, last collected, current version, version count, SHA-256, size and capture kind | The panel lists versions but not the resource-level history fields. |
| P-RC2-07 | Version comparison: digests, size, raw text diff, ICS component diff, VEVENT add, remove and modify, UID, DTSTART, DTEND, RRULE, STATUS and timezone definition diffs | No comparison exists. |
| P-RC2-08 | Version restore as an explicit action with preview, download, export and restore-as-current | Only downloads exist. |
| P-RC2-09 | Selective export by resource, event, version, source domain and detection method, with batch selection, metadata-only default, explicit original selection and a privacy warning | Exports are all-or-nothing apart from `includeOriginals`. |
| P-RC2-10 | Batch archive management: batch delete, orphan cleanup, storage usage, archive counts, confirmation and post-delete verification | Only a whole-collection `clear` exists. |

## 4. New RC2 features and their design constraints

### Permission model

- `host_permissions` stays empty. The manifest adds `optional_host_permissions` for HTTP and HTTPS origins only; no `<all_urls>` and no wildcard scheme.
- A request happens only inside a real user gesture and asks for one exact origin through `chrome.permissions.request()`.
- The panel shows which origins are granted and offers revocation. A revoked origin returns the resource to its not-read state without deleting history.
- An ADR records that the release manifest still ships with zero granted host permissions and that optional origins are inert until the user approves.

### Cross-origin fetch

- Only origins the user granted are fetched. HTTP(S) only, no URL userinfo, sensitive URLs refused.
- Redirects are not auto-authorized. A redirect target that is not already granted fails closed and is recorded as refused. CORS is never disabled.
- The capture records the final URL, the redirect chain, media type, declared length, stream outcome, timeout, raw bytes and SHA-256.
- Existing limits are unchanged: five reads per scan, 15 s timeout, 5 MiB per response, 10 MiB per scan. RC2 must not raise them.

### webcal

`webcal://` is never rewritten to `http(s)://` and never fetched automatically. Four states are recorded separately: discovered, can open, can read, archived. Opening is a user action.

### Failure management

Each failure keeps a machine-readable code, the HTTP status when there is one, and whether a retry is possible. Retries are bounded and never automatic loops. A rescan of unchanged content must not create a new archive version; the existing content-addressed version store already guarantees this and RC2 must not weaken it.

### History, comparison and restore

- History shows provenance fields and never describes a DOM snapshot as an HTTP response.
- Comparison works on raw bytes for every version, including versions that cannot be parsed. An unparseable version is never discarded.
- Restore is an explicit user action. It never deletes the current version and never edits history. It writes a new restore record with before and after SHA-256 and uses the stored original bytes. An ICS is never reserialized to imitate a restore.

### Selective export and batch management

- Selection filters by resource, event, version, source domain and detection method. The default is metadata only. Originals require an explicit selection and a privacy warning.
- A partial bundle keeps full referential integrity: every candidate names a resource and an evidence item that are present, and every original references a resource that is present.
- Batch delete confirms first and verifies afterwards. It never breaks the current version pointer and never clears the whole database.

## 5. Dependencies

| Dependency | Use |
| --- | --- |
| Chrome MV3 `optional_host_permissions` and `chrome.permissions` | Gesture-bound origin grants. |
| IndexedDB version 3 | Additive migration for restore records and history fields. |
| Zakruor RC2 | Joint acceptance: bundle import, recurrence expansion and independent re-reading. |

## 6. Data contract

- `purqiek-discovery/1` stays byte-identical and importable. No new schema version is planned; an ADR is required before one is introduced.
- Zakruor reports an unrecognized bundle field as `BUNDLE_UNKNOWN_FIELD` with status LOSSY, and a lossy projection is blocked by default. RC2 therefore adds **no unknown fields to the bundle**.
- New states map onto the existing vocabulary: `contentAccess` (`not-read`, `awaiting-permission`, `read`, `parsed`, `inaccessible`, `error`), `detectionMethod` (`link`, `alternate-link`, `webcal-link`, `embedded-ical`, `json-ld`, `microdata`, `microformats`), `diagnosticCodes` and `warnings`. Richer local states stay in IndexedDB.
- Version comparison and restore records are local. They are not exported through the bundle.

## 7. Compatibility risks

| Risk | Assessment |
| --- | --- |
| Manifest change | `optional_host_permissions` is a new key. `host_permissions` remains empty, so the release still grants nothing. The invariant wording needs an ADR. |
| Storage migration | Version 3 must be additive and reversible. A failed upgrade must leave version 2 data intact, and the panel must keep reporting blocked upgrades. |
| Bundle strictness | Adding fields would make joint import LOSSY and blocked. RC2 must not add fields. |
| E2E harness | The loopback harness build is not a release artifact. Its extra permission must never be described as part of the release manifest. |
| Quota | More versions and restore records increase storage use. Batch management must report usage before the user deletes anything. |

## 8. Acceptance

| Gate | Method |
| --- | --- |
| Unit tests | Vitest for detection, permission gating, fetch hardening, storage migration, comparison, restore and export selection. |
| Real Chrome | A real Chrome manifest build with a real permission grant is preferred. Where automation cannot perform a gesture-bound grant, the check is recorded as NOT_TESTED. |
| Playwright | Existing harness suites plus new coverage for history, comparison, restore, selective export and batch delete. |
| Manifest validation | `npm run validate:manifest` must show zero host permissions and the intended optional origins. |
| Joint interoperability | A real cross-origin capture exported from Purqiek, imported by Zakruor, expanded and re-read by an independent parser. |
| Security | `npm run secret-scan`, `npm run license-audit` and a review of every new network path. |
