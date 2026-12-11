# ADR 0001 — Manifest V3 extension in TypeScript

Status: accepted (v0.1.0)

## Context

Purqiek must run in Chrome and Edge, read a user-chosen page, and keep all data
local. A web app cannot inject a detector into arbitrary pages, and a native
app would add installation friction.

## Decision

Ship a Manifest V3 extension written in strict TypeScript and bundled with
esbuild. The service worker is ESM; injected and page scripts are IIFEs.
Target Chrome 120+.

## Consequences

- Chrome and Edge share one codebase and one CRX-less ZIP.
- The service worker can be terminated at any time, so all durable state lives
  in IndexedDB rather than worker globals.
- Manifest V3 forbids remote code, which matches the local-only requirement.
