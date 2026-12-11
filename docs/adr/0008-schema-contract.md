# ADR 0008 — Discovery Bundle schema owned by Zakruor

Status: accepted (v0.1.0)

## Context

Purqiek exports bundles that Zakruor imports. If each project defined its own
schema, the contract would drift and joint acceptance would be meaningless.

## Decision

Zakruor holds the normative schema at
`schemas/purqiek-discovery-1.schema.json`. Purqiek keeps a byte-identical copy
at `src/contract/purqiek-discovery-1.schema.json` plus `schema.sha256`. CI and
release checks compare the copy's hash, and when a sibling Zakruor checkout is
available, compare the bytes. Purqiek also validates its own exports against
the schema with Ajv 2020-12 before download.

## Consequences

- The projects stay separate repositories with no shared runtime package.
- A schema change requires coordinated commits and a hash update.
- `check:schema` reports NOT_TESTED without the reference; release checks use
  `--require-reference` so a missing reference cannot pass silently.
