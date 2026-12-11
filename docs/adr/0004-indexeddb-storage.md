# ADR 0004 — IndexedDB as the only durable store

Status: accepted (v0.1.0)

## Context

The MV3 service worker can be stopped after seconds of inactivity. `chrome.
storage` is small and not suited to full ICS bodies or event collections.

## Decision

Store resources, events, originals, and scan metadata in IndexedDB database
`purqiek` version 1. The worker loads state at startup and writes after each
scan. Clearing deletes every store.

## Consequences

- Collections survive worker termination, browser restart, and extension page
  reloads; this is covered by E2E.
- No server or sync layer exists; the browser profile is the only location.
- Storage limits follow the browser's extension storage quota.
