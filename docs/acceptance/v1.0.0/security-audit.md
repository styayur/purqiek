# Security and supply chain

The [ZIP scan](evidence/web-surface.json) identifies self-only scripting and objects in the extension CSP. Four permissions are required, activeTab, scripting, storage and sidePanel. The manifest has zero host permissions. The loopback build never enters the package. No dynamic code execution, remote code, beacon, socket or third-party resources were found. The one worker fetch is the explicitly scoped calendar read. The static website includes no script and no embedded CSP. Server response headers are NOT_TESTED.

Use an explicit scan on a permitted HTTP(S) tab. Sender ID, exact extension context, message shape, focus and document ID constrain execution. Credentials are omitted, redirects refused and response streams bounded. The [browser run](evidence/chrome/report.json) recorded three eligible reads and zero sensitive or cross-origin reads. Malformed and encoded keys are covered by seeded unit tests. Known credentials are removed from metadata. Heuristics cannot recognize every free-form secret. Hashes are deterministic and may be guessable for low-entropy inputs.

IndexedDB holds original bodies separately until clearing or storage loss. The default bundle omits them. A reviewed export can contain credentials, names and personal details. Browser confirmation is required for raw downloads. Clear does not delete downloads. No real customer data is present in these fixtures.

Apache-2.0 is unchanged. The license audit checked 152 development packages with zero disallowed licenses. The extension has no npm runtime dependency. The original alert was in a test using a host substring. It now checks the parsed hostname. No alert was dismissed.

## Recorded checks

[CI](https://github.com/styayur/purqiek/actions/runs/48954866490) and [CodeQL](https://github.com/styayur/purqiek/actions/runs/48954866469) completed successfully for 447b6c8. The [recorded API snapshot](evidence/github.json) shows no open PR alerts. [Main alert 1](https://github.com/styayur/purqiek/security/code-scanning/1) remained open on the unmerged base. Check the [live PR checks](https://github.com/styayur/purqiek/pull/2/checks) for subsequent evidence-only commits.

The [command record](evidence/commands.json) and [log extracts](evidence/checks.txt) include license, secret-pattern, version and npm audit checks. No npm vulnerability was reported. Pattern scanning cannot prove absence of secrets. Test data contains synthetic examples only. ZIP member review excluded traversal paths, absolute names, backslashes, case-folded duplicates and symbolic links. See [local artifact review](release-verification.md).

The PR incorporates the previously reviewed workflow isolation identified in the [commit log](evidence/changed-files.txt). CI uses a committed lock and SHA-pinned actions. Publication is separated from building and verifies the tag's main ancestry and same-run checksums. No tag workflow was exercised. Existing PR 1 was left alone.
