# ADR 0002 — activeTab and scripting, no host permissions

Status: accepted (v0.1.0)

## Context

The extension needs to read the current page's DOM. Broad host permissions
(`<all_urls>`) or background content scripts would grant standing access to
every site, which is unnecessary and hard to audit.

## Decision

Request only `activeTab`, `scripting`, `storage`, and `sidePanel`. The shipped
manifest has `host_permissions: []`, no content scripts, no web-accessible
resources, and no externally connectable surface. Detection is injected only
after the user invokes the extension on the active tab.

## Consequences

- The user grants access per invocation, not at install time.
- Automated Chromium cannot grant `activeTab`; full-pipeline E2E uses a separate
  test build with loopback host permission (ADR 0009).
- The extension cannot scan in the background or across tabs, by design.
