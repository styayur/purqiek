# Release verification · HOLD

The target v1.0.0 has no tag SHA, Release URL or public asset hashes. Public installation and download verification are NOT_TESTED. [Genesis](https://github.com/styayur/purqiek/releases/tag/v0.1.0) remains at b054ad3bf1ba5a0b83b76616d30acffe1c106675. The [SHA-256 list](SHA256SUMS.txt) covers the isolated local candidates only. [Member counts, lengths and digests](evidence/candidate-assets.json) identify the measured files. Do not upload these files under either version.

## Local provenance

Run npm ci in a clean checkout, build, and use `npm run package:release -- --candidate` in a fresh checkout with no existing release/candidate directory. The recorded local asset build is 53af018. Source metadata still identifies 0.1.0. The original release directory and already published assets are separate. Existing candidate files are protected from replacement.

The extension ZIP contains 12 entries. The site ZIP contains six. Python checked CRC, member paths, the complete list and uncompressed bytes against dist/extension and site. A Playwright case also unpacks and loads the extension. All 12 file hashes match both successful Google Chrome sessions. The harness directory is excluded. Candidate Chrome acceptance was automated. The [actual browser files and flow](joint-verification.md) document precisely what ran.

Run `python docs/acceptance/v1.0.0/evidence/verify-local.py` from the repository root in a fresh test environment after packaging. The independent check uses Python tarfile, zipfile and hashlib with assertions enabled. It writes a local inventory and, for the CLI package, an extracted test entry point. [The browser surface check](evidence/inspect-web.py) inspects local ZIPs.

## Distribution gate

[CI](https://github.com/styayur/purqiek/actions/runs/48954866490) and [CodeQL](https://github.com/styayur/purqiek/actions/runs/48954866469) completed successfully for 447b6c8. The [recorded API snapshot](evidence/github.json) shows no open PR alerts. [Main alert 1](https://github.com/styayur/purqiek/security/code-scanning/1) remained open on the unmerged base. Check the [live PR checks](https://github.com/styayur/purqiek/pull/2/checks) for subsequent evidence-only commits.

Wait for Zakruor's independent gate, final main and verified release. Pin its published version and schema commit in the acceptance workflow and repeat the packaged import with downloaded SDK and CLI. The existing reference points to 4b10895 for schema comparison only. Repeat the production Chrome flow on the independently unpacked public ZIP and verify site content and both checksums.

The tag workflow still names Genesis assets. Coordinate source metadata, version, release title and asset paths in a dedicated promotion commit after approval. Require final-main CI and alert review. Tag Zakruor first, verify the actual public assets after downloading, then repeat with Purqiek and finally both public releases together. No later stage is inferred from an earlier one.
