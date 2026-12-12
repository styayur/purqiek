# Performance and resource limits

[Paired detector samples](evidence/discovery-bench.json) compare 79017ee and 53af018 in Node 24.24.0 with jsdom 28.1.0. Run `node tools/benchmark-detectors.mjs`. One warm-up and five alternating pairs use identical seeded input (20261212). HTML parsing is excluded. CPU includes Node worker time. Heap changes include retained results and GC. These figures measure synthetic processing only.

| Workload | Baseline median ms | Candidate median ms | Candidate median CPU ms | Candidate median heap change, bytes | Observed result |
| --- | ---: | ---: | ---: | ---: | --- |
| 24,123 elements | 97.01 | 89.12 | 141 | 26,856,048 | 120 candidates |
| 468,746 B HTML with JSON-LD | 2.53 | 22.24 | 78 | 24,134,344 | 400 candidates |
| Oversize JSON-LD | 2.12 | 0.70 | 0 | 102,280 | 0 candidates, partial diagnostics |
| 5,000 links | 21.69 | 27.43 | 31 | 20,558,088 | 200 resources, partial coverage |
| Six scans and merges | 19.62 | 228.51 | 313 | 5,268,576 | 400 stored events |
| 5,760 candidate bundle | 147.88 | 98.74 | 141 | 49,164,552 | 4,698,169 B, identical SHA-256 |

The six-scan workload regressed by 208.89 ms. The new path retains descriptions, redacts fields and computes cryptographic identities. This experiment cannot assign costs to individual checks. Profile repeated processing of identical metadata without bypassing privacy checks. The oversize test rejects its input so its faster result does not imply faster parsing. A [previous run](evidence/initial-discovery-failure.txt) stopped at 100 of 120 h-events. A scan-local cache now bounds traversal while preserving the original assertion.

[Archive benchmark](evidence/archive-bench.json) used Chromium 160.0.8195.19 with the loopback harness. Over 129 reads of 17,592,850 total bytes, 128 distinct revisions passed independent SHA-256 checks. One unchanged rescan added no version. Latency p50 was 21.77 ms, p95 was 29.89 ms and maximum was 44.57 ms. Estimated browser CPU was 3.698 s. Origin usage grew from 81,195 to 25,110,131 B and panel heap reached 17,988,880 B. Exporting the current capture in a 315,407 B bundle took 25 ms. Clear was verified. Baseline v1 could retain only one version per resource.

A separate browser test forces a 1-byte quota and checks rollback. Storage usage is approximate and the panel heap excludes the worker. Power loss, multi-day browsing, mobile hardware and peak process memory are NOT_TESTED. See [production Chrome observations](evidence/chrome/report.json) separately.
