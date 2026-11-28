# KinMap implementation report

This report maps completed work to concrete files, endpoints, storage objects, tests and observed results. It accompanies [`PROJECT_AUDIT.md`](PROJECT_AUDIT.md). “Local verified” means the command ran against local Postgres/Mongo/Turso and the API with Firebase disabled. “Credential-gated” means implementation exists but hosted credentials are required for real verification. All changes were committed after the final verification run.

## 1. Authoritative database and migrations

| Item | Detail |
|---|---|
| Feature | Neon PostgreSQL as single source of truth; checksum-ledger migrations; idempotent projection worker |
| Files | `backend/db/neon.js`, `backend/db/migrations/001_initial.sql`–`006_legacy_table_documentation.sql`, `backend/repositories/NeonRepository.js`, `backend/services/syncWorker.js`, `backend/db/turso.js`, `backend/stores/MongoStore.js`, `backend/middleware/rateLimits.js` |
| Endpoint | `/api/health`; admin `GET /api/admin/sync/failures`, `POST /api/admin/sync/requeue` |
| Tables/collections | Neon: `schema_migrations`, `sync_outbox`, `sync_status`, all authoritative tables; Mongo: `tree_snapshots`, `graph_documents`, `import_staging`, `relationship_cache`, `aggregate_events`; Turso: `archived_snapshots`, `backup_metadata`, `fallback_datasets` |
| Test | `npm test`, `npm run smoke`, `npm run verify:projections`; recursive `node --check` |
| Actual result | Local tests passed after final hardening; migrations 001–006 apply cleanly (006 is documentation-only). Outbox events settle and Mongo/Turso projections were observed. Link removal enqueues `tree.unlinked` atomically; worker startup requeues every orphaned `processing` event instead of waiting 10 minutes. |

## 2. Authentication and session security

| Item | Detail |
|---|---|
| Feature | JWT auth, production secret fail-closed, logout revocation, Firebase Google verification, FCM token normalization |
| Files | `backend/middleware/auth.js`, `backend/middleware/jwtSecret.js`, `backend/middleware/rateLimits.js`, `backend/controllers/authController.js`, `backend/routes/auth.js`, `backend/services/firebase.js`, `backend/db/migrations/005_security.sql`, `frontend/src/store/authStore.js`, `frontend/src/services/api.js` |
| Endpoint | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/firebase`, `GET/PUT /api/auth/me`, `PUT /api/auth/settings`, `POST /api/auth/password`, `POST /api/auth/fcm-token`, `POST /api/auth/logout` |
| Tables/collections | `users`, `user_profiles`, `device_tokens`, `revoked_tokens`, `activity_logs` |
| Test | `npm run smoke`, `npm run verify:features` (missing/invalid/suspended token and Firebase-unconfigured assertions included) |
| Actual result | Local email/password flows and FCM-token registration passed. Google login and real FCM delivery are credential-gated. Logout writes a revocation row, subsequent REST use of the same JWT returns `This session has been signed out`, Socket.io handshake rejects it, and matching live sockets are disconnected. Failed auth is throttled at 20/15 min. |

## 3. Photos and Firebase Storage

| Item | Detail |
|---|---|
| Feature | Validated base64 upload → Firebase Storage; no inline base64 persisted; old object cleanup; honest `501` when Storage disabled |
| Files | `backend/utils/imageUpload.js`, `backend/controllers/authController.js`, `backend/controllers/memberController.js`, `backend/routes/members.js`, `frontend/src/components/PersonModal.jsx`, `frontend/src/pages/Settings.jsx`, `frontend/src/services/firebase.js` |
| Endpoint | `POST /api/auth/photo`, `POST /api/members/photo`, `POST /api/members/:id/photo`, `DELETE /api/members/:id/photo` |
| Tables/collections | Neon `people.photo_url`, `user_profiles.avatar_url`, `activity_logs`; Firebase Storage objects under KinMap folders |
| Test | `npm run verify:features` (invalid MIME, sub-16-byte, >5 MB and Storage-disabled `501` assertions for all photo routes) |
| Actual result | Validation helper rejects non-images, wrong magic bytes, too-small and oversized payloads locally. Generic create/update/import paths now reject inline base64 with `400` and accept only absolute HTTP(S) URLs. Real Storage writes are credential-gated. |

## 4. Notifications

| Item | Detail |
|---|---|
| Feature | Real push fan-out with delivery ledger; no fake success |
| Files | `backend/services/notifications.js`, `backend/controllers/memberController.js`, `backend/controllers/treeController.js`, `backend/controllers/relationshipController.js`, `backend/controllers/invitationController.js`, `backend/controllers/adminController.js` |
| Endpoint | Emitted after `POST /api/members`, `PUT/DELETE /api/members/:id`, photo routes, `POST /api/relationships`, `DELETE /api/relationships/:id`, sharing/import, collaborator and invite routes, `POST /api/admin/announcements` |
| Tables/collections | `notification_deliveries`, `device_tokens`, `announcements` |
| Test | `npm run verify:features` (`skipped`/`failed` delivery assertions with Firebase disabled) |
| Actual result | Delivery rows are written with real `sent`/`skipped`/`failed` status; Firebase-unconfigured push is never reported as sent. |

## 5. Trees, people, relationships and permissions

| Item | Detail |
|---|---|
| Feature | Tree CRUD, sharing, tokenized invites, tree-scoped grants, explicit tree links, people CRUD with explicit parent reuse, duplicate prevention, typed relationship CRUD; legacy unknown rows are preserved but never auto-created |
| Files | `backend/routes/trees.js`, `backend/routes/members.js`, `backend/routes/relationships.js`, `backend/routes/invites.js`, `backend/controllers/treeController.js`, `backend/controllers/memberController.js`, `backend/controllers/relationshipController.js`, `backend/controllers/invitationController.js`, `backend/controllers/treeLinkController.js`, `backend/utils/access.js`, `frontend/src/pages/TreeEditor.jsx`, `frontend/src/components/*Dialog.jsx` |
| Endpoint | `/api/trees`, `/api/trees/:id`, `/api/trees/share/:id`, `/api/trees/:id/links`, `/api/members`, `/api/members/:id`, `/api/relationships`, `/api/invites/*` |
| Tables/collections | `family_trees`, `people`, `relationships`, `tree_permissions`, `tree_invitations`, `tree_links`, `public_shares`, `activity_logs` |
| Test | `npm run smoke`, `npm run verify:realtime`, `npm run verify:features` (duplicate `409`, alias fields, autosave and parent-reuse ID assertions included) |
| Actual result | Local smoke/realtime/features pass after final hardening. Duplicate person and null-`parentRole` relationship prevention return `409` without phantom outbox events. Frontend gating matches backend grants: read-only users cannot drag, connect, delete or see “Autosave on”. |

## 5A. Explicit family relationship builder

| Item | Detail |
|---|---|
| Feature | Removed automatic Unknown Father/Mother creation; added explicit Father, Mother, Husband, Wife, Grandfather and Grandmother selection with four-sided grandparent lineage, existing-person reuse, new-person creation, duplicate prevention, one-spouse-per-person rule and confirmation |
| Files | `backend/controllers/memberController.js`, `backend/controllers/relationshipController.js`, `backend/routes/relationships.js`, `backend/repositories/NeonRepository.js`, `backend/utils/personInput.js`, `backend/seed.js`, `frontend/src/components/AddRelationshipModal.jsx`, `frontend/src/components/PersonModal.jsx`, `frontend/src/components/TreeToolbar.jsx`, `frontend/src/pages/TreeEditor.jsx`, `frontend/src/utils/treeTemplates.js`, `scripts/verify-family-relationships.mjs`, `scripts/smoke-test.mjs`, `scripts/verify-features.mjs`, `scripts/verify-realtime.mjs`, `package.json`, `API_DOCUMENTATION.md`, `DATABASE_SCHEMA.md`, `docs/KINMAP_CONTRACT.md`, `PROJECT_AUDIT.md` |
| Endpoint | `POST /api/relationships/add-family`; `POST /api/members` no longer accepts `createParents` behaviour or creates `isUnknown:true` rows |
| Tables/collections | Neon `people`, `relationships`, `family_trees`, `sync_outbox`, `sync_status`; Mongo/Turso projections rebuilt from the committed graph |
| Test | `npm run verify:family` (live API + Neon), `npm run smoke`, `node scripts/check-backend-syntax.mjs`, `npm --prefix frontend run lint`, `npm run build` |
| Actual result | Live `npm run verify:family` passed all 49 checks against the API and Neon: root creation produced zero placeholders; father/mother links were typed paternal/maternal; husband and wife were marriage-only edges; all four grandparent sides saved through explicit intermediate parents; an existing person was reused as a spouse without a duplicate row; duplicate people, missing intermediates and a second marriage returned `409` with no orphan people; refreshed API and Neon both showed 11 people and 11 relationships with zero unknown rows; paternal `#EF4444` and maternal `#3B82F6` routes recalculated. Frontend lint and production build also passed. |

## 5B. Extended explicit family relationships

| Item | Detail |
|---|---|
| Feature | Added every requested extended option to the explicit builder: children, siblings, three uncle and three aunt variants, four nephew/niece variants and all eight named cousin variants. All optional intermediates are selected, named or recorded-reused; nothing is inferred or auto-created as Unknown. |
| Files | `backend/utils/explicitRelationshipPlan.js`, `backend/controllers/relationshipController.js`, `backend/routes/relationships.js`, `backend/repositories/NeonRepository.js`, `backend/utils/relationshipEngine.js`, `backend/utils/kinshipDictionary.js`, `backend/controllers/dictionaryController.js`, `backend/server.js`, `frontend/src/components/AddRelationshipModal.jsx`, `frontend/src/pages/TreeEditor.jsx`, `scripts/verify-extended-family-relationships.mjs`, `scripts/test-relationship-engine.mjs`, `package.json`, `DATABASE_SCHEMA.md` |
| Supported keys | 29 shared keys: `root`; direct `father`, `mother`, `husband`, `wife`; grandparents `grandfather`, `grandmother`; children `son`, `daughter`; siblings `brother`, `sister`; uncles `fathersElderBrother`, `fathersYoungerBrother`, `mothersBrother`; aunts `fathersSister`, `mothersElderSister`, `mothersYoungerSister`; nephew/niece `brothersSon`, `brothersDaughter`, `sistersSon`, `sistersDaughter`; cousins `fathersBrothersSon`, `fathersBrothersDaughter`, `fathersSistersSon`, `fathersSistersDaughter`, `mothersBrothersSon`, `mothersBrothersDaughter`, `mothersSistersSon`, `mothersSistersDaughter`. Route validation, controller planning and repository writes all use this contract; the modal exposes the same grouped buttons. |
| Storage | Sparse `anchor:0`, `anchor:1`, … slots keep intermediate positions stable. Typed parent edges (`father`/`mother`/`parent`/`grandfather`/`grandmother`, normally parent→child) carry `parent_role` and `lineage`; siblings and spouses are real sibling/marriage edges. Uncle, aunt, nephew, niece and cousin options save only that underlying lineage — no direct shortcut rows. All people and edges are written in one atomic Neon transaction with duplicate, one-spouse, gender and parent-child cycle checks; any failure rolls back the whole set before outbox events are emitted. |
| Endpoint | `POST /api/relationships/add-family` with `relation`, `relationSide`, `relationAge`, `anchors[]` and `person`/`rootPerson`; `GET /api/public/dictionary` for the configurable terms |
| Frontend | `AddRelationshipModal` shows grouped buttons, name/Instagram search for the subject, each relative and each anchor, select-existing or create-new modes, an optional elder/younger choice where applicable, and an explicit confirmation checkbox before saving. The grandparent side buttons cover all four combinations; choosing “Father's Mother” now keeps `relationSide: 'father'` and writes paternal (red) lineage. `TreeEditor` merges any number of returned `createdPeople` (plus the relative) and `relationships` by ID, then clears the analysis, analysis pair and filters so stale terminology/routes cannot persist. |
| Dictionary | `kinshipDictionary.js` defines `mothersElderSister`, `mothersYoungerSister`, all four brother's/sister's son/daughter keys and all eight named cousin keys. `dictionaryController.ensureSeeded()` backfills only missing `language_terms` rows as approved without overwriting admin edits; `server.start()` calls it after migrations (non-fatal warning on failure). Read routes never write. |
| Test | `npm run verify:extended-family` (live API + Neon, included in `npm run verify`), `npm test` / `node scripts/test-relationship-engine.mjs`, `npm run smoke`, frontend lint and build |
| Actual result | Live verification passed all checks in the latest run: every son/daughter, sibling, uncle, aunt, nephew/niece and cousin button created real typed links only, with directional terminology, Tamil/Tanglish terms and correct red/blue lineage; missing required intermediates and parent-child cycles returned `409` with rollback and no orphan people or unknown placeholders; refreshed API and direct Neon rows agreed and the dictionary exposed the named cousin keys. Frontend lint and production build passed. |

## 6. Relationship engine

| Item | Detail |
|---|---|
| Feature | Cycle-safe BFS, all shortest routes, paternal/maternal/unclassified classification, bilingual/trilingual terminology, directional elder/younger and named cousin branches, honest no-path result |
| Files | `backend/utils/relationshipEngine.js`, `backend/utils/kinshipDictionary.js`, `backend/controllers/relationshipController.js`, `frontend/src/utils/relationshipEngine.js`, `frontend/src/components/RelationshipResult.jsx`, `frontend/src/components/RouteComparison.jsx`, `frontend/src/utils/routeColors.js` |
| Endpoint | `GET /api/relationships/find`, `/shortest-path`, `/alternatives`, `GET /api/public/trees/:slug/analyze` |
| Tables/collections | Neon `people`, `relationships`, `relationship_calculation_history`; Mongo `relationship_cache` (display only) |
| Test | `npm test` (backend tests plus `scripts/test-relationship-engine.mjs`), `npm run smoke`, `npm run verify:extended-family` |
| Actual result | Local engine and analysis routes passed; lineage comes only from typed edges, and a sibling hop fixes the family branch before later parent edges are read. Both paternal and maternal routes are retained with paternal primary; paternal `#EF4444`, maternal `#3B82F6`, other `#A78BFA` preserved. Engine tests cover reversible elder/younger terms and all named cousin branches. |

## 7. Import/export and sharing

| Item | Detail |
|---|---|
| Feature | Independent imports, sanitized settings/credentials, JSON/Kinmap/PDF/PNG exports, public/unlisted/private shares with expiry, QR and social links |
| Files | `backend/controllers/treeController.js`, `backend/controllers/exportController.js`, `backend/controllers/publicController.js`, `backend/middleware/multipartImport.js`, `backend/middleware/rateLimits.js`, `backend/utils/exporter.js`, `frontend/src/components/ImportDialog.jsx`, `frontend/src/components/ExportMenu.jsx`, `frontend/src/components/ShareDialog.jsx`, `frontend/src/pages/PublicTree.jsx`, `frontend/src/utils/exportUtils.js` |
| Endpoint | `POST /api/trees/import[/preview]`, `GET /api/trees/:id/export?format=...`, `/export/pdf`, `/export/png`, `/api/public/trees/:slug/*` |
| Tables/collections | `family_trees.source_tree_id`, `public_shares`, `import_history`, `export_history` |
| Test | `npm run smoke`, `npm run verify:features` (double-import/source-immutability/credential-strip and expiry assertions included) |
| Actual result | Local exports/import preview/public reads passed. Imports accept either JSON or a bounded 10 MB `.json`/`.kinmap` multipart upload (400/413 on invalid/oversize files) and are throttled at 30/15 min. Imports always mint new IDs and no longer inherit sharing flags; expired slugs now rejected. |

## 8. Admin platform

| Item | Detail |
|---|---|
| Feature | Admin RBAC, audit logs, dictionary moderation with startup backfill of missing keys, global stats, settings, ownership transfer, announcements, backup jobs, archive reads, projection failure requeue |
| Files | `backend/routes/admin.js`, `backend/controllers/adminController.js`, `backend/controllers/dictionaryController.js`, `backend/repositories/NeonRepository.js`, `backend/db/turso.js`, `frontend/src/pages/Admin.jsx`, `frontend/src/components/AdminGuard.jsx` |
| Endpoint | All `GET/POST/PUT/DELETE /api/admin/*` routes listed in `API_DOCUMENTATION.md` |
| Tables/collections | `admins`, `admin_permissions`, `activity_logs`, `app_settings`, `language_terms`, `announcements`, `backup_jobs`, `notification_deliveries`, `sync_outbox`, `sync_status`, Turso `backup_metadata`/`fallback_datasets` |
| Test | `npm run verify:features` (announcement/backup/settings/audit/negative-authorization assertions included) |
| Actual result | Admin CRUD, dictionary approval, settings, announcements, backups, archive reads and negative-authorization checks pass locally. `ensureSeeded()` fills newly added Tamil/Tanglish keys at startup without overwriting admin edits. Sync-failure requeue, announcement/backup/settings routes are validated and audited. |

## 9. Realtime collaboration

| Item | Detail |
|---|---|
| Feature | Socket.io room authorization, presence, cursor relay, post-commit change notifications, collaborator removal force-leave |
| Files | `backend/services/realtime.js`, `backend/services/syncWorker.js`, `backend/middleware/auth.js`, `frontend/src/services/socket.js`, `frontend/src/pages/TreeEditor.jsx` |
| Endpoint | `/socket.io` events `tree:join`, `tree:leave`, `tree:presence`, `cursor:move`, `tree:changed`, `user:event` |
| Tables/collections | Authorization reads `users`, `family_trees`, `tree_permissions`, `tree_invitations`; no Socket.io writes |
| Test | `npm run verify:realtime` |
| Actual result | Local verification passed: unauthorized join rejected, presence/cursor/change events relayed, collaborator removal handled. Revoked JWTs are now rejected at handshake and matching sockets disconnected on logout. |

## 10. Frontend honesty, accessibility and branding

| Item | Detail |
|---|---|
| Feature | Removed demo credentials/stats/testimonials; API-authoritative settings; honest clipboard/export/failure messages; permission gating; read-only public sharing; blue branding retained |
| Files | `frontend/src/pages/Landing.jsx`, `Login.jsx`, `Register.jsx`, `Dashboard.jsx`, `Trees.jsx`, `TreeEditor.jsx`, `Settings.jsx`, `Admin.jsx`, `PublicTree.jsx`, `frontend/src/components/*`, `frontend/src/store/authStore.js`, `frontend/src/i18n/dictionaries.js`, `frontend/src/index.css` |
| Endpoint | Consumes REST/Socket.io endpoints above; no fake local save path |
| Tables/collections | None directly |
| Test | `npm --prefix frontend run lint`, `npm --prefix frontend run build`, `npm run verify:content`, i18n key scan (608 keys, 0 unused) |
| Actual result | Lint passes with no warnings; production build succeeds. Shared `?a=&b=` links now prefill both pickers; `Ctrl/⌘+K` focuses connection search; template replacement requires explicit confirmation; sessions panel describes only this browser; appearance cards are labelled preview-only; footer links resolve to real docs/issues; read-only public PNG is labelled “PNG of current view”. |

## 11. Documentation, environment and deployment

| Item | Detail |
|---|---|
| Feature | Required root docs and complete environment template; corrected deploy config; CI coverage extension |
| Files | `PROJECT_AUDIT.md`, `IMPLEMENTATION_REPORT.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md`, `PRODUCTION_SETUP.md`, `.env.example`, `README.md`, `docs/DEPLOYMENT.md`, `netlify.toml`, `render.yaml`, `package.json`, `.github/workflows/ci.yml`, `scripts/*` |
| Endpoint | Documentation only, plus CI verification scripts |
| Tables/collections | None |
| Test | YAML parse, `npm run check`, `npm run verify` (now includes `npm run verify:extended-family`), CI workflow with build-artifact assertions |
| Actual result | Docs created; Netlify publish corrected to `dist`; Render uses `npm ci`; root `check` now syntax-checks all 44 backend files and builds the frontend; `verify` chains content guards, tests, smoke, explicit-family verification, extended-family verification, projections, realtime, features and build. Final local results recorded in `PROJECT_AUDIT.md`. |

## 12. Final local verification

| Command | Actual result |
|---|---|
| `node scripts/check-backend-syntax.mjs` | PASS — `node --check` on all 44 backend `.js` files. |
| `npm --prefix frontend run lint` | Exit 0; no ESLint errors or warnings. |
| `npm test` | Backend and relationship-engine checks pass; engine checks cover directional elder/younger siblings and all named cousin branches. |
| `npm run verify:content` | 5 checks pass; 8 illustrative lines are explicitly allow-listed; no demo credentials or verification accounts in `frontend/src`. |
| `npm run smoke` | All health, auth, CRUD, search, relationship, share, invite, import/export and permission checks pass; no member creation produces unknown parents. |
| `npm run verify:family` | 49 live checks pass against the API and Neon: explicit root/father/mother/husband/wife/all four grandparent sides, existing-person reuse, duplicate/missing-intermediate/second-spouse `409`s with rollback, refresh persistence and red/blue route recalculation. |
| `npm run verify:extended-family` | Passed all checks in the latest run against the live API and Neon: every child/sibling/uncle/aunt/nephew/niece/cousin button, derived terminology, no shortcut rows or unknown placeholders, rollback and cycle `409`s, refresh persistence, direct Neon rows and dictionary keys. |
| `npm run verify:projections` | 11 checks pass; Neon-derived Mongo/Turso projections observed; outbox settles. Fresh orphaned `processing` events are requeued at worker startup. |
| `npm run verify:realtime` | 8 checks pass; unauthorized join rejected, presence/cursor/change events scoped to the tree, removed collaborator force-leaves. |
| `npm run verify:features` | All checks pass, including auth honesty, photo validation/honest `501`, duplicate `409`, both relationship field aliases, notification ledger, independent imports, admin announcements/backups, settings/audit and cross-tree link errors. |
| `npm run verify` | Full chain runs in order: content guard → tests → smoke → explicit-family verification → extended-family verification → projections → realtime → features → production build. The latest run passed all checks; build output includes `dist/index.html` and hashed JS/CSS assets. |
| API startup | Migrations 001–006 current; health reports Neon/Mongo/Turso/realtime connected and Firebase disabled. |

The only build notice is the existing Vite chunk-size advisory; no warning is suppressed and no test is skipped.

## 13. Known limitations not hidden

- Hosted Neon, Firebase Auth/Storage/FCM, MongoDB Atlas and Turso cannot be verified here without real credentials.
- The local Firebase service-account JSON and stale Turso token in gitignored files must be rotated if exposed.
- `backend/package.json` has no `npm run lint`; recursive `node --check` is used and disclosed.
- Vite build emits chunk-size warnings; no build failure is suppressed.
- Frontend has no component test runner; verification is lint/build plus live API scripts. This gap is documented rather than claimed as coverage.
- Existing legacy inline-base64 photo values are not retroactively cleaned by migration; new writes are rejected, but operators should audit old rows.
- Rate limits key on client IP; production global limit is 300/15m, development defaults to 2000/15m for repeatable verification, and `GENERAL_RATE_LIMIT` overrides both. Proxy trust must be configured correctly in hosted environments.
- Dev-only demo/admin seed defaults remain in `backend/seed.js` for local verification; production seeding ignores them.
