# Performance Report

Generated from structured live results in `V:\work\fullstack\Tree-Map-FullProject\logs\qa-results\run-mx0q7yev-c6bc`. Each row is backed by a real API/database/browser call; skips are never counted as passes.

## Results

| ID | LABEL | EXPECTED | ACTUAL | STATUS | EVIDENCE | FILES | FIX | RETEST |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PERF-001 | GET /health p95 is under 500ms over 20 sequential requests | 20 × HTTP 200 and p95 < 500ms | p95=18ms, statuses=200 | PASS | samples_ms=83,18,12,13,12,12,15,13,15,13,12,12,11,12,10,16,10,11,10,12 |  |  |  |
| PERF-002 | bulk import of 500 people completes under 30000ms | HTTP 201, 500 people + 499 relationships in Neon, < 30000ms | importMs=8377, people=500, relationships=499, status=201 | PASS | threshold_ms=30000 |  |  |  |
| PERF-003 | GET /trees/:id/people for 500 people is under 1000ms | HTTP 200 with 500 people in < 1000ms | 84ms, people=500, status=200 | PASS |  |  |  |  |
| PERF-004 | /relationships/find on a supported 11-hop chain is under 2000ms | HTTP 200, found=true, < 2000ms on an 11-hop chain inside the 500-person tree | 95ms, status=200, found=true, nodes=12 | PASS | bfs_cap_hops=14; full_chain_hops=499 (outside the supported cap and not claimed) |  |  |  |
| PERF-005 | 20 concurrent GET /health requests all succeed without 429 | 20 × HTTP 200, zero 429 responses | elapsed=238ms, statuses=[200] | PASS |  |  |  |  |
| PERF-006 | frontend production build completes and chunk-size advisory is captured | npm run build exits 0; advisory text recorded (advisories are not failures) | exit=0, outputChars=3606 | PASS | (!) Some chunks are larger than 500 kB after minification. Consider: \| - Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.[39m |  |  |  |
| PERF-007 | multipart payload above 10MB is rejected within 5s | HTTP 400/413 in < 5000ms | status=413, 823ms, bytes=10485987 | PASS |  |  |  |  |

## Build note

The Vite build completes successfully but emits a pre-existing advisory that some chunks exceed 500 kB. This is recorded, not treated as a failure. A future optimization pass should code-split the route/visualization bundle.
