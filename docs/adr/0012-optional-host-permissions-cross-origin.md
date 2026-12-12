# ADR 0012 — optional host permissions for cross-origin calendar reads

Status: accepted (RC2)

## Context

RC1 discovered calendar links but never downloaded a cross-origin feed, recording
`CROSS_ORIGIN_NOT_FETCHED` instead. RC2 must let a user read a discovered
cross-origin HTTP(S) calendar, without giving the extension standing network
access at install time.

## Decision

- The shipped manifest keeps `host_permissions: []` and declares
  `optional_host_permissions: ["http://*/*", "https://*/*"]`.
- Access is requested only from the side panel, inside a user gesture, for one
  exact origin at a time via `chrome.permissions.request({ origins: [origin + "/*"] })`.
- The granted origin is recorded in a new local `grants` store (DB schema v3,
  additive). The service worker treats a stored grant plus a live
  `chrome.permissions.contains` check as the authorization for a fetch;
  either failing closes the path.
- A cross-origin fetch is always an explicit action (the row's "Grant access" or
  "Fetch now" button). The automated scan keeps recording `CROSS_ORIGIN_NOT_FETCHED`.
- Revoking access calls `chrome.permissions.remove` and deletes the grant record;
  archived bytes already collected are kept.

## Consequences

- Install-time permissions are unchanged; automated scans still stop at the page
  boundary, so the E2E harness's loopback host permission cannot trigger a
  cross-origin download.
- The extension distinguishes browser ground truth from user intent: the stored
  grant exists so a host permission present only in a test harness never
  authorizes a fetch.
- Sensitive and `webcal:` targets stay non-fetchable; the release manifest still
  ships with zero granted host permissions.