# Joint verification · 2026-12-12

**Local candidate chain verified. Public release chain NOT_TESTED.** Both projects still identify their scratch builds as 0.1.0. The SDK tarball was built at Zakruor 6fd64aa and the extension at Purqiek 53af018. Changes after these builds affect verification tooling and records. [Joint output](evidence/joint-acceptance.json) and [hash inventory](evidence/joint-hashes.json) are mirrored in both repositories.

## Chrome and artifact provenance

Google Chrome 159.0.8154.58 on Windows loaded the unpacked production build in an isolated profile. All 12 loaded file hashes match the local extension ZIP. There were no host permissions. Chrome automation triggered the real action and sent pointer input to the popup. The production side-panel page was opened in a tab to capture downloads. This used synthetic content from two local HTTP origins. No personal browser profile or public service participated.

[The initial attempt](evidence/chrome/first-attempt.json) failed because the action grant URL was still unavailable. The runner now waits for the second document to finish loading and checks the actual grant, URL and active window. [A fresh profile](evidence/chrome/second-run.json) and [a second independent profile](evidence/chrome/report.json) completed the flow. The latter supplied these files. The checks reject a restricted page, access without action and a request from the unfocused window. The three scans took 280, 256 and 195 ms including screenshot capture. Three eligible HTTP reads occurred. Sensitive and cross-origin request counts were zero.

[The popup](evidence/chrome/initial-scan.png) showed seven resources and ten candidates. Repeating the scan added zero events. Changing the HTTP response retained three versions across two resources. Chrome closed and reopened with the same test profile. The harness reloaded the unpacked build under the same ID. The collection, original hashes and downloads survived. The runner confirmed the raw-data warning, then cleared only the isolated collection. See [event view](evidence/chrome/events.png), [metadata](evidence/chrome/metadata.json), [response v1](evidence/chrome/response-v1.ics), [response v2](evidence/chrome/response-v2.ics) and [feed list](evidence/chrome/feeds.txt).

## Consumer results

* [Bundle](evidence/chrome/bundle.json) SHA-256 `3af266c88c0830d45fbeb29b1481df8f7cceefd86fd79c32d00c2a16400b38d5`. Seven resources and coverage rows, ten candidates and evidence rows, two current originals. The metadata-only export contains no originals. The graph and byte checks succeeded.
* The isolated npm installation loaded the SDK from its own node_modules. All 84 SDK dist files matched the archive. CLI JS was independently extracted and compared. Without authorization the SDK returned BLOCKED and CLI exited 3 without a calendar. Explicit consent yielded LOSSY and exit 0. Two link-only candidates lacked starts. All three outputs agreed on eight events, including a cancellation and a Custom/Office definition. Compare [Purqiek ICS](evidence/chrome/events.ics) and [CLI ICS](evidence/chrome/primary-cli.ics). Generated files may differ in stamp and provenance.
* The 766-byte response was recovered EXACT with SHA-256 `3a2280b03058b6d158a343e634e491859612ed1573d26dc0b27837a621b76c70`. The 150-byte DOM snapshot passed its archive digest. Trailing indentation after the closing calendar delimiter blocks strict ICS recovery with PARSE_INVALID_COMPONENT. No bytes were stripped.
* A separate Chrome action collected the [recurrence fixture](evidence/chrome/recurrence/bundle.json). One missing-start link was excluded. The two authorized events share a UID. A cancelled RECURRENCE-ID identifies the override. Python icalendar 7.3.3 compared the source and the [extension](evidence/chrome/recurrence/events.ics), SDK and [CLI](evidence/chrome/recurrence-cli.ics) projections, including recurrence fields. This is a bounded semantic test.

## Reproduction

Build both repositories and package in fresh candidate directories. In Purqiek run `node tools/chrome-acceptance.mjs`. In Zakruor install the SDK tarball into a clean npm consumer and extract the CLI ZIP after validating paths. Run the following with the new paths and Python icalendar available.

```text
node tools/joint-acceptance.mjs --sdk <consumer>/node_modules/zakruor/dist/index.js --cli <extracted>/zakruor.js --downloads ../Purqiek/test-results/<chrome-session> --recurrence ../Purqiek/fixtures/ics/extended.ics
```

The harness uses a fresh server port and capture timestamps. Compare relationships and verify hashes within each run. Manual Chrome UI, Edge, store distribution and public v1.0.0 asset verification are NOT_TESTED. A new public run requires verified Zakruor downloads first, then the corresponding Purqiek release and its freshly downloaded extension.
