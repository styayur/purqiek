# purqiek

[English](README.md) · [简体中文](README.zh-CN.md)

Open a page in Chrome or Edge and ask Purqiek to look for calendar links, embedded calendars and events. Review the results in the side panel, save the entries you want on this device and export the collection.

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
4. Open `chrome://extensions` or `edge://extensions`, enable Developer mode,
   choose **Load unpacked**, and select the extracted folder.

No host permissions are required at installation. The extension can read a page only after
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
| Discovery Bundle | Schema `purqiek-discovery/1`: resources, events, evidence, optional originals with SHA-256, scope, warnings, exclusions |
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
- Automatic fetching covers same-origin HTTP(S) calendars, at most 5 per scan,
  with a 5 MiB per-file limit, 10 MiB total and a 15 s timeout per request.
- For a cross-origin calendar, request access manually for the selected host. Revoke access in the collection. `webcal://` stays link-only.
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

## Limitations

Purqiek is not a calendar client. It does not subscribe, sync, expand
recurrence, or guess missing time zones. During scans, cross-origin and `webcal://` resources
stay link-only. See [docs/SCOPE.md](docs/SCOPE.md) for the historical v0.1.0 matrix.

## License

Apache-2.0. See [LICENSE](LICENSE).
