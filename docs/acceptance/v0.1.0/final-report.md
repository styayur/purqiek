# Purqiek 0.1.0 “Genesis” — Final Report

Verdict: **RELEASED_WITH_DECLARED_LIMITATIONS**

Purqiek is published as a separate public repository. Its release artifact was
re-downloaded, byte-compared to the build, loaded unpacked, and used for a
public joint interchange check with the released Zakruor CLI.

## Publication

| Item | Value |
| --- | --- |
| Repository | https://github.com/styayur/purqiek (public) |
| Branch | `main` |
| Annotated tag | `v0.1.0` → `b054ad3bf1ba5a0b83b76616d30acffe1c106675` |
| Release | https://github.com/styayur/purqiek/releases/tag/v0.1.0 |
| Pages | https://styayur.github.io/purqiek/ |
| CI | run 48825552185, success |
| CodeQL | run 48825552286, success |
| Release workflow | run 48825802120, success |
| License | Apache-2.0 |

The Pages deployment came from commit `65e1af6`; `site/` is unchanged between
that commit and the tagged release commit.

## Capabilities

- Explicit, user-initiated scan of the active tab from popup and side panel.
- Detection: ICS links, `text/calendar` alternates, `webcal` links, embedded
  VCALENDAR, JSON-LD (object, array, `@graph`, EventSeries), Microdata, and
  h-event microformats.
- Per-candidate evidence and per-resource coverage states.
- Same-origin HTTP(S) fetch only, within 5 files, 5 MB per file, and 15 s per
  request, with SHA-256 and original bytes.
- IndexedDB collection surviving service-worker and browser restart.
- Identity merge with conflict variants preserved, not silently overwritten.
- Sensitive-URL redaction and fetch refusal; no credentials in exports.
- Discovery Bundle export validated against `purqiek-discovery/1`.
- Events ICS export with explicit exclusions and reasons; feed list export;
  original file export.
- Release manifest permissions: `activeTab`, `scripting`, `storage`,
  `sidePanel`; zero host permissions.

## Gate evidence

| Gate | Result |
| --- | --- |
| TypeScript strict | PASS, 0 errors |
| Vitest | PASS, 43 tests |
| Manifest invariants | PASS, 17 checks |
| Schema contract | PASS, byte-identical, SHA-256 `69ff354e…` |
| Playwright Chromium (local) | PASS, 4 tests |
| Online site Playwright | PASS |
| Release packaging | PASS, deterministic ZIPs, contents verified |
| License audit | PASS, 152 packages, 0 disallowed |
| Secret scan | PASS, 70 files, 0 findings |
| Dependency audit | PASS, 0 vulnerabilities |
| Re-download and SHA-256 | PASS |
| Downloaded extension load | PASS |
| Edge smoke | NOT_TESTED (Edge not installed) |

## Published assets

| Asset | SHA-256 | Bytes |
| --- | --- | --- |
| `purqiek-extension-v0.1.0.zip` | `bb7ea175271cfabb1693946c247cbb92e749b93ba28ef9cc6b1d59c8b78f086d` | 31538 |
| `purqiek-website-v0.1.0.zip` | `b90e5e2f4ffe838353a927de6f266f2c8626a810ce71b3690f697d364589c9f5` | 7757 |

Both match the published `SHA256SUMS.txt`. The extracted extension has the
same 12 entries and identical bytes as the build output.

## Downloaded-artifact verification

- Manifest: version 0.1.0, permissions as above, `host_permissions: []`.
- Loaded unpacked in Playwright Chromium; popup and side panel render.
- A scan is refused honestly and no HTTP(S) request is made.
- Chromium automation cannot grant `activeTab`, so the full collection
  pipeline (scan → fetch → detect → merge → IndexedDB → exports → restarts)
  is verified with `dist/extension-e2e`, whose only manifest difference is
  loopback test host permission. This is disclosed and is not a release
  artifact.

## Joint interchange

Source: fresh export from the `v0.1.0` revision E2E harness, imported with the
re-downloaded public Zakruor CLI and re-validated with independent Python
`icalendar` 7.3.3.

- Bundle SHA-256 `345854f0…`, 7 resources, 10 candidates, 2 originals.
- Default Zakruor import: exit 3, no ICS.
- With explicit `--allow-lossy`: 8 events, 2 `MISSING_START` exclusions.
- 18/18 cross-checks PASS: originals byte-verified, `token=redacted`, no
  `SECRET123`, cross-origin resource unread, UID/start/status equality,
  `STATUS:CANCELLED`, and `Custom/Office` as a wall time with TZID.
- Evidence: `public-joint/`.

## Performance

Single-run fixture measurement: scan round trip 48 ms, bundle export 99 ms,
bundle 12 612 bytes, events ICS 1 510 bytes, feed list 352 bytes. No memory or
long-run claim is made.

## Declared limitations and unexecuted checks

- Edge is NOT_TESTED.
- Unpacked installation only; no browser-store listing.
- The release manifest cannot be scanned by automation because `activeTab`
  requires a user gesture; the disclosed harness build covers that pipeline.
- Recurrence is preserved as text, not expanded.
- Cross-origin and `webcal://` resources remain link-only.
- No blockers remain for the published scope.

## Integrity notes

- Repositories remain separate; there is no third repository and no shared
  runtime package.
- Terics was not modified, committed, or published in this task.
- The account used is `styayur`; no account switching occurred.
- No tag was moved and no force push was used.
- Unexecuted checks are recorded as NOT_TESTED, never PASS.
