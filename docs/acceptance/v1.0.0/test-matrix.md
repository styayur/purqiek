# Test matrix

Use the [candidate guide](../../engineering/candidate.md). The [commands](evidence/commands.json) and [selected logs](evidence/checks.txt) record Windows and Node 24.24.0. Chrome and Chromium observations are separated below.

| Gate | Execution and observations |
| --- | --- |
| Static and unit | Strict TypeScript and 113 Vitest tests in 13 files passed. Test targets and regression inputs are in the [ledger](defect-ledger.md). |
| Discovery and input limits | jsdom exercises nested data, subtypes, malformed dates, selector resolution and budget failures. Seed 0x20261212 supplies 256 credential-key and malformed path combinations with and without fragments. Stream and parser tests cover bad UTF-8, content limits, recurrence and folded text. |
| Production build in Google Chrome | The [first action attempt](evidence/chrome/first-attempt.json) at 53af018 failed. At 447b6c8 two independent profile runs passed the grant, popup, multi-window, restricted-page, HTTP capture, restart, version, download and clear checks. [Evidence and limits](joint-verification.md). |
| Playwright Chromium | Six cases passed. The release build is loaded with zero hosts, including a populated v1 migration, and the extension ZIP is unpacked and loaded. The loopback harness exercises pipeline, concurrency, version updates, quota rollback, worker and profile restart. Static site checks reject remote requests. |
| Schema and projections | Matching reference SHA-256, graph and byte checks, browser-exported JSON validated with Ajv and consumed by installed candidate SDK and CLI. Python independently compared eight primary events and two recurrence events. |
| Performance | [Paired benchmarks](performance-report.md) and 128 archived versions. Seed 20261212. No claims for OS power loss or unlimited storage. |
| Distribution | Both local ZIPs verified against source trees. Edge, manual interaction, public v1.0.0 installation, final main, published SDK pin and public end-to-end rerun are NOT_TESTED. |

Build the production extension and run `node tools/chrome-acceptance.mjs` separately. Run `node tools/build.mjs --e2e` before Playwright. For candidate ZIP tests set PURQIEK_CANDIDATE=1. Never distribute the harness.
