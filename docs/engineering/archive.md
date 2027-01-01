# Collection and original capture API

## Storage and migration decision

The v1.0.0 ZIP and current source both use version 3 of the `purqiek` IndexedDB database. Version 2 introduced separate stores for version metadata, bytes and unlinked legacy events alongside resources, events and scan metadata. Version 3 adds `grants` and `restores`. The presence of the grants store alone does not enable cross-origin requests. An original version is keyed by SHA-256 of its resource ID, capture kind and content digest. Two observations with identical bytes reuse the version, retain the earliest known capture time and update last seen. A successful capture updates the current version, even if the source has reverted to an earlier version. **Restore as current** moves the pointer to a saved version and records the change. Deleting a resource also deletes its saved versions.

The version change transaction migrates the version 1 resources, events, original rows and last scan. A unique legacy reference is remapped across resources, coverage, evidence, candidates and captures. If a reference is missing or ambiguous, the panel reports the unlinked events and offers unlinked bytes separately. These records stay outside normal exports. A legacy DOM capture may have been trimmed by the old detector. Its archived bytes and digest remain unchanged. A legacy capture time can be unknown. Version 1 had no history to recover after an overwrite.

Close old collection views if the browser blocks the upgrade. Retry opening the extension. A failed upgrade rolls back in IndexedDB. After upgrade, use a reader that supports database version 3. Reinstalling older software can make a collection inaccessible. Save any required versions before removing the extension.

## Request boundaries and permissions

The release manifest uses activeTab, scripting, storage and sidePanel. It requests no host permissions at install time. The v1.0.0 ZIP has no optional host permissions. The development build declares optional HTTP(S) access and requests permission for one origin at a time. Open the extension action on the active HTTP(S) tab and choose **Scan this page**. The worker checks the sender ID and exact extension page URL, refuses extra fields, and accepts the following requests from the top frame.

| Message | Popup | Side panel | Result |
| --- | --- | --- | --- |
| `scan` | Yes | Yes | One active page in the last focused window, pinned to its injected document ID |
| `get-collection` | Yes | Yes | Snapshot counts and sanitized last scan |
| `export-bundle` | No | Yes | Discovery v1 JSON with no bytes unless `includeOriginals` is true |
| `export-events`, `export-feeds` | No | Yes | Reviewed derived files |
| `export-original` | No | Yes | Verified bytes for the selected `versionId` after `confirmed` is true |
| `fetch-resource` | No | Yes | Request a calendar by resource ID within the applicable access rules |
| `open-webcal` | No | Yes | Record the action when the user opens a webcal link through the system |
| `restore-version` | No | Yes | Mark a saved version as current and log the change |
| `delete-resources` | No | Yes | Delete the selected resources and their associated records |
| `storage-usage`, `cleanup-orphans` | No | Yes | Inspect storage or remove orphan records |
| `grant-origin`, `revoke-origin` | No | Yes | Development build only. Record or revoke access to one origin |
| `clear` | No | Yes | Clear all local stores after the panel prompt. Browser site permissions are managed separately |

The worker rejects overlapping scan and clear operations. A read transaction sees a consistent committed snapshot. A scan writes only changed resources and events, captures, version pointers and summary in one strict read-write transaction. Quota failures and aborted writes leave the preceding collection intact. The panel reads version metadata without loading every archived byte. Larger collections still cost more to render and scan because the metadata is materialized in memory.

## Resource and event identity

A URL resource uses its absolute URL before redaction for the detector digest. Distinct private links can share a displayed URL. A structured collection uses its page URL and detection method. A DOM calendar uses its captured text, so moving a block on the page keeps its ID while changing the text creates a distinct resource. There is no reliable persistent address for a changed inline block.

The storage layer maps incoming IDs to persistent IDs. A UID and recurrence ID identify an event within one resource. Fingerprints include both time tuples, wall values, kind, zone, offset, time semantics, status, UID, recurrence ID, title and extra fields. Different fingerprints produce separate versions with conflict warnings. Without a UID the scoped body and occurrence distinguish repeated observations. A redacted UID is omitted and marked with a warning. Its detector ID separates otherwise identical rows. Digests help distinguish sources. They are deterministic and do not anonymize low-entropy data.

## Collection limits and safety

* Scans fetch only same-origin HTTP(S) calendar links. This is also the limit for manual reads in the v1.0.0 ZIP. In the development build, a manual cross-origin request needs both a recorded grant and live browser permission. Revoke access in **Resources** before clearing the collection, or check the browser’s site access settings afterward. Credentials, sensitive URLs, redirects and referrers are disabled. Cross-origin and webcal links stay discoverable. Skips and failures receive diagnostic codes. The fetched count covers completed reads.
* A scan attempts at most five reads with a 15 second timeout per request. Each response is limited to 5 MiB and the aggregate response budget is 10 MiB. A declared size that exceeds either limit stops the read before consumption. Stream chunks count against the budget even on failure. The reader cancels at the first excess chunk. Browser buffering and a final oversized chunk are outside the extension's control.
* A successful capture requires a matching final URL, a successful HTTP response, text/calendar media type, UTF-8 decoding and an outer VCALENDAR envelope. Event parsing has separate limits. An empty or partial parse reduces coverage. A response can remain recoverable as bytes even when no events were parsed.
* DOM snapshots use a separate 10 MiB archive budget and the schema's 6,000,000 byte ceiling per capture. A bundle may contain at most 100 current captures totaling 16 MiB. Download payloads are limited to 32 MiB before transport encoding. Use individual downloads when the current selection exceeds the bundle limit.

## Privacy and the Discovery contract

Metadata passes through URL and free-text redaction before persistence. The filter covers user information, fragments, known token and signature keys, nested encodings, malformed URLs and credential-like assignments. Sensitive free-text fields may be withheld in full. Ordinary text, personal names and secrets with unfamiliar formats can still be sensitive. Review every export before sharing.

The extension stores captures locally without modifying or encrypting their contents. `http-response` means the bytes returned by the browser Fetch stream, after HTTP content decoding. `dom-text` means UTF-8 encoding of the observed DOM text. It cannot recover the server's original HTML or encoding. `legacy-unknown` means a migrated capture with uncertain provenance. The UI requires explicit opt-in for current bundle captures and separate confirmation for individual downloads. Both paths check canonical Base64, byte count and Web Crypto SHA-256. A mismatch stops the download.

Discovery v1 remains byte-identical to the normative schema. The optional candidate `fields` object carries extra observed values. Optional original metadata includes `captureKind`, `source`, `capturedAt`, `firstSeen` and `lastSeen` when known. Consumers can preserve these additions without interpreting them. Older versions are available through individual downloads. The source event collection retains conflicts, so the number of candidates can exceed the events in the current capture.

## Reproduction

Follow the [build and test sequence](../../README.md#development) to prepare both builds and the ZIPs before running Playwright. The archive spec loads a populated version 1 database under the release manifest. The separate loopback build exercises worker reads, transaction rollback, changed originals, restart and actual downloads.

Run `node tools/benchmark-archive.mjs` to measure an isolated Playwright Chromium profile. It scans one loopback response through 128 revisions and an unchanged repeat, checks each stored digest against Node SHA-256, verifies the latest exported bytes and clears the profile. The JSON on stdout reports timings, approximate browser CPU, origin storage and panel heap samples. These measurements exclude a real Chrome action grant. The benchmark and its loopback build are for verification only.
