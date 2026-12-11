# Contributing

Purqiek is a small, local-first project. Contributions that preserve its
security and honesty constraints are welcome.

## Setup

```bash
npm ci
npm run typecheck
npm test
node tools/build.mjs --e2e
npm run e2e
```

Node 20.19 or newer is required. Playwright needs its Chromium build:

```bash
npx playwright install chromium
```

## Before opening a pull request

Run, and report honestly:

```bash
npm run typecheck
npm test
npm run validate:manifest
npm run build
npm run e2e
npm run license-audit
npm run secret-scan
npm run check:schema -- --require-reference   # with a sibling Zakruor checkout
```

If a check cannot run in your environment, say so in the pull request. Do not
mark an unexecuted check as passing.

## Rules

- Keep the release manifest at zero host permissions and the four documented
  permissions.
- Do not add background scanning, history, cookies, `all_urls`, or downloads.
- Do not fetch cross-origin or `webcal://` resources.
- Do not convert floating or zoned times to UTC, and do not synthesize events
  without evidence.
- Do not overwrite conflicting events; add variants.
- Keep the Discovery Bundle schema byte-identical to Zakruor's copy and update
  `src/contract/schema.sha256` in the same change.
- Do not add remote fonts, scripts, telemetry, or analytics to the extension or
  the site.
- Add fixtures under `fixtures/` for parsing cases, and use fixed times in
  tests.

## Reporting security issues

Follow [SECURITY.md](SECURITY.md); do not open a public issue with exploit
details.

## License

By contributing you agree that your contribution is licensed under
Apache-2.0 as described in [LICENSE](LICENSE).
