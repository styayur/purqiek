# ADR 0007 — exports via Blob, no downloads permission

Status: accepted (v0.1.0)

## Context

The `downloads` permission grants broad visibility and control over downloads.
The extension only needs to save files the user explicitly requests.

## Decision

Build export payloads in the service worker and return base64 data to the side
panel. The side panel creates a Blob and clicks an anchor to trigger a normal
page download. Do not request `downloads`.

## Consequences

- No additional permission is needed for exports.
- Downloads appear in the browser's normal download flow with filenames chosen
  by the extension.
- Large originals are passed as base64, bounded by the fetch size limit.
