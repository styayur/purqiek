# ADR 0009 — E2E harness build with loopback host permission

Status: accepted (v0.1.0)

## Context

Chromium automation cannot grant `activeTab` to an unpacked extension, so the
release manifest cannot exercise injection and fetching in E2E. Testing only
with test doubles would not prove the pipeline runs in a real browser.

## Decision

Add a non-release build (`dist/extension-e2e`) whose manifest differs from the
release manifest only by `host_permissions: ["http://127.0.0.1/*"]`. Playwright
runs the full scan → fetch → store → export → restart pipeline against that
build. Separately, the release build is loaded in real Chromium and tested for
zero host permissions, honest scan refusal, and zero network requests.

## Consequences

- The end-to-end path is exercised with real injection, real fetch, real
  IndexedDB, and real downloads, not mocks.
- The harness manifest must never be packaged; `package:release` builds the
  release target and asserts empty host permissions.
- This deviation is disclosed in the acceptance record and README.
