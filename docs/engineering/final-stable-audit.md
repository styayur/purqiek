# Purqiek engineering audit

Remote HEAD and clean local main agreed at 79017ee0c637fa7a0e63859bc9bce068ca76c96d. Annotated Genesis v0.1.0 peels to b054ad3bf1ba5a0b83b76616d30acffe1c106675. [Public release](https://github.com/styayur/purqiek/releases/tag/v0.1.0) has extension, site and checksums. The subsequent commits add acceptance evidence and change only the site E2E test outside docs. [CI](https://github.com/styayur/purqiek/actions/runs/48826705894) and [CodeQL](https://github.com/styayur/purqiek/actions/runs/48826705895) succeeded. Alert 1 concerns substring matching in a detector test.

## Architecture, scope and gaps

The popup and side panel ask the MV3 worker to inject a local detector into the active tab. DOM results and same-origin responses go through mergeScan and IndexedDB to the bundle, feed, event and original exporters. The static site is separate. The release manifest grants activeTab, scripting, storage and sidePanel, zero hosts and self-only scripts. The localhost harness cannot verify an actual action grant. README claims about credential handling, reliable persistence and UID deduplication need qualification. There are 11 tracked fixtures, nine unit suites and three Playwright spec files. All 152 dependencies are development tools including esbuild and jsdom.

## Dependencies, evidence and release risk

Both projects use the npm v3 lockfile and strict TypeScript 5.9 with unchecked index access enabled. Both are Apache-2.0. npm audit reported zero vulnerabilities and the repository license audits rejected no package. No dependency manager or lock change is planned. Playwright 1.66 and Vitest 5.1 exercise different layers. Historical ZIP and SDK checksums match the local Genesis manifest. Independent RC packaging and verification remain necessary.

Discovery v1 is defined in Zakruor. Both copies match SHA-256 69ff354e6d2b791a01ca35b6380d743481393eaebaaaabadb052d7e6b07a1bf5. JSON Schema constrains shapes but cannot prove reciprocal links, digest integrity or time semantics. Keep v1 byte-identical. Use the existing candidate fields extension point for optional metadata and keep local history separate. A packaged SDK dependency in the extension would contradict the separate-runtime boundary. Test the wire format instead.

The remote checks below describe main before changes. GitHub lists one open PR (#1, workflow provenance and publishing) and no standalone issue in each repository. CI runs on pull requests and main, CodeQL also runs weekly, Pages deploys from main, and the tag workflows still name Genesis assets. Do not tag using those hard-coded paths. Review the pending isolation work and prevent asset replacement. Old green workflows do not resolve open alerts. No stable decision can be based on these results.

## Work sequence

Establish metadata boundaries, resource identities, transactional capture history and bounded reads. Validate detector scopes, calendar fields, strict export exclusions and the contract graph. Exercise migration and download in a real browser profile. Keep Chrome user invocation as a separate gate.

See the [defect ledger](../acceptance/v1.0.0/defect-ledger.md) for source evidence and reproduction steps.
