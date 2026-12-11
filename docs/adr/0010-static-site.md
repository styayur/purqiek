# ADR 0010 — static, script-free product site

Status: accepted (v0.1.0)

## Context

The project needs an install guide, permission explanation, and privacy page.
A framework or analytics would add attack surface and a build step for content
that changes rarely.

## Decision

Serve plain HTML and CSS from `site/` through GitHub Pages. No JavaScript, no
remote fonts, no third-party assets, no analytics. Images are local PNG icons.
The version is embedded as `data-version` and checked against the source.

## Consequences

- The site works offline when opened locally and makes no network requests.
- A Playwright test renders both pages from `file://` and asserts zero external
  requests.
- Content updates are ordinary HTML edits reviewed like code.
