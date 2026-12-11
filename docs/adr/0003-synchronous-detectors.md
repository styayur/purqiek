# ADR 0003 — synchronous detectors with explicit evidence

Status: accepted (v0.1.0)

## Context

Detection runs in an injected script. Async network work cannot be done there
safely, and the collection must explain where each event came from.

## Decision

Provide `detectDocument(document, context)` as a synchronous pure function that
returns resources, event candidates, evidence, coverage, and warnings. The
service worker owns fetching and merging. Every candidate carries an evidence
item with a detector, source kind, selector or URL, and detection method.

## Consequences

- Detection is testable in jsdom without a browser or network.
- Fetched data is merged in the worker, not in the page.
- Partial input is represented as partial coverage with warnings, never as
  invented events.
