# Failed Tests

Generated from structured live results in `V:\work\fullstack\Tree-Map-FullProject\logs\qa-results\run-mx0bxqpq-9d3b`. Each row is backed by a real API/database/browser call; skips are never counted as passes.

## Failures observed in this run

_No executed check returned FAIL in the captured structured results._

## Skipped or not implemented checks

| ID | LABEL | STATUS | EXPECTED | ACTUAL | DETAIL |
| --- | --- | --- | --- | --- | --- |
| STORAGE-008 | BLOCKED: no real Firebase service-account credentials (FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY) are available; hosted Firebase Auth, Storage and FCM cannot be verified | SKIP | executed |  |  |

## Retest policy

1. Every FAIL above is fixed in the identified source files.
2. The exact same test ID is rerun against the live API/database/browser.
3. The retest result is recorded in `BUG_FIX_REPORT.md` and `TEST_RESULTS.md`.
4. SKIP and NOT IMPLEMENTED are never counted as PASS.
