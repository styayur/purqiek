# purqiek

[English](README.md) · [简体中文](README.zh-CN.md)

Open a page in Chrome and ask Purqiek to look for calendar links, embedded calendars and events. Review the results in the side panel, save the entries you want on this device and export the collection.

**v1.0.0 · Stable** · Apache-2.0 · [Download the extension](https://github.com/styayur/purqiek/releases/tag/v1.0.0) · [Website](https://styayur.github.io/purqiek/)

Purqiek has no account, no server, no telemetry, and no background scanning. It
uses `activeTab`, `scripting`, `storage` and `sidePanel`. The shipped
manifest has zero required host permissions.

## Using version 1

Search collected events by title, UID or date and filter conflicts. Review version history, restore captures and export selected sources. Scans remain user initiated and same-origin. Raw captures may expose private data. Metadata-only bundles are the default. Upgrades cannot recover previously overwritten originals.

[Migration guide](docs/engineering/candidate.md) · [Discovery v1 contract](docs/engineering/data-contract.md)

## Install

1. Download `purqiek-extension-v1.0.0.zip` from the
   [v1.0.0 release](https://github.com/styayur/purqiek/releases/tag/v1.0.0).
2. Verify it against `SHA256SUMS.txt` from the same release.
3. Extract the ZIP and keep the folder.
4. Open `chrome://extensions`, enable Developer mode,
   choose **Load unpacked**, and select the extracted folder.

No host permissions are required at installation. The extension can read a page only after
you invoke it on that tab. The [compatibility report](docs/acceptance/v1.0.0/compatibility-report.md) records Chrome and Chromium checks. Edge remains unverified.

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
| Discovery Bundle | Schema `purqiek-discovery/1`: resources, events, evidence, optional originals with SHA-256, scope, warnings, exclusions |
| Events ICS | Collected events only; excluded events are listed with reasons. Floating time stays floating; zoned time keeps `TZID`; no UTC instant is invented |
| Feed list | Tab-separated resource URLs, link-only |
| Original file | Saved HTTP response bytes, a UTF-8 snapshot of embedded DOM text, or a legacy capture with uncertain provenance |

The bundle schema is defined by the companion project
[styayur/zakruor](https://github.com/styayur/zakruor). Purqiek carries a
byte-identical copy and verifies its SHA-256 in `npm run check:schema` and in
CI. The two projects remain separate repositories with separate releases.

## Privacy and security

- No accounts, OAuth, telemetry, analytics, remote code, or third-party scripts.
- No `all_urls`, history, cookies, webRequest, or downloads permissions.
- Automatic fetching covers same-origin HTTP(S) calendars, at most 5 per scan,
  with a 5 MiB per-file limit, 10 MiB total and a 15 s timeout per request.
- The v1.0.0 ZIP leaves cross-origin calendars unread. Purqiek never fetches `webcal://` links. If you choose **Open in calendar app**, your system handles the link.
- Credential-looking URLs are stored redacted and are never fetched.
- **Clear collection** deletes resources, events, and originals from IndexedDB.

See the [privacy policy](site/privacy.html) and [SECURITY.md](SECURITY.md).

## Development

The current source still reports 1.0.0. Only the [unreleased build](CHANGELOG.md#unreleased) offers **Grant access** for a cross-origin calendar under **Resources**. Approving the prompt starts a fetch. Revoke access there before clearing the collection, or check site access in the browser’s extension settings. Revoking access leaves saved copies in place.

Use Node.js 20.19 or later. Put the Zakruor checkout in a sibling directory named `Zakruor` or set `ZAKRUOR_SCHEMA` to the reference schema file.

```bash
npm ci
npm run typecheck
npm test                    # Vitest unit and contract tests
npm run validate:manifest
npm run check:schema -- --require-reference
npm run build               # dist/extension
npm run build -- --e2e      # loopback test build only
npm run package:release     # use a fresh release/ directory
npx playwright install chromium
npm run e2e                 # also tests the packaged ZIPs
npm run license-audit
npm run secret-scan
```

`package:release` builds the extension, checks version consistency, and writes
deterministic ZIPs plus `SHA256SUMS.txt` under `release/`.

`npm run check:schema` reports NOT_TESTED when the Zakruor reference is absent;
pass `--require-reference` (as CI and release checks do) to make that a failure.

## Limitations

Purqiek is not a calendar client. It does not subscribe, sync, expand
recurrence, or guess missing time zones. During scans, cross-origin and `webcal://` resources
stay link-only. See [docs/SCOPE.md](docs/SCOPE.md) for the historical v0.1.0 matrix.

## License

Apache-2.0. See [LICENSE](LICENSE).
