# KinMap Test Case Catalog

This catalog defines the test IDs used by the full Phase 1–20 QA pass. Each executed check emits a structured result through `scripts/qa/lib.mjs` into `logs/qa-results/`, including expected result, actual result, status, evidence, and source files where applicable. Live tests use isolated accounts/trees created through the public API and cleaned up after execution. No production or user-owned data is modified.

## Execution rules

- `PASS` means the real API/database/browser behavior matched the expected result.
- `FAIL` means a real defect was observed. It must be fixed and the exact ID rerun.
- `SKIP` means the check could not be executed. It is never counted as passed.
- `NOT IMPLEMENTED` means the behavior does not exist in the codebase. It is never counted as passed.
- Hosted Firebase Auth/Storage/FCM, hosted Neon, MongoDB Atlas, and Turso checks are `SKIP` locally when credentials are absent.
- Mocks are used only in pure unit tests; production-integration checks always call the running API and authoritative Neon database.
- Long local QA runs set explicit rate-limit overrides (`GENERAL_RATE_LIMIT`, `AUTH_RATE_LIMIT`, `INVITE_RATE_LIMIT`, `PUBLIC_RATE_LIMIT`, `SHARE_RATE_LIMIT`, `IMPORT_RATE_LIMIT`) so a shared localhost bucket does not produce false 429 failures. Production defaults remain unchanged when overrides are absent.

## Phase 1 — Repository and content audit

| ID | Case | Expected |
|---|---|---|
| AUDIT-001 | Search frontend/backend/scripts/docs for mock, demo, placeholder, fake-success, TODO/FIXME, and hardcoded credentials | Every occurrence is either removed, gated to non-production, or documented as illustrative |
| AUDIT-002 | Verify production content guard | `npm run verify:content` passes and no demo credentials/tree names ship in `frontend/src` |
| AUDIT-003 | Enumerate pages and interactive controls | Every page/control is mapped to a real API call, local UI state, or explicit not-implemented status |
| AUDIT-004 | Verify architecture contract | REST is authoritative writer; Socket.io only emits post-commit notifications, presence, and cursors |
| AUDIT-005 | Verify no automatic unknown parents | No new `Unknown Father`/`Unknown Mother` rows can be created by any write path |
| AUDIT-006 | Verify no shortcut relationship rows | No direct `uncle`, `aunt`, `nephew`, `niece`, or `cousin` rows are written by the add-family flow |

## Phase 2 — Authentication

| ID | Case | Expected |
|---|---|---|
| AUTH-001 | Register valid account | 201, JWT returned, Neon row created |
| AUTH-002 | Duplicate email | 409, no extra user row |
| AUTH-003 | Correct login | 200, JWT returned |
| AUTH-004 | Wrong password | 401 |
| AUTH-005 | `/auth/me` with/without token | 200 with matching user; 401 without token |
| AUTH-006 | Profile update | Name persisted in Neon |
| AUTH-007 | Settings update | Settings persisted |
| AUTH-008 | Logout revocation | JWT `jti` stored; reused token returns 401 |
| AUTH-009 | Expired token | 401 |
| AUTH-010 | Malformed token | 401 |
| AUTH-011 | Public registration privilege | Registered user role is `user`; admin routes return 403 |
| AUTH-012 | Main-admin bootstrap | Configured admin can log in and has `main_admin` role |
| AUTH-013 | Firebase login unconfigured | Honest 401/503/501; no fake success |
| AUTH-014 | Revoked token remains rejected | Repeated protected call returns 401 |
| AUTH-015 | Password-change session revocation | Other live JTIs return 401; current JTI remains valid; `revoked_tokens` and `auth_sessions` ledger rows confirm the change |

## Phase 3 — Trees

| ID | Case | Expected |
|---|---|---|
| TREE-001 | Create tree | 201, Neon row created |
| TREE-002 | List trees | Isolated tree appears for owner |
| TREE-003 | Get tree | 200 with expected title |
| TREE-004 | Update tree | Title/description persisted |
| TREE-005 | Update settings | Settings persisted |
| TREE-006 | Visibility/share slug | Public, unlisted, and private states update; public slug generated |
| TREE-007 | Slug behavior | Generated slug is stable/unique according to implementation |
| TREE-008 | Cross-user access | Other user cannot read/mutate private tree |
| TREE-009 | Empty tree | People and relationships lists are empty |
| TREE-010 | Delete tree | Tree and cascaded rows removed from Neon |
| TREE-011 | Deleted tree list | Deleted tree no longer appears |

## Phase 4 — People

| ID | Case | Expected |
|---|---|---|
| PERSON-001 | Create explicit person | 201, Neon row created |
| PERSON-002 | No unknown parents | No `Unknown%` rows added to tree |
| PERSON-003 | List people | Created person returned with real fields |
| PERSON-004 | Update person | Nickname/Instagram persisted |
| PERSON-005 | Delete person | Neon row removed |
| PERSON-006 | Search | Owner finds person; unknowns excluded |
| PERSON-007 | Search isolation | Unrelated user cannot discover person |
| PERSON-008 | Duplicate prevention | 409 when duplicate exists |
| PERSON-009 | Photo URL validation | Inline base64 rejected |
| PERSON-010 | Explicit birth order | `birth_order` stored exactly as supplied |
| PERSON-011 | Bulk replace/import | Exact people set, no extra unknown rows |
| PERSON-012 | Instagram manual identifier | Stored verbatim; never used to infer relationships |
| PERSON-013 | Blank optional person fields | Blank date/order/Instagram stored as NULL on create and update; explicit values still round-trip |

## Phase 5 — Explicit relationship write path

| ID | Case | Expected |
|---|---|---|
| REL-001…REL-029 | Every supported add-family relation key | 201, canonical parent/sibling/marriage links only, no shortcut rows, no new unknowns |
| REL-030 | Stable anchors | Omitted earlier anchors do not renumber later anchors |
| REL-031 | Explicit elder/younger | `birth_order` records user choice |
| REL-032 | Cycle detection | 409 inside transaction; no partial rows |
| REL-033 | Duplicate prevention | 409; no extra relationship row |
| REL-034 | One spouse | Second marriage returns 409 and rolls back candidate person |
| REL-035 | Grandparent reconciliation | Existing parent edge reused; no duplicate/cycle error |
| REL-036 | Legacy unknown rows | Legacy rows preserved but not generated by new flows |
| REL-037 | Unsupported relation key | 400 from whitelist |

## Phase 6 — Directional relationship engine

| ID | Case | Expected |
|---|---|---|
| ENGINE-001 | Direct parent/child direction | Father→child says Son; child→father says Father |
| ENGINE-002 | Grandparent side | Paternal/maternal keys, Tamil/Tanglish, correct colors |
| ENGINE-003 | Extended terms | Father’s/Mother’s siblings resolve with correct lineage and colors |
| ENGINE-004 | Elder/younger direction | Direction flips Elder↔Younger using explicit birth order |
| ENGINE-005 | Multiple paths | Paternal and maternal routes retained; paternal is primary |
| ENGINE-006 | No connection | `found:false` and “No known family connection found.” |
| ENGINE-007 | No gender guessing | Ambiguous names yield uncertainty/caveats, not confident gendered titles |
| ENGINE-008 | In-law path | Resolves from stored marriage+sibling edges or documented unsupported |
| ENGINE-009 | Adoption/step | Caveat/low confidence or documented unsupported |
| ENGINE-010 | Route colors | Paternal `#EF4444`, maternal `#3B82F6`, other `#A78BFA` |
| ENGINE-011 | Title not based on shortest path | Kinship terminology derived from typed step chain |
| ENGINE-012 | Shared edges | Shared paternal/maternal edges reported when present |

## Phase 7 — Languages and dictionary

| ID | Case | Expected |
|---|---|---|
| LANG-001 | Dictionary API | Seeded keys available in English/Tamil/Tanglish |
| LANG-002 | Required terms | Father, Mother, Son, Daughter, elder/younger siblings, Periyappa, Chithappa, Athai, Mama, Thatha, Paati present |
| LANG-003 | Pending term | Admin-created term is pending and not public |
| LANG-004 | Approved override | Approval makes term public and overrides analysis label |
| LANG-005 | Reject term | Rejected term removed from pending |
| LANG-006 | Seed backfill | Missing keys backfilled without overwriting approved edits |
| LANG-007 | Dictionary audit | Create/approve/reject audited |
| LANG-008 | Seeded key count | `language_terms` contains at least all code keys |

## Phase 8 — Visualization/routes

| ID | Case | Expected |
|---|---|---|
| ROUTE-001 | Paternal color | `#EF4444` used in engine and frontend legend |
| ROUTE-002 | Maternal color | `#3B82F6` used in engine and frontend legend |
| ROUTE-003 | Shared gradient | Frontend gradient defs render red→purple→blue shared route |
| ROUTE-004 | Route selection | Selecting a route preserves comparison mode when both routes exist |
| ROUTE-005 | Shared node accent | Shared nodes use dual red/blue accent |
| ROUTE-006 | Both routes rendered | Paternal and maternal cards appear independently |

## Phase 9 — Database and realtime

| ID | Case | Expected |
|---|---|---|
| DB-001 | Health | Neon connected; other states reported honestly |
| DB-002 | Schema | Required authoritative tables exist |
| DB-003 | Read-your-write | Neon row visible immediately after REST success |
| DB-004 | Cycle rollback | No partial rows after 409 |
| DB-005 | Spouse rollback | No candidate person after 409 |
| DB-006 | Projection status | Real sync worker drained for isolated tree; no sync failures |
| DB-007 | Mongo projection | Snapshot/graph/staging/cache documents exist after drain |
| DB-008 | Turso projection | Archival metadata exists after drain |
| DB-009 | Legacy unknown | Preserved in Neon, excluded from search |
| DB-010 | Atomic multi-hop write | All rows or none |
| RT-001 | Join rejection | Non-collaborator socket join rejected |
| RT-002 | Presence | Two collaborators visible |
| RT-003 | Cursor relay | Coordinates relayed |
| RT-004 | Post-commit event | `person.created` after REST commit with actor |
| RT-005 | Room scoping | Events not leaked across trees |
| RT-006 | Removal | Removed collaborator force-leaves |
| RT-007 | No socket writes | Fabricated write event does not mutate Neon |

## Phase 10 — Admin

| ID | Case | Expected |
|---|---|---|
| ADMIN-001 | Bootstrap login | Main admin role verified |
| ADMIN-002 | RBAC | Normal user 403; anonymous 401 |
| ADMIN-003 | Create admin | Hashed password, no plaintext echo |
| ADMIN-004 | Permissions | Update persists and audited |
| ADMIN-005 | Suspend | Token rejected as suspended |
| ADMIN-006 | Delete admin | Listing updated and audited |
| ADMIN-007 | Stats | Numeric counters returned |
| ADMIN-008 | Users | No credential fields exposed |
| ADMIN-009 | Activity logs | Audit entries present |
| ADMIN-010 | Settings | Get/update/audit |
| ADMIN-011 | Cross-tree listings | Admin can list trees/people/relationships |
| ADMIN-012 | Announcements | Create/list/audit |
| ADMIN-013 | Backups | Create/list/archive; user denied |
| ADMIN-014 | Ownership transfer | Neon owner changed; audited |
| ADMIN-015 | Histories | Import/export history recorded |
| ADMIN-016 | Main-admin protection on admin creation | 403; role/password/status unchanged |
| ADMIN-017 | Existing admin re-promotion | 409; no password reset |
| ADMIN-018 | Ordinary-account promotion | Password rejected, unchanged hash, no returned temporary password |
| ADMIN-019 | Main-admin protection on permissions route | 403 even when acting on self |
| ADMIN-020 | Self-suspension guard | 400; account stays active |
| ADMIN-021 | Ownership transfer authorization | Non-admin 403; admin writes real Neon owner |
| ADMIN-022 | Same-owner transfer | 400; owner unchanged |
| ADMIN-023 | Backup tree scoping | 404 for missing tree; 403 for non-admin; no extra backup rows |
| ADMIN-024 | Backup unsupported keys | 400; no silent ignore or backup row |

## Phase 11 — Sharing and permissions

| ID | Case | Expected |
|---|---|---|
| SHARE-001 | Invite create | 201, `inviteUrl`, raw token never stored |
| SHARE-002 | Invite preview | Works without auth |
| SHARE-003 | Accept | Permissions created in one transaction |
| SHARE-004 | Viewer | Read-only; cannot create/download |
| SHARE-005 | Editor | Can edit; cannot privileged actions |
| SHARE-006 | Co-owner | Can edit and invite |
| SHARE-007 | Revoke | Token no longer usable |
| SHARE-008 | Role update | Permissions changed |
| SHARE-009 | Collaborator removal | Access revoked |
| SHARE-010 | Public share | Anonymous read-only endpoints work |
| SHARE-011 | Public write rejection | POST to public route rejected |
| SHARE-012 | Cross-tree guard | Exact “not linked” 403 message |
| SHARE-013 | Tree links | Link enables cross-tree search |
| SHARE-014 | Tree grants | `tree.download/upload/publish/invite.manage` enforced |
| SHARE-015 | Invite expiry | Expired invite rejected or documented unsupported |
| SHARE-016 | Repeated invite revocation | 409 with no second audit write |
| SHARE-017 | Repeated collaborator removal | 404 with no second audit write |
| SHARE-018 | Repeated tree-link deletion | 404 with no second audit write |

## Phase 12 — Import/export

| ID | Case | Expected |
|---|---|---|
| IO-001 | KINMAP export | v1 payload with people/relationships |
| IO-002 | Credential-free export | No passwordHash/token fields |
| IO-003 | JSON export | 200 with JSON |
| IO-004 | PNG export | 200 image bytes |
| IO-005 | Public PDF export | 200 PDF bytes via slug |
| IO-006 | Import preview | Validates without creating tree |
| IO-007 | Import commit | Authoritative Neon tree created |
| IO-008 | Independent imports | Distinct tree/person IDs |
| IO-009 | Malformed payload | 400, no tree created |
| IO-010 | Photo URLs | Inline base64 rejected |
| IO-011 | Import history | `sourceTreeId` recorded |
| IO-012 | Client export utils | No runtime exception or documented not-implemented |
| IO-013 | Import markup sanitization | HTML/script markup removed from names before Neon persistence |

## Phase 13 — Storage and FCM

| ID | Case | Expected |
|---|---|---|
| STORAGE-001 | Health honesty | Firebase state reported as disabled locally |
| STORAGE-002 | Invalid image | 400 before Storage check |
| STORAGE-003 | Profile photo | Honest 501 when disabled; avatar unchanged |
| STORAGE-004 | Member photo | Honest 501 when disabled; no audit row |
| STORAGE-005 | FCM token | Registration succeeds |
| STORAGE-006 | No device token | Notification skipped |
| STORAGE-007 | FCM disabled | Failed delivery; never `status=sent` |
| STORAGE-008 | Hosted Firebase | `SKIP` without hosted credentials |

## Phase 14 — Security

| ID | Case | Expected |
|---|---|---|
| SEC-001 | CORS | Unexpected origin rejected or allowed origin reflected |
| SEC-002 | JWT secret | Production fails closed without secret |
| SEC-003 | SQL injection | Parameterized; no DB mutation |
| SEC-004 | XSS | Script payloads escaped/sanitized |
| SEC-005 | Rate limiter | Override behavior verified or safely skipped |
| SEC-006 | Upload cap | >10 MB rejected |
| SEC-007 | Secret exposure | No credentials in responses/exports |
| SEC-008 | Upload validation | Path traversal/invalid MIME rejected |
| SEC-009 | Token rejection | Expired/revoked tokens rejected |
| SEC-010 | Suspended user | Protected routes rejected |
| SEC-011 | Privilege escalation | Body role/admin fields ignored |
| SEC-012 | Invite token hashing | Raw token absent from Neon |
| SEC-013 | Repeated tree-link deletion | 404 with no realtime/audit side effect |
| SEC-014 | Repeated invite revocation | 409 with no realtime/audit side effect |
| SEC-015 | Repeated collaborator removal | 404 with no realtime/audit/notification side effect |

## Phase 15 — Performance

| ID | Case | Expected/target |
|---|---|---|
| PERF-001 | Health latency | p95 < 500 ms over 20 calls |
| PERF-002 | 500-person import | Completes; actual duration recorded |
| PERF-003 | 500-person list | < 1000 ms |
| PERF-004 | Analysis on large chain | < 2000 ms or honest slow result |
| PERF-005 | 20 concurrent health calls | All succeed, no 429 |
| PERF-006 | Production build | Exit 0; chunk-size advisory recorded |
| PERF-007 | Oversized upload | Rejected within 5 s |

## Phase 16 — Frontend/browser

| ID | Case | Expected |
|---|---|---|
| UI-001 | Landing page | Headline/CTA; no fake demo credential |
| UI-002 | Register | Validation + real API success |
| UI-003 | Login | Wrong password error; correct login works |
| UI-004 | Dashboard | Real tree list/empty state |
| UI-005 | Trees page | Create/rename/delete work |
| UI-006 | Tree editor | Canvas/toolbar/nodes render without page errors |
| UI-007 | Add person | New person visible after refresh |
| UI-008 | AddRelationshipModal | 29 grouped keys; search filters; opened via Add Family Member after root hydration |
| UI-009 | Explicit birth order | UI/API records elder/younger via Add Family Member |
| UI-010 | Route legend | Red paternal, blue maternal |
| UI-011 | Analysis result | English/Tamil/Tanglish explanation (CSS uppercase labels matched case-insensitively) |
| UI-012 | Connection search | Cross-tree “not linked” error |
| UI-013 | Settings | Language/theme persist on isolated account; real PUT awaited |
| UI-014 | Share dialog | Invite URL and real `/public/<slug>` displayed |
| UI-015 | Import dialog | Bad file errors; valid file imports with real POST awaited |
| UI-016 | Export menu | Download events without page errors |
| UI-017 | Admin page | Hidden for user, visible for isolated admin after lazy route renders |
| UI-018 | Responsive | Mobile nav (`My Trees`); no horizontal overflow |
| UI-019 | Accessibility | Accessible names on primary controls |
| UI-020 | States | Real delayed loading skeleton, empty state and invalid-tree redirect |
| UI-021 | No dead buttons | Tested buttons navigate/open/call API; duplicate `Zoom In` scoped |
| UI-022 | Two-session realtime | Presence + REST event in second session |
| UI-023 | Password-change form | Real `POST /auth/password`, honest success, old password rejected |

## Phase 17 — Final journey

| ID | Case | Expected |
|---|---|---|
| E2E-001 | Full user journey | Register→tree→family→analysis→share→export→import→delete all succeed |
| E2E-002 | Two-session journey | Editor sees owner’s commit; third session receives no leak |
| E2E-003 | Content guard | `npm run verify:content` exits 0 |
| E2E-004 | Clean output | No `FAIL`, `❌`, or `429` in final phase output |

## Phase 18 — Reports

| ID | Case | Expected |
|---|---|---|
| REPORT-001 | Nine required reports exist | `PROJECT_TEST_AUDIT.md`, `TEST_CASES.md`, `TEST_RESULTS.md`, `FAILED_TESTS.md`, `BUG_FIX_REPORT.md`, `DATABASE_VALIDATION.md`, `SECURITY_TEST_REPORT.md`, `PERFORMANCE_REPORT.md`, `PRODUCTION_READINESS.md` |
| REPORT-002 | Evidence completeness | Every report includes test IDs, expected/actual, status, evidence, files, fix, and retest where applicable |
| REPORT-003 | Skips honest | Skips/not-implemented counts are never presented as passes |

## Phase 19 — Fix and retest

| ID | Case | Expected |
|---|---|---|
| RETEST-001 | Failed IDs fixed | Source change recorded with file paths |
| RETEST-002 | Exact failed IDs rerun | Same IDs return PASS |
| RETEST-003 | Regression suite | `npm run verify` passes after fixes |

## Phase 20 — Final verification

| ID | Case | Expected |
|---|---|---|
| FINAL-001 | Full verify chain | `npm run verify` exits 0 |
| FINAL-002 | Clean output | No `FAIL`, `❌`, or `429` in final output |
| FINAL-003 | Git state | No commit is made unless explicitly requested; this catalog was written while changes were uncommitted |
| FINAL-004 | Production gate | Hosted credentials/services still required; no false readiness claim |
