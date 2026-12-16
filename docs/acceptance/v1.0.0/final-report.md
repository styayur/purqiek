# Purqiek · Discovery candidate decision

2026-12-12 · [Draft PR 2](https://github.com/styayur/purqiek/pull/2) · Target v1.0.0

**Hold at release candidate.** The required upstream Zakruor v1.0.0 release is unavailable. Its P1 jCal interoperability gate Z-13 remains unresolved. The extension can be evaluated locally but cannot meet the public consumer pin or joint release requirement. No merge, version promotion, tag or release was performed.

## Baseline and changes

The starting local and remote main was 79017ee0c637fa7a0e63859bc9bce068ca76c96d. [Pre-change audit](../../engineering/final-stable-audit.md) and [decision record](../../adr/0011-archive-and-contract.md) document the baseline and scope. The [file inventory and commit history](evidence/changed-files.txt) cover the implementation through 447b6c8. The final evidence commit adds records under this directory, the decision record and Git attributes to preserve byte evidence. See [all changed files](https://github.com/styayur/purqiek/pull/2/files).

P-01 through P-13 cover privacy, discovery, scoped identities, stream limits, sender checks, transactional history, projections, graph integrity and the prior alert. P-14 through P-16 cover large-document evidence, short zoned intervals and Chrome invocation timing. The [ledger](defect-ledger.md) supplies inputs, fixes and test locations.

Strict TypeScript, 113 unit tests and six Chromium cases passed. Two fresh Google Chrome 159 profiles exercised action grants with zero hosts. Seven resources and ten candidates were retained. Repeat capture added zero events. Two separate response versions and a DOM snapshot survived restart. The local SDK and CLI withheld loss by default. Python checked eight projected events and a two-event supplement with cancellation. The [joint report](joint-verification.md) links the actual files.

The six-scan median grew from 19.62 to 228.51 ms. The 5,760-candidate bundle median fell from 147.88 to 98.74 ms. All 128 archived versions passed the independent digest checks. The archive benchmark uses a test harness.

[Defect ledger](defect-ledger.md) · [Test matrix](test-matrix.md) · [Protocol](protocol-conformance.md) · [Security](security-audit.md) · [Performance](performance-report.md) · [Compatibility](compatibility-report.md) · [Chrome and joint verification](joint-verification.md)

## Limits and next gate

IndexedDB v2 migration cannot recover versions already overwritten. Raw exports can include credentials. Short intervals close to a timezone transition may be conservatively excluded. Detection is a bounded subset. Manual Chrome interaction, Edge, store installation, abrupt power loss, final main and newly published v1.0.0 assets are NOT_TESTED.

Wait for Zakruor's independent gate, final main and verified release. Pin its published version and schema commit in the acceptance workflow and repeat the packaged import with downloaded SDK and CLI. The existing reference points to 4b10895 for schema comparison only. Repeat the production Chrome flow on the independently unpacked public ZIP and verify site content and both checksums.

[CI](https://github.com/styayur/purqiek/actions/runs/48954866490) and [CodeQL](https://github.com/styayur/purqiek/actions/runs/48954866469) completed successfully for 447b6c8. The [recorded API snapshot](evidence/github.json) shows no open PR alerts. [Main alert 1](https://github.com/styayur/purqiek/security/code-scanning/1) remained open on the unmerged base. Check the [live PR checks](https://github.com/styayur/purqiek/pull/2/checks) for subsequent evidence-only commits.

The target v1.0.0 has no tag SHA, Release URL or public asset hashes. Public installation and download verification are NOT_TESTED. [Genesis](https://github.com/styayur/purqiek/releases/tag/v0.1.0) remains at b054ad3bf1ba5a0b83b76616d30acffe1c106675. The [SHA-256 list](SHA256SUMS.txt) covers the isolated local candidates only. [Member counts, lengths and digests](evidence/candidate-assets.json) identify the measured files. Do not upload these files under either version. See [verification details](release-verification.md).
