# Purqiek 0.1.0 — Genesis

Local-first calendar discovery for Chrome and Edge, installed unpacked from
this release. No account, no server, no telemetry, no background scanning.

## Assets

| Asset | Contents |
| --- | --- |
| `purqiek-extension-v0.1.0.zip` | MV3 extension; load the extracted folder unpacked |
| `purqiek-website-v0.1.0.zip` | Static product site snapshot |
| `SHA256SUMS.txt` | SHA-256 for both ZIPs |

Verify before installing:

```bash
sha256sum -c SHA256SUMS.txt
```

## Highlights

- Explicit active-tab scanning with `activeTab`, `scripting`, `storage`, and
  `sidePanel`; zero host permissions.
- Detects ICS links, `text/calendar` alternates, `webcal` links, embedded
  `VCALENDAR`, JSON-LD, Microdata, and h-event.
- Collects locally in IndexedDB; survives worker and browser restarts.
- Fetches only same-origin HTTP(S) calendar files, with count, size, and timeout
  limits. Sensitive URLs are redacted and never fetched.
- Merges on certain identity and preserves conflicts as variants.
- Exports `purqiek-discovery/1` bundles, events ICS, feed lists, and originals.

## Known limitations

- Unpacked install only; no Chrome Web Store or Edge Add-ons listing.
- Cross-origin and `webcal://` resources remain link-only.
- Recurrence is not expanded; floating and zoned times are never converted to
  UTC.
- The full E2E pipeline is run against a test-only build with loopback host
  permission; the release manifest is separately tested for zero host
  permissions and zero network requests. See `docs/adr/0009-e2e-harness.md`.

Apache-2.0.
