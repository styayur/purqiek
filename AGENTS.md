# Agent guide

This repository is maintained with AI assistance. These invariants are binding
for any agent or contributor.

## Commands

```bash
npm ci
npm run typecheck          # TypeScript strict
npm test                   # Vitest
npm run validate:manifest
npm run build              # dist/extension
npm run build -- --e2e     # dist/extension-e2e (test harness only)
npm run e2e                # Playwright Chromium
npm run license-audit
npm run secret-scan
npm run check:schema       # add --require-reference where a sibling Zakruor exists
npm run package:release
```

Run `node tools/build.mjs --e2e` before the Playwright suite; the full-pipeline
test loads that directory.

## Invariants

- Scanning is user-initiated and scoped to the active tab. No background
  scanning, no history, no cookies, no `all_urls`.
- The release manifest keeps zero host permissions and only `activeTab`,
  `scripting`, `storage`, `sidePanel`.
- Never present a reserialized export as an original file. Original bytes come
  only from the stored original and are identified by SHA-256.
- Never coerce floating or zoned times into a UTC instant.
- Never invent events or times. Broken input lowers coverage; it does not
  produce replacement data.
- Sensitive URLs are redacted before storage and are never fetched.
- Only same-origin HTTP(S) calendar files are fetched, within the declared
  count, size, and time limits.
- Deduplicate only on a certain identity. Preserve conflicting bodies as
  variants; do not silently overwrite.
- `PRESERVED` is not `UNDERSTOOD`. Keep capability statements honest.
- The Discovery Bundle schema is normative in Zakruor. Keep
  `src/contract/purqiek-discovery-1.schema.json` byte-identical and update
  `schema.sha256` with it.
- Do not merge this project into Zakruor, add a third repository, or share a
  runtime package.
- The site and extension pages are local-only: no backend calls, telemetry,
  remote fonts, remote scripts, or third-party scripts.
- Never declare an artifact released without an executed, recorded check.

## Tests and evidence

- Add fixtures to `fixtures/` instead of long inline strings.
- Time-sensitive tests use fixed times; no assertions depend on `Date.now()`.
- A gate is PASS only when it ran in this revision. Record unexecuted checks as
  NOT_TESTED.
- The E2E harness build (`dist/extension-e2e`) is not a release artifact. Do not
  ship it, and do not describe its loopback host permission as part of the
  release manifest.
- Real-browser results are Playwright Chromium runs. Do not present jsdom tests
  as browser results.

## Style

- TypeScript strict, ESM, no Node-only APIs in `src/`.
- Prefer small pure functions; avoid speculative abstractions.
- Comments only for non-obvious constraints; no change-log comments.

## Documentation

Update the existing guide first. Keep commands, release limits and safety notes
consistent across English and Chinese READMEs. Check examples against the code
and published artifacts. Link to canonical architecture and release records.
Keep work logs, agent handoffs and historical checklists out of the README.
