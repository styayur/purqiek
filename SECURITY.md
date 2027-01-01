# Candidate security and privacy

See the [security and migration notes](docs/engineering/candidate.md). Review raw calendar content locally before sharing any evidence. The original bytes and generated projections have different privacy guarantees.

# Security policy

## Reporting

Report vulnerabilities with GitHub's private vulnerability reporting on
https://github.com/styayur/purqiek/security/advisories/new, or open a minimal
issue that does not include exploit details. This is a volunteer project; there
is no paid bug bounty or guaranteed response time.

## Threat model

Purqiek runs against untrusted page content. The main risks are:

- A page trying to make Purqiek fetch arbitrary or credential-bearing URLs.
- A malicious page causing unbounded parsing or memory use.
- Stored collection data leaking through exports or URLs.
- Supply-chain compromise of build or release artifacts.

## Controls

- **Least privilege.** The release manifest requests `activeTab`, `scripting`,
  `storage`, and `sidePanel`, with no required host permissions, no `web_accessible_resources`,
  and no `externally_connectable`. There is no `downloads` or
  `webRequest` permission.
- **No remote code.** Extension pages use `script-src 'self'`; no external
  scripts, fonts, or styles are loaded. This site is static HTML/CSS.
- **Explicit action.** Detection runs only after the user invokes Purqiek on the
  active tab. There is no background or cross-tab scanning.
- **Fetch policy.** Automatic scans fetch only same-origin HTTP(S) calendars, up to
  5 files per scan, 5 MiB per file and 10 MiB total, with a 15 s timeout per
  request. To fetch a cross-origin calendar manually, grant access to its host.
  Revoke access in the collection. `webcal://` links are never fetched.
- **URL sanitization.** Credentials and credential-like query parameters are
  redacted before storage, display, and export. Sensitive URLs are never
  fetched, with `SENSITIVE_URL_NOT_FETCHED` recorded.
- **Parsing limits.** 2 MB embedded calendar cap, 100 events per embedded
  calendar, 200 resources and 500 candidates per scan, JSON-LD depth 8.
- **Data at rest.** Collections live in IndexedDB on the device. Clearing the
  collection deletes resources, events, and originals.
- **Integrity.** Fetched originals are hashed with SHA-256. Release assets are
  published with `SHA256SUMS.txt`; CI runs license, secret, and manifest gates.
- **Schema validation.** Tests use Ajv 2020-12 with format checks to validate
  sample Discovery Bundles. Exports default to metadata only. Review raw
  captures before including them, as they may contain private information.

## Out of scope

- Store distribution, network services, accounts, or OAuth. Purqiek has none.
- Protecting data after the user exports it.
- Browser vulnerabilities or other extensions running with higher privilege.

## Dependency and release

Dependencies are limited to build and test tooling; the shipped extension
bundles no third-party runtime code. `npm run license-audit` checks the lockfile
against an allowlist, `npm run secret-scan` scans the tree for credential
patterns, and release ZIPs are rebuilt from the tagged commit.
