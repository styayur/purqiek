# purqiek

[English](README.md) · [简体中文](docs/zh-CN/README.md)

A local-first browser extension that discovers calendar links, embedded events,
and structured event data on the page you choose, keeps a collection on your
device, and exports a reviewed discovery bundle.

**v1.0.0 · Stable** · Apache-2.0 · Site: https://styayur.github.io/purqiek/

Purqiek has no account, no server, no telemetry, and no background scanning. It
requests `activeTab`, `scripting`, `storage`, and `sidePanel` only. The shipped
manifest has zero required host permissions.

## Using version 1

Search collected events by title, UID or date and filter conflicts. Review version history, restore captures and export selected sources. Scans remain user initiated and same-origin. Raw captures may expose private data. Metadata-only bundles are the default. Upgrades cannot recover previously overwritten originals.

[Migration guide](docs/engineering/candidate.md) · [Discovery v1 contract](docs/engineering/data-contract.md)

## What works in v1.0.0

| Capability | Status |
| --- | --- |
| Explicit active-tab scan from popup or side panel | Implemented |
| Detectors: ICS links, `text/calendar` alternates, `webcal` links, embedded `VCALENDAR` | Implemented |
| Detectors: JSON-LD (`Event`, array, `@graph`, `EventSeries`), Microdata, h-event | Implemented |
| Local collection in IndexedDB; survives service-worker and browser restart | Implemented |
| Same-origin HTTP(S) ICS fetch with original bytes and SHA-256 | Implemented; limits below |
| Identity merge on UID + RECURRENCE-ID or a deterministic page-scoped id | Implemented |
| Conflicting event bodies preserved as variants, never overwritten | Implemented |
| Sensitive URL detection, redaction, and fetch refusal | Implemented |
| Exports: Discovery Bundle, events ICS, feed list, original file | Implemented |
| Popup, side panel, static product site | Implemented |
| Cross-origin ICS fetch | Manual only, after explicit permission for the selected host. Revoke access in the collection. `webcal://` remains link-only |
| Recurrence expansion | Out of scope; recurrence text is not expanded into occurrences |
| CalDAV, OAuth, accounts, cloud sync, store listing | Out of scope |
| Chrome Web Store / Edge Add-ons distribution | Not available; unpacked release ZIP only |

Details and exact limits are in [docs/engineering/candidate.md](docs/engineering/candidate.md).

## Install

1. Download `purqiek-extension-v1.0.0.zip` from the
   [v1.0.0 release](https://github.com/styayur/purqiek/releases/tag/v1.0.0).
2. Verify it against `SHA256SUMS.txt` from the same release.
3. Extract the ZIP and keep the folder.
4. Open `chrome://extensions` or `edge://extensions`, enable Developer mode,
   choose **Load unpacked**, and select the extracted folder.

Host permissions are empty by design. The extension can read a page only after
you invoke it on that tab.

## Use

1. Open a page that lists events or links to a calendar.
2. Click the Purqiek icon and choose **Scan this page**.
3. Open the side panel to review resources, events, access states, coverage,
   diagnostics, and SHA-256 prefixes.
4. Export a Discovery Bundle, collected events as ICS, a feed list, or an
   original file.

Coverage and access states are reported per resource, for example *parsed* for
fetched or embedded data, *not read* for a discovered link, or *awaiting
permission* when the browser blocks reading. Diagnostics such as
`SENSITIVE_URL_NOT_FETCHED` and `CROSS_ORIGIN_NOT_FETCHED` explain refusals.

## Exports

| Export | Contents |
| --- | --- |
| Discovery Bundle | Schema `purqiek-discovery/1`: resources, events, evidence, fetched originals with SHA-256, scope, warnings, exclusions |
| Events ICS | Collected events only; excluded events are listed with reasons. Floating time stays floating; zoned time keeps `TZID`; no UTC instant is invented |
| Feed list | Tab-separated resource URLs, link-only |
| Original file | Exact bytes fetched, never a reserialization |

The bundle schema is defined by the companion project
[styayur/zakruor](https://github.com/styayur/zakruor). Purqiek carries a
byte-identical copy and verifies its SHA-256 in `npm run check:schema` and in
CI. The two projects remain separate repositories with separate releases.

## Privacy and security

- No accounts, OAuth, telemetry, analytics, remote code, or third-party scripts.
- No `all_urls`, history, cookies, webRequest, or downloads permissions.
- Only same-origin HTTP(S) calendar files are fetched, at most 5 per scan,
  with a 5 MB cap and a 15 s timeout.
- Credential-looking URLs are stored redacted and are never fetched.
- **Clear collection** deletes resources, events, and originals from IndexedDB.

See [site/privacy.html](site/privacy.html) and [SECURITY.md](SECURITY.md).

## Development

```bash
npm ci
npm run typecheck
npm test                    # Vitest unit and contract tests
npm run validate:manifest
npm run build               # dist/extension
npm run e2e                 # Playwright Chromium
npm run license-audit
npm run secret-scan
npm run check:schema        # needs a sibling Zakruor checkout or ZAKRUOR_SCHEMA
npm run package:release     # release/*.zip + SHA256SUMS.txt
```

`package:release` builds the extension, checks version consistency, and writes
deterministic ZIPs plus `SHA256SUMS.txt` under `release/`.

`npm run check:schema` reports NOT_TESTED when the Zakruor reference is absent;
pass `--require-reference` (as CI and release checks do) to make that a failure.

## Testing and evidence

- 43 Vitest tests cover detection, embedded ICS parsing, merge/conflict
  behavior, exports, schema validation, URL sanitization, manifest invariants,
  and the static site.
- 4 Playwright tests run in real Chromium: one exercises the release build with
  zero required host permissions and asserts zero network requests; one runs the full
  scan → fetch → store → export → restart pipeline; one extracts the release
  ZIPs and loads the extracted extension unpacked; one renders the site offline.
- The full-pipeline test uses `dist/extension-e2e`, which adds only
  `host_permissions: ["http://127.0.0.1/*"]` so automation can exercise the same
  injection and fetch code. **This build is not a release artifact.** The
  release manifest is separately tested to have zero required host permissions.
- The joint interchange test feeds a bundle produced by the real Purqiek export
  path into Zakruor and then an independent iCalendar parser. Hand-written ideal
  JSON is not used as the sole evidence.

## Limitations

Purqiek is not a calendar client. It does not subscribe, sync, expand
recurrence, or guess missing time zones. During scans, cross-origin and `webcal://` resources
stay link-only. See [docs/SCOPE.md](docs/SCOPE.md) for the full matrix.

## License

Apache-2.0. See [LICENSE](LICENSE).
