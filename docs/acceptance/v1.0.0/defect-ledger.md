# Baseline findings

Rows describe reproducible baseline observations. The code paths are in the engineering audit. Each row retains one status throughout review.

| ID | Status | Baseline probe or source evidence |
| --- | --- | --- |
| P-01 | CONFIRMED | sanitizeUrl preserves fragments, jwt and refresh_token. The collector stores raw page URL and snippets. |
| P-02 | CONFIRMED | Two different embedded blocks get the same merge key. Inserting a link changes the IDs that depend on scan order. |
| P-03 | CONFIRMED | IndexedDB v1 keys originals by resourceId. A new put for that key replaces the earlier capture. |
| P-04 | CONFIRMED | fetchCalendar follows redirects and awaits arrayBuffer before checking five MiB. |
| P-05 | CONFIRMED | A VEVENT with only DURATION for the end is passed to parseTimeValue. A map overwrites repeated properties. |
| P-06 | CONFIRMED | The type test rejects MusicEvent. Only @graph is traversed and nested microdata leaks to ancestors. |
| P-07 | CONFIRMED | linkKind returns null for ordinary.ics. |
| P-08 | CONFIRMED | onMessage ignores sender and trusts TypeScript at runtime. Actual Chrome action grant needs verification. |
| P-09 | CONFIRMED | saveCollection clears stores. saveOriginals commits separately and can fail after metadata commits. |
| P-10 | CONFIRMED | Changing end.timezone leaves candidateFingerprint unchanged. UID keys lack resource scope. |
| P-11 | CONFIRMED | formatEnd silently returns null for mismatched end type. No VTIMEZONE is emitted for zoned events. |
| P-12 | CONFIRMED | The builder filters missing candidate resources while retaining evidence. The consumer accepts duplicate coverage IDs. |
| P-13 | CONFIRMED | GitHub alert 1, js/incomplete-url-substring-sanitization, tests/detect.test.ts line 105. |
