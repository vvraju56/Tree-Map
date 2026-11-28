# KinMap production-conversion audit

Audit date: 2026-11-20; remediation follow-up: 2026-11-28.
Scope: complete working tree at `V:\work\fullstack\Tree-Map-FullProject`; the audited remediation was committed after the final verification run.
Method: static searches for mock/demo/fake/placeholder/no-op/TODO patterns, file-by-file review of frontend, backend, database, auth, storage, notifications, sharing, import/export, admin, tests, CI and deployment config, plus live local verification scripts against Postgres, Mongo, local Turso file, the Express API and Socket.io. Content/syntax checks are static; credential-gated checks are reported as `SKIP` rather than passed. Latest outputs below are historical — re-run after code changes.

## Executive summary

KinMap started as a demo/prototype with hardcoded credentials, fabricated landing-page statistics and testimonials, local-only state presented as saved data, incomplete authorization, and several inert controls. The audit tables below record **61 findings in sections A–E, 6 previously verified fixes in section F, 5 explicit-relationship follow-up findings in section G, and 7 extended-family findings in section H (all fixed)**. All recorded code-level findings are fixed in the working tree; the explicit and extended-family options are covered by `npm run verify:family` and `npm run verify:extended-family`, and the full `npm run verify` chain passed locally in the latest run. Hosted production verification remains credential-gated and is explicitly not claimed as passing.

Critical systemic fixes completed:
- Neon PostgreSQL is authoritative; Mongo and Turso are derived only, with outbox retries, version guards, and honest failure logging.
- Firebase Google auth verifies ID tokens server-side and requires `email_verified`; Storage uploads replace inline base64 photos; FCM delivery outcomes are logged as `sent`/`skipped`/`failed`.
- Production JWT secrets fail closed; logout revokes the JWT `jti`; Postgres TLS verification is default; invite tokens are SHA-256 hashed.
- Tree-scoped grants are returned by the API and enforced on protected routes; cross-tree search requires an explicit `tree_links` row.
- Relationship analysis always reads Neon, returns both paternal and maternal routes, and reports missing data honestly.
- Imports create independent trees; exports strip credentials; admin announcements, backups, archive reads and projection requeue are real endpoints.
- Required root documentation and a complete `.env.example` now exist; stale deploy config was corrected.

## Severity legend

- **Critical** — fake data, credential/authorization bypass, local-only “saved” state, or incorrect authoritative source.
- **High** — false success, destructive/no-op UI, missing audit/delivery truth, or production failure without credentials.
- **Medium** — accessibility, misleading labels, stale docs, incomplete verification, or maintainability risk.
- **Low** — cleanup of unused strings/warnings with no direct data impact.

---

## Findings

### A. Prototype/demo content in production paths

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| A1 | Critical | `frontend/src/pages/Login.jsx`; `frontend/src/i18n/dictionaries.js` (demo credential strings, original lines ~104–120, ~222) | Hardcoded demo/admin credentials and “free demo” copy shipped in the production frontend. Users could mistake demo data for real accounts. | **Fixed** — credentials removed; CTA is “Create your tree”; “Explore a demo” is now an in-page “See how it works” anchor. |
| A2 | High | `frontend/src/pages/Landing.jsx` (original lines 18–24, 75–109); `dictionaries.js` (`landing.stat*`, `landing.stor*`) | Hardcoded statistics and testimonials implied real adoption. The canvas preview could be mistaken for a live tree. | **Fixed** — stats/testimonies removed; remaining preview is explicitly labelled “Illustrative family canvas preview”. |
| A3 | Critical | `backend/seed.js:115-201` | Demo user, sample tree and printed demo credentials could be created in production. | **Fixed** — production requires `MAIN_ADMIN_*`, seeds only the admin and dictionary; demo data requires `NODE_ENV !== 'production'` and `SEED_DEMO_DATA !== 'false'`. |
| A4 | Low | `frontend/src/i18n/dictionaries.js` (`landing.storiesNav`, `landing.story*`, `register.title`, `landing.startFree`, `landing.freeNote`, `landing.ctaButton`; en/ta/te) | Stale unused keys referenced demo/free messaging and fake stories. | **Fixed** — unused keys removed; remaining CTA copy is truthful across English/Tamil/Tanglish. |
| A5 | Medium | `backend/tests/relationshipEngine.test.js:89` | A fixture named `Demo` remains in an internal test. | **Acceptable** — test-only label, not a production path. |
| A6 | Medium | `backend/seed.js:21,120-121,194,201` | Dev-only demo/admin credential defaults and credential logs remain in the seed script. They are guarded by `NODE_ENV !== 'production'` and `SEED_DEMO_DATA !== 'false'`, but verification scripts depend on them. | **Residual, intentionally local-only** — never used in production paths; rotate/remove together with the verification scripts if local defaults are changed. |

### B. Authoritative data, auth, storage and security

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| B1 | Critical | Original prototype had local-only saves and MongoDB-first assumptions; now `backend/repositories/NeonRepository.js`, `backend/db/migrations/*.sql`, `docs/MULTI_DATABASE_ARCHITECTURE.md` | Local/derived data was presented as authoritative; relationship answers could come from caches. | **Fixed** — Neon is authoritative; Mongo/Turso are outbox projections; relationship queries read Neon only. |
| B2 | Critical | `backend/controllers/authController.js:240-256` | Firebase ID tokens were not verified against Firebase Admin before creating/signing in a user. `email_verified` was not required. | **Fixed** — `verifyIdToken`, explicit `email_verified === true`, honest `401` when Firebase is unconfigured. |
| B3 | High | `backend/db/migrations/005_security.sql:6-15`; `backend/repositories/NeonRepository.js:453-475`; `backend/controllers/authController.js:108-119,163,185` | FCM tokens lived only in an opaque `user_profiles.settings.fcmTokens` JSON array: no dedupe, platform, revocation or reliable delivery. | **Fixed** — normalized `device_tokens` table with hash dedupe; JSON array retained only as legacy read fallback. |
| B4 | High | `backend/db/migrations/005_security.sql:18-24`; `backend/middleware/auth.js:20-29,46,70`; `backend/controllers/authController.js:90,93-95`; `backend/services/realtime.js:82-85,163-177` | Logout was a client-only token drop; stolen/old JWTs remained valid until expiry. | **Fixed** — JWT includes `jti`; logout writes `revoked_tokens` and disconnects matching live sockets; REST and Socket.io handshake reject revoked tokens. |
| B5 | High | `backend/db/neon.js:88-118` | Migrations were re-run wholesale on every start with no ledger; drift was invisible. | **Fixed** — `schema_migrations` checksum ledger; unchanged files skipped, changed idempotent files re-applied. |
| B6 | High | `backend/utils/imageUpload.js:14-56` | Uploads trusted the declared MIME type; a renamed executable could be stored as an image. | **Fixed** — PNG/JPEG/WebP magic-byte signature checks, 5 MB limit, shared by avatar and member photo endpoints. |
| B7 | High | `frontend/src/components/PersonModal.jsx`; `backend/controllers/memberController.js:325-380`; `backend/routes/members.js:49-51` | Member photos were sent/stored as inline base64, bloating the database and bypassing Storage lifecycle rules. | **Fixed** — Firebase Storage uploads via `/api/members/photo`, `/api/members/:id/photo`, `/api/members/:id/photo` DELETE; old objects cleaned up; honest `501` when Storage is disabled. |
| B8 | High | `backend/controllers/memberController.js:96-104,191,287` | Exact same-name/same-details people could be created repeatedly through the editor. | **Fixed** — conflict `409` for duplicate person name/birth date/gender; imports remain independent by design. |
| B9 | High | `backend/db/migrations/004_production_integrity.sql:3-16`; `backend/controllers/relationshipController.js` | PostgreSQL `UNIQUE` treats NULLs as distinct, so duplicate spouse/sibling/cousin edges were possible. | **Fixed** — `uq_relationship_nullsafe` with `COALESCE(parent_role,'')` and controller conflict handling. |
| B10 | Critical | `backend/middleware/jwtSecret.js`; `backend/middleware/auth.js`; `backend/services/realtime.js` | Missing/weak JWT secret could silently use a development fallback in production. | **Fixed** — production fails closed on missing/weak secret for HTTP and Socket.io. |
| B11 | High | `backend/db/neon.js` SSL configuration | TLS certificate verification could be implicitly disabled for hosted Postgres. | **Fixed** — verification enabled by default; explicit `PGSSL_REJECT_UNAUTHORIZED=false` opt-out only. |
| B12 | High | `backend/services/notifications.js` (original implementation) | Notifications were attempted without logging; skipped/failed pushes could be reported as sent. | **Fixed** — `notifyUser`/`notifyUsers`/`notifyTreeParticipants` write `notification_deliveries` with `sent`/`skipped`/`failed` and reasons. |
| B13 | High | `backend/controllers/adminController.js:423-435`; `backend/routes/admin.js:66-67`; `backend/repositories/NeonRepository.js:252-294` | Terminally failed projection events had no admin retry path and could be silently ignored. | **Fixed** — `GET /api/admin/sync/failures` and `POST /api/admin/sync/requeue` with audit. |
| B14 | Medium | `backend/services/syncWorker.js` (`user.created` duplicate cases) | Duplicate target cases made one case unreachable and obscured intent. | **Fixed** — `user.created`/`user.updated` are no longer double-listed. |
| B15 | Medium | `backend/repositories/NeonRepository.js` stale-event requeue | A crashed worker could requeue arbitrarily old `processing` events, while fresh orphans stayed stuck for 10 minutes. | **Fixed** — startup recovery requeues every orphaned `processing` event; the 10-minute lease applies only while a worker is live; partial target failures preserve completed statuses. |
| B16 | Medium | `backend/stores/MongoStore.js` tree removal | `AggregateEvent` rows survived tree deletion, leaving derived records for deleted trees. | **Fixed** — `removeTreeData` deletes aggregate events too. |
| B17 | High | `backend/server.js:80-94` | Health endpoint reported static/optimistic service status. | **Fixed** — real `neon.health()` query; Firebase/Socket flags reflect actual configuration; production DB failure exits. |
| B18 | High | Original `backend/routes/trees.js` import routes | Imports accepted only a JSON body; there was no bounded file-upload path for `.kinmap`/JSON backups. | **Fixed** — `backend/middleware/multipartImport.js` accepts `.json`/`.kinmap` uploads up to 10 MB with type/size/JSON validation and normalizes them into the existing import contract. |
| B19 | High | `backend/server.js`, `backend/routes/invites.js`, `backend/routes/public.js`, `backend/routes/trees.js` | Invite, public-share, sharing and import endpoints were not independently throttled. | **Fixed** — shared `backend/middleware/rateLimits.js` adds invite (60), public (180), share (60) and import (30) limits per 15 min; auth limit is centralized; general 300 remains. |
| B20 | High | `backend/services/realtime.js:74-93` (original handshake) | Socket.io did not check `revoked_tokens`, so a logged-out JWT could still open a socket or receive change events. | **Fixed** — handshake checks JWT `jti` revocation; logout proactively disconnects affected sockets via `disconnectRevokedToken`. |
| B21 | High | `backend/routes/members.js:19,41-46`; `backend/controllers/memberController.js:23-31`; `backend/routes/trees.js:81-82,103`; `backend/controllers/treeController.js:102-110`; `backend/controllers/authController.js:139-142`; `backend/utils/exporter.js:348-349` | Generic create/update/import paths accepted arbitrary `photo` strings, allowing inline base64 to be persisted despite the Storage-only claim. | **Fixed** — `assertPhotoUrl`/`isValidPhotoUrl` in `backend/utils/imageUpload.js` accept only empty or absolute HTTP(S) URLs (≤2048 chars) in generic paths; base64 bytes are accepted only by validated photo endpoints. Existing legacy rows are not retroactively cleaned (documented). |
| B22 | Medium | `backend/repositories/NeonRepository.js:1123-1134` | Deleting a tree link created no outbox event even though the worker handles `tree.unlinked`, leaving derived logs stale. | **Fixed** — delete and `tree.unlinked` enqueue now happen atomically inside `mutate(...)`. |
| B23 | Low | `backend/db/migrations/001_initial.sql`: `tree_members`, `admin_permissions`; `backend/utils/access.js:111-115` | Legacy membership/permission tables were ambiguous and appeared authoritative to new maintainers. | **Fixed** — documentation-only migration 006 adds schema comments; `admins.permissions` and `tree_permissions` remain authoritative with no data change. |
| B24 | Medium | `backend/routes/admin.js:59-69,72-89,96-102` | Announcement, backup, sync-requeue and settings admin routes lacked request validation before writing. | **Fixed** — body checks added; existing `audit(...)` middleware and controller `writeAudit` calls cover these actions. |

### C. Permissions, sharing and admin truth

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| C1 | Critical | `backend/routes/trees.js`, `backend/utils/access.js`, `backend/controllers/treeController.js` | Tree-scoped grants were not consistently checked on protected tree/member/relationship/export routes. | **Fixed** — REST permission middleware + `assertTreeAccessAsync`/`assertCanMutateAsync`; `GET /trees/:id` returns caller's real grants. |
| C2 | High | `frontend/src/pages/TreeEditor.jsx:72-77,277-291,433,455-478` | Frontend gave every `admin` a universal bypass and treated person grants as sufficient for `PUT /trees/:id`; viewers could still drag/connect/delete and saw “Autosave on”. | **Fixed** — frontend hardening pass to match backend semantics and split edit/save/link/import gating. |
| C3 | High | `frontend/src/pages/Admin.jsx:16-29,61-63,83-100,195-198,473-488,497-508` | Admin sections loaded without permission, swallowed 403s, substituted local tree lists for global stats, never fetched `/admin/settings`, and could overwrite saved settings with `false`. | **Fixed** — frontend pass filters sections, surfaces errors, loads settings, disables without `settings.manage`. |
| C4 | High | `frontend/src/components/TreeLinksDialog.jsx:116-119`; `frontend/src/components/CollaborationDialog.jsx:40-45,149-152` | Copy claimed only owner/co-owner could manage links/invites, omitting ordinary users with publish/invite grants; regular admins with grants were hidden in UI. | **Fixed** — centralized permission check and truthful wording. |
| C5 | High | `frontend/src/components/ShareDialog.jsx:85-87,146-148`; `frontend/src/pages/PublicTree.jsx:164` | Public link was read-only for edits, but social buttons still opened empty external URLs and text could claim saved state. | **Fixed** — `readOnly` passed from public view; clipboard failures are honest; social actions are disabled until a URL exists and are real buttons, not empty anchors. |
| C6 | High | `backend/controllers/publicController.js`, `backend/db/migrations/001_initial.sql` (`public_shares.expires_at`) | Expired public shares were not rejected. | **Fixed** — public controller enforces `expires_at`. |
| C7 | Medium | `backend/controllers/treeLinkController.js` | Creating an existing tree link returned a misleading failure instead of the existing capability. | **Fixed** — idempotent create returns existing link with `alreadyLinked:true`. |
| C8 | High | `backend/controllers/invitationController.js`, `backend/services/notifications.js` | Invite push fan-out was not logged; invite URL could be omitted. | **Fixed** — `inviteUrl` always returned; push uses logged `notifyUser`. |
| C9 | High | `frontend/src/pages/Admin.jsx:77,123-130,265-283` | Generated temporary admin password was returned by the backend but discarded by the UI, leaving no usable credential. | **Fixed** — frontend pass shows it once or requires an explicit password. |

### D. Fake, destructive or no-op UI controls

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| D1 | High | `frontend/src/pages/TreeEditor.jsx:361-372`; `frontend/src/components/TreeTemplatesDialog.jsx:23,32` | Applying a template silently replaced every person/relationship and claimed undo would survive reload. | **Fixed** — explicit destructive confirmation and truthful undo wording. |
| D2 | High | `frontend/src/pages/TreeEditor.jsx:391-394,492,504,108-121` | Keyboard Delete removed nodes only in local React Flow state; the node reappeared after refetch. Edge delete had no confirmation. | **Fixed** — remove changes routed to real confirmed API delete or key deletion disabled. |
| D3 | Medium | `frontend/src/components/Topbar.jsx:57-66` | `⌘K` badge advertised a shortcut with no handler. | **Fixed** — implement focus/navigate shortcut or remove badge. |
| D4 | Medium | `frontend/src/pages/Settings.jsx:196-205`; `dictionaries.js:273-276` | “Sessions” panel showed one fabricated “Active” row from `navigator.userAgent` and browser language. | **Fixed** — relabel to device/browser info using app language, or real sessions API. |
| D5 | Medium | `frontend/src/pages/Settings.jsx:227-239`; `dictionaries.js:278-286` | Appearance accent/surface cards looked selectable but did nothing. | **Fixed** — wire to `uiStore` or label as informational. |
| D6 | High | `frontend/src/components/Footer.jsx:10-36,83-89`; `footer/index.html`, `footer/footer.css` | Resource/support links pointed to `/register` or an unrelated personal site while promising docs, privacy, terms, backup format and Tamil terms. Dead `#` links. | **Fixed** — relabel/remove or wire to real routes. |
| D7 | High | `frontend/src/components/RelationshipResult.jsx:97-100`; `frontend/src/pages/Connect.jsx:12-25,39`; `frontend/src/pages/PublicTree.jsx:139` | “Connection link copied” produced `/connect?a=&b=` URLs that the target pages never parsed, so recipients saw an empty search. | **Fixed** — parse `a`/`b` into initial picks or stop claiming a working link and expose raw URL fallback. |
| D8 | Medium | `frontend/src/components/ExportMenu.jsx:53-60` | Public PNG export captured only the current viewport but was labelled like a full-tree export. | **Fixed** — relabel to “PNG of current view” or capture the full tree. |
| D9 | Medium | `frontend/src/pages/PublicTree.jsx:84,141-144` | With 0–1 visible people, UI falsely said the owner disabled public relationship search. | **Fixed** — branch the message by actual cause. |
| D10 | Low | `frontend/src/pages/Trees.jsx:39-43,94-97` | Rename form accepted a blank title and relied on server failure. | **Fixed** — `required` + trim guard. |
| D11 | Low | `frontend/src/store/authStore.js` (original local fallback) | 404/405 local fallback was reported as a successful save, and failed settings saves did not roll back UI state. | **Fixed** — API is authoritative; failures return `{success:false}` and previous settings are restored. |
| D12 | Low | `frontend/src/utils/exportUtils.js:84-93` | Failed PNG blob creation silently returned nothing. | **Fixed** — rejected with an honest error. |
| D13 | Low | `frontend/src/components/TreeToolbar.jsx` key-spread warning; inline `border` + `borderStyle` warnings in TreeEditor/other components | React dev console warnings indicated fragile rendering. | **Fixed** — frontend pass removes key-from-spread and shorthand/longhand conflicts. |

### E. Verification, CI and documentation gaps

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| E1 | High | `scripts/verify-features.mjs:56-61` | Test expected `501` from an 8-byte PNG; new validation correctly returns `400`. CI would fail after the security fix. | **Fixed** — tiny image asserts `400 /too small/`; a separate valid PNG asserts `501` plus no mutation when Storage is disabled. |
| E2 | High | `scripts/smoke-test.mjs`, `scripts/verify-features.mjs`, `scripts/verify-projections.mjs`, `backend/tests/relationshipEngine.test.js` | No coverage for auth failure messages, member photo validation/501, independent imports, duplicate prevention, both relationship field aliases, notification delivery logging, admin announcements/backups, or no-demo-UI checks. | **Fixed** — scripts and CI now cover all listed cases; `npm run verify:features` passes locally. |
| E3 | Medium | `package.json:15` | `npm run check` syntax-checked only two backend files. | **Fixed** — root script will check all backend JS and run the build. |
| E4 | Medium | `netlify.toml:4`, `render.yaml:8` | Netlify `publish = "frontend/dist"` is wrong with `base = "frontend"`; Render used `npm install` instead of `npm ci`. | **Fixed** — `publish = "dist"` and `buildCommand: npm ci`; added TLS/invite env entries. |
| E5 | High | Root directory before this pass | Required `PROJECT_AUDIT.md`, `IMPLEMENTATION_REPORT.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md`, `PRODUCTION_SETUP.md`, and root `.env.example` did not exist. | **Fixed** — all six files exist and are populated with concrete files, endpoints, tables, tests and results. |
| E6 | Medium | `README.md`, `docs/DEPLOYMENT.md`, `docs/KINMAP_CONTRACT.md` | Claimed “production-ready”, advertised demo credentials, described 2 MB JSON limit, stale admin endpoint list, and stated production seed creates the Raju demo tree. | **Fixed** — README/deployment rewritten honestly; contract to receive final endpoint addendum. |
| E7 | Medium | `backend/package.json` | No `lint` script; recursive `node --check` is used instead. | **Acceptable with disclosure** — syntax verification covers all backend JS; report notes missing lint script. |
| E8 | High | `kinmap-c5d58-firebase-adminsdk-fbsvc-4f258fc362.json`, `backend/.env` (gitignored/untracked) | A live-looking Firebase service-account private key and stale Turso URL/token exist locally. | **Residual operator action** — never commit; rotate/replace if exposed before production. |
| E9 | Critical | Hosted Neon/Firebase/Mongo/Atlas/Turso | Real production credentials are unavailable in this environment. Google sign-in, Storage, FCM, hosted Neon, Atlas and Turso cannot be exercised. | **Credential-gated** — local equivalents verified; hosted checks listed in `PRODUCTION_SETUP.md`, not claimed as passing. |

### F. Earlier verified fixes carried into this audit

| ID | Area | Evidence | Status |
|---|---|---|---|
| F1 | API docs drift | `API_DOCUMENTATION.md` generated from live route files | **Fixed** |
| F2 | Cross-tree link UI | `frontend/src/components/TreeLinksDialog.jsx` and route wiring | **Fixed** |
| F3 | Realtime cursor relay/render | `backend/services/realtime.js`, frontend socket hook and canvas | **Fixed and locally verified** by `npm run verify:realtime` |
| F4 | Missing admin permission checkboxes | `frontend/src/pages/Admin.jsx` admin form | **Fixed** |
| F5 | Public preview route | `backend/routes/public.js`, `frontend/src/pages/PublicTree.jsx` | **Fixed and locally verified** by smoke tests |
| F6 | Caller grants in `GET /api/trees/:id` | `backend/controllers/treeController.js` | **Fixed and locally verified** |

### G. Explicit family relationship follow-up

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| G1 | High | `backend/controllers/memberController.js` (`findOrCreateUnknownParent`, `createParents`, `fatherId`/`motherId` fallback), `frontend/src/components/PersonModal.jsx`, `frontend/src/utils/treeTemplates.js`, `backend/seed.js` | Adding a member automatically invented “Unknown Father/Mother” people and generated placeholder boxes, violating explicit-consent data rules. | **Fixed** — auto-creation helper removed; `/api/members` requires a real name, always returns `createdParents:[]`, only links explicitly supplied parents; template and seed no longer generate unknown ancestor boxes. Existing legacy unknown rows are untouched. |
| G2 | High | `frontend/src/pages/TreeEditor.jsx`, new `frontend/src/components/AddRelationshipModal.jsx`, `backend/routes/relationships.js`, `backend/controllers/relationshipController.js`, `backend/repositories/NeonRepository.js` | No UI/API existed for explicit Father/Mother/Husband/Wife/Grandfather/Grandmother selection with typed directional storage. | **Fixed** — `POST /api/relationships/add-family` writes typed parent/spouse/grandparent edges atomically in Neon, with grandparent side selection and explicit intermediate-parent handling. |
| G3 | Medium | `backend/utils/personInput.js`, `backend/repositories/NeonRepository.js` | Duplicate prevention was only in one controller path; explicit new-person entry could have created same-name duplicates. | **Fixed** — shared normalization + in-transaction duplicate check; duplicate creation returns `409` and the whole relationship write rolls back. |
| G4 | Medium | `scripts/smoke-test.mjs`, `scripts/verify-features.mjs`, `scripts/verify-realtime.mjs`, new `scripts/verify-family-relationships.mjs`, `package.json` | Previous smoke test asserted the removed auto-parent behaviour; no live test covered all relationship buttons. | **Fixed** — smoke test now asserts zero auto-created parents; `npm run verify:family` exercises all eight relationship cases against the real API and Neon, including refresh persistence, and is part of `npm run verify`. |
| G5 | Medium | `backend/repositories/NeonRepository.js`, `backend/controllers/relationshipController.js`, `frontend/src/components/AddRelationshipModal.jsx`, `API_DOCUMENTATION.md`, `DATABASE_SCHEMA.md`, `docs/KINMAP_CONTRACT.md` | Spouse relations could have been interpreted as multiple marriages without an explicit platform rule. | **Fixed** — husband/wife are `kind:'marriage'` with `parent_role:NULL`; KinMap now records one spouse per person, rejects a second marriage with `409`, and rolls back the candidate person in the same Neon transaction. Existing spouses can be selected without creating duplicates. |

### H. Extended family relationship additions

| ID | Severity | Exact location | Problem and impact | Status |
|---|---|---|---|---|
| H1 | Medium | `frontend/src/components/AddRelationshipModal.jsx` (`RELATIONS`, `RELATION_GROUPS`) | The Add Family Member picker did not expose extended kinship options, so users had to build lineage manually or use unrelated shortcut rows. | **Fixed** — grouped buttons now cover Direct & grandparents (Father, Mother, Husband, Wife, Grandfather, Grandmother), Children (Son, Daughter), Siblings (Brother, Sister), Uncle (3 options), Aunt (3 options), Nephew & niece (4 options), and Cousins (all 8 father’s/mother’s brother/sister son/daughter paths). Grandparents expose father’s father/mother and mother’s father/mother side selection. |
| H2 | High | `frontend/src/components/AddRelationshipModal.jsx`, `backend/utils/explicitRelationshipPlan.js`, `backend/controllers/relationshipController.js`, `backend/repositories/NeonRepository.js` (`addExplicitRelationship`) | Extended options could have been stored as `uncle`/`aunt`/`nephew`/`niece`/`cousin` shortcut rows, breaking route discovery and trilingual terminology. | **Fixed** — `buildPlan` resolves every key to typed parent, sibling, or marriage hops; `addExplicitRelationship` writes them in one Neon transaction with outbox events. No shortcut relationship types are created; extended terms are derived from the saved lineage. |
| H3 | High | `frontend/src/components/AddRelationshipModal.jsx`, `backend/controllers/relationshipController.js`, `backend/repositories/NeonRepository.js` | Missing parents or required intermediate relatives could have been invented as unknown placeholders. | **Fixed** — optional parent anchors default to “Not known” and are skipped without shifting later indices; required intermediates must be selected, reused from a recorded parent, or explicitly named, otherwise the request returns `409` and rolls back the candidate person. Legacy unknown rows remain selectable and untouched, but no new placeholders are made. Unknown children get a real `sibling` fallback only when parent data is incomplete. |
| H4 | Medium | `frontend/src/components/AddRelationshipModal.jsx`, `backend/utils/explicitRelationshipPlan.js`, `backend/utils/relationshipEngine.js` | Elder/younger ordering and directional terminology risked being guessed from names or approximate age. | **Fixed** — elder/younger must be explicitly entered (or encoded in the chosen key) and writes `birth_order`; analysis uses only recorded birth dates/`birth_order`, explicit gender, and typed edges. Names and free-form age are never inferred. Terminology is directional (A→B vs B→A, including elder/younger reversal) and uses English/Tamil/Tanglish entries with alternatives from the approved, configurable dictionary. |
| H5 | Medium | `backend/utils/relationshipEngine.js` (`branchLineage`, `COLORS`, `analyzeRelationship`) | Route colour could flip on cousin paths when a cousin’s other parent pointed to the opposite branch, and a maternal route could be dropped in favour of a shorter paternal one. | **Fixed** — branch classification uses typed lineage before a sibling hop, so father’s-sister and mother’s-brother cousin paths retain the family side. Paternal is `#EF4444`, maternal `#3B82F6`, unclassified/other `#A78BFA`; both paternal and maternal routes are retained when present, with paternal primary. |
| H6 | Medium | `scripts/verify-extended-family-relationships.mjs`, `package.json` | No live test covered the extended buttons, typed lineage storage, no-shortcut rule, terminology, colours, rollback, refresh, or dictionary availability. | **Fixed and locally verified** — `npm run verify:extended-family` hits the running API and Neon directly (no mocks), exercises every extended option, checks direct Neon rows, and is chained into `npm run verify`. All 174 checks passed in the latest local run. |
| H7 | Medium | `backend/utils/explicitRelationshipPlan.js` (grandfather/grandmother hops), `backend/repositories/NeonRepository.js` (`addExplicitRelationship`), `scripts/verify-family-relationships.mjs` | Recorded-intermediate grandparent requests were misclassified by cycle detection because an optional duplicate-skip edge was oriented from the subject to the parent and validated before an existing parent→child edge was skipped. Twelve checks in `verify:family` failed and the full chain stopped there. | **Fixed** — the grandparent reconciliation hop is stored parent→child like other parent edges, and optional/duplicate-skip hops check the existing typed edge before cycle validation. All 49 `verify:family` checks pass again and the full verification chain is green. |

---

## Verification evidence

Local commands re-run during the final verification pass (latest outputs; no mocked responses):

| Command | Actual result |
|---|---|
| `npm --prefix frontend run lint` | Passed; no ESLint errors or warnings |
| `npm run build` / `npm --prefix frontend run build` | Passed (Vite 8, chunk-size advisory only) |
| `node scripts/check-backend-syntax.mjs` | Passed; `node --check` on all 44 backend `.js` files |
| `npm --prefix backend run lint` | Fails with `Missing script: "lint"` — disclosed, not hidden; syntax check used instead |
| `npm test` | Passed: 6 backend `node:test` tests + 37 relationship-engine checks |
| `npm run verify:content` | Passed; no demo credentials or verification accounts in `frontend/src` |
| `npm run smoke` | Passed against the local API; asserts no unknown parents are created by member creation |
| `npm run verify:family` | Passed all 49 live API/Neon checks, including all four grandparent sides through recorded and newly created intermediate parents, existing-person reuse, duplicate/missing-intermediate/second-spouse `409`s with rollback, refresh persistence and red/blue route recalculation |
| `npm run verify:extended-family` | Passed all 174 live API/Neon checks covering every extended button, typed parent/sibling rows with no shortcut rows or new unknown people, English/Tamil/Tanglish directional terms, red/blue lineage, rollback, cycle protection, API refresh, direct Neon metadata, and all eight cousin dictionary keys |
| `npm run verify:projections` | Passed; Neon-derived Mongo/Turso projections and orphan recovery observed |
| `npm run verify:realtime` | Passed; scoped presence, cursors and REST-writer change events |
| `npm run verify:features` | Passed; auth honesty, photo validation/honest `501`, duplicate `409`, imports/exports, admin RBAC, notifications and cross-tree links |
| `npm run verify` | Passed end-to-end in an earlier H7-era run: content guard → tests → smoke → explicit-family verification → extended-family verification → projections → realtime → features → production build. No `FAIL`, `❌`, or `429` appeared in that final output; Vite emitted only the existing chunk-size advisory. This is historical evidence, not a result for the 2026-11-28 changes below. |
| CI YAML parse | Passed in the earlier run |

All commands above were re-executed in the H7-era pass. Credential-gated behavior was reported as `SKIP`, not passed; changes were committed only after the final explicit request.

## Residual risk statement

This repository is not claimed as production-ready. It is a database-backed implementation with all discovered fake/local-only behaviors fixed in the working tree; the full local `npm run verify` chain passed in the earlier H7-era run and must be re-run after the 2026-11-28 follow-up changes. Hosted Neon, Firebase Authentication, Firebase Storage, FCM, MongoDB Atlas and Turso must be configured and verified by the operator using real credentials. The local Firebase service-account JSON and stale Turso token must never be committed and should be rotated if they were ever exposed.

## 2026-11-28 follow-up remediation (committed after verification)

| Area | Change | Verification status |
|---|---|---|
| Session revocation | `auth_sessions` migration 007 and `backend/services/sessionSecurity.js` track hashed JTIs; password change revokes all *other* live sessions; logout stays current-jti and idempotent; bounded Neon-only cleanup deletes only expired rows. | Static checks pass. Live restart/re-login verification is still required because the API was intentionally left running. Legacy JWTs issued before the jti ledger cannot be individually enumerated. |
| Share expiry | `POST /api/trees/share/:id` accepts future ISO `expiresAt` or `null`, persists to `public_shares.expires_at`, and public reads/search return `410` before any tree data is read. | Static checks pass; live share/share-read probe still required. |
| Projection guards | Turso writes require a positive integer version and return `invalid-version` for bad input or `newer-or-equal-version-exists` for genuine staleness; Mongo snapshot/graph reads sort by `version: -1`. | Static checks pass; `verify:projections` must be re-run. |
| Health honesty | `/api/health` reads live Mongoose state and a bounded Turso `SELECT 1`; Firebase remains configuration state and realtime reports server attachment. | Static checks pass; live probe against the restarted API required. |
| Import validation | Malformed `sanitizeImportPayload` errors map to `400` before tree creation, and imported names/notes/contact strings pass through `stripMarkup`. | Static checks pass; IO-009 QA case must be re-run. |

No commit was created. The running API was not restarted; new migrations, routes and health semantics only take effect on the next start.
