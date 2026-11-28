# Project Test Audit — Phase 1

This is the fresh repository audit for the full Phase 1–20 QA pass. It records concrete findings with file locations before the live test phases run. Findings are classified as **accepted** (explicitly illustrative or documented), **risk** (needs behavioral coverage), or **defect** (must be fixed and retested).

## Scope

- Frontend: `frontend/src/**`, `frontend/public/**`, `frontend/index.html`, `frontend/vite.config.js`, `frontend/package.json`.
- Backend: `backend/routes/**`, `backend/controllers/**`, `backend/middleware/**`, `backend/repositories/**`, `backend/utils/**`, `backend/services/**`, `backend/config/**`, `backend/seed.js`, `backend/server.js`, `backend/tests/**`.
- Scripts/docs: `scripts/**`, `docs/**`, root documentation and configuration.
- Method: full file inventory, targeted greps for mock/demo/fake/TODO/FIXME/hardcoded values, route/control enumeration, and read-through of relationship, dictionary, projection, realtime, and security code paths.

## Summary

| Category | Result |
|---|---|
| Static relationship result tables | None found in authoritative engine; terminology is computed from typed lineage steps |
| Fake API responses / simulated success | None found in live verification scripts or REST controllers |
| Demo/mock users in production seed | None; demo seeding is gated behind `NODE_ENV !== 'production'` and `SEED_DEMO_DATA !== 'false'` |
| Hardcoded admin credentials in source | None; Main Admin is bootstrap-created from `MAIN_ADMIN_EMAIL` / `MAIN_ADMIN_PASSWORD` |
| TODO/FIXME/HACK/XXX in frontend source | None |
| TODO/FIXME/fake/static result markers in relationship/visualization files | None |
| Illustrative/sample data explicitly labeled to users | 2 accepted cases (landing preview, tree templates) |
| Local-only client state presented as permanent domain data | None; local stores are cache/preferences, but editor has optimistic/autosave risk |
| Dead/non-functional buttons | None identified statically; browser phase UI-021 verifies behavior |
| Production content guard | `npm run verify:content` passes |

## Detailed findings

### Accepted illustrative content

| ID | Finding | Location | Classification | Notes |
|---|---|---|---|---|
| AUDIT-F001 | Landing page renders hardcoded illustrative canvas preview nodes | `frontend/src/pages/Landing.jsx:18-24,78-107`; labels in `frontend/src/i18n/dictionaries.js:122-127,382-386,561-565` | Accepted | Explicitly labeled “Illustrative family canvas preview”; not persisted or presented as user data. |
| AUDIT-F002 | Tree templates contain sample member names/roles | `frontend/src/utils/treeTemplates.js:30-70`, applied through `frontend/src/components/TreeTemplatesDialog.jsx` and `frontend/src/pages/TreeEditor.jsx` | Accepted | Templates are explicitly selected by the user; they are starter content, not fake dashboard statistics. |
| AUDIT-F003 | Footer contains static site/contact/repository links | `frontend/src/components/Footer.jsx:4-112` | Accepted | Static business/contact content, not relationship or account data. |

### Local-only state and behavioral risks

| ID | Finding | Location | Classification | Verification |
|---|---|---|---|---|
| AUDIT-F004 | Auth token, UI preferences, and recent searches are persisted in Zustand/localStorage | `frontend/src/store/authStore.js:19,235-244`; `frontend/src/store/uiStore.js:5,48-56`; `frontend/src/store/searchStore.js:3,25-32` | Risk | Expected cache/preferences behavior. AUTH-008/AUTH-014/AUTH-015 and UI-013 verify expiry, revocation, and persistence. |
| AUDIT-F005 | TreeEditor applies optimistic node/edge/layout changes and persists through debounced autosave | `frontend/src/pages/TreeEditor.jsx:239-247,273-327,345-436`; `frontend/src/hooks/useAutoSave.js:16-71` | Risk | Brief local/server divergence is possible. UI-006/UI-007 and DB-003 verify real persistence after save/refresh. |
| AUDIT-F006 | Password-change control now calls the real `POST /api/auth/password`; the legacy 404/405 fallback remains only as an honest error path | `frontend/src/pages/Settings.jsx:108-121`; `backend/routes/auth.js:38-45`; `backend/controllers/authController.js:196-225`; i18n key `frontend/src/i18n/dictionaries.js:257` | Risk | AUTH-015 verifies that a password change revokes other sessions, keeps the current session, and writes ledger rows; the fallback must never present a failed change as successful. |
| AUDIT-F007 | Accent/surface controls are explicitly “Preview only / fixed in this release” | `frontend/src/pages/Settings.jsx:237-253` | Accepted | Transparent to user; only theme is applied. |
| AUDIT-F008 | Destructive actions use native `window.confirm()` | `frontend/src/pages/Dashboard.jsx:50`, `frontend/src/pages/Trees.jsx:34`, `frontend/src/pages/TreeEditor.jsx:136,407`, `frontend/src/pages/Admin.jsx:181,207`, `frontend/src/components/CollaborationDialog.jsx:102`, `frontend/src/components/TreeLinksDialog.jsx:70` | Risk | Functional but less accessible/consistent than a custom dialog. UI-019 covers accessible names. |

### Architecture and authority checks

| ID | Finding | Location | Classification | Notes |
|---|---|---|---|---|
| AUDIT-F009 | REST controllers are authoritative writers; Socket.io emits post-commit notifications, presence, and cursors only | `backend/controllers/*`, `backend/services/realtime.js`, `scripts/verify-realtime.mjs` | Accepted | RT-004 and RT-007 verify event-after-commit and no socket writes. |
| AUDIT-F010 | Admin creation is `main_admin`-only | `backend/routes/admin.js:16-35`; `backend/controllers/adminController.js:16,43` | Accepted | AUTH-011 and ADMIN-002/ADMIN-003 verify no self-promotion. |
| AUDIT-F011 | Public routes are read-only | `backend/routes/public.js:9-15` | Accepted | SHARE-010/SHARE-011 verify anonymous reads and rejected writes. |
| AUDIT-F012 | Invite token is SHA-256 hashed and raw token only returned in invite response | `backend/controllers/invitationController.js:19,66-114`; `docs/KINMAP_CONTRACT.md:77`; `DATABASE_SCHEMA.md:41` | Accepted | SHARE-001 and SEC-012 verify hash storage. |
| AUDIT-F013 | Cross-tree relationship search requires an explicit stored link | `backend/controllers/relationshipController.js:348-383`; `scripts/verify-features.mjs` | Accepted | SHARE-012/SHARE-013 verify the exact 403 message and link-enabled success. |
| AUDIT-F014 | Firebase Auth/Storage/FCM degrade honestly when unconfigured | `backend/services/firebase.js`, `backend/controllers/authController.js`, `frontend/src/services/firebase.js:18-39,80-90,99-136`, `scripts/verify-features.mjs` | Accepted | STORAGE-001…007 verify honest 501/skip/failed states; STORAGE-008 is a credential-gated SKIP. |
| AUDIT-F015 | Production JWT secret fails closed; Postgres TLS verification is default | `backend/utils/jwtSecret.js`, `backend/config/database.js`, `scripts/verify-features.mjs` | Accepted | SEC-002 and SEC-010 verify. |

### Relationship engine inspection

| ID | Finding | Location | Classification | Notes |
|---|---|---|---|---|
| AUDIT-F016 | Kinship terminology is computed from typed edges and ordered steps, not a static pair-to-label table | `backend/utils/relationshipEngine.js:91-135,139-219,324-449,470-710,904-966` | Accepted | Dictionary lookups supply labels only. |
| AUDIT-F017 | Gender and age are never guessed from names | `backend/utils/relationshipEngine.js:19-22,62-84,281-298,337-350` | Accepted | ENGINE-007 verifies uncertainty/caveats. |
| AUDIT-F018 | Paternal/maternal colors are canonical and consistent across backend and frontend | `backend/utils/relationshipEngine.js:27-32,990`; `frontend/src/components/RouteLegend.jsx:3-16`; `frontend/src/utils/routeColors.js`; `frontend/src/hooks/useReactFlowHelpers.js:4-31` | Accepted | Paternal `#EF4444`, maternal `#3B82F6`, other/unclassified `#A78BFA`. |
| AUDIT-F019 | Both paternal and maternal routes are retained; paternal is primary | `backend/utils/relationshipEngine.js:904-944`; `frontend/src/pages/TreeEditor.jsx:483-492` | Accepted | ENGINE-005, ROUTE-004, ROUTE-006 verify. |
| AUDIT-F020 | In-laws are represented in the dictionary and partially inferred from marriage+sibling edges, but have no dedicated add-family relation keys | `backend/utils/kinshipDictionary.js:171-203`; `backend/utils/relationshipEngine.js:581-611`; `backend/utils/explicitRelationshipPlan.js:21-140` | Risk | ENGINE-008 must either verify the inferred path or record `NOT IMPLEMENTED` honestly. |
| AUDIT-F021 | Adoption/step-family are represented as edge-kind caveats, not first-class add-flow types | `backend/utils/relationshipEngine.js:813-821`; `backend/controllers/relationshipController.js:292-298` | Risk | ENGINE-009 must record caveat behavior or explicit unsupported status. |
| AUDIT-F022 | Dictionary seeding backfills missing keys without overwriting approved admin edits | `backend/controllers/dictionaryController.js:18-42,58`; `backend/server.js:141-146`; `backend/seed.js:111-200` | Accepted | LANG-006 verifies where a trigger is available; otherwise honestly skipped. |
| AUDIT-F023 | Frontend has a lightweight local helper for direct labels/highlighting; authoritative inference is backend | `frontend/src/utils/relationshipEngine.js:4-65`; `backend/utils/relationshipEngine.js:879-968` | Accepted | Architectural split, not a fake/static result. |

### Pages and controls requiring functional coverage

| Route | Controls | Wiring |
|---|---|---|
| `/` Landing | Logo, feature anchors, sign-in/CTA, footer links | Local router/hash/external; explicit illustrative canvas |
| `/login` | Email/password, show password, submit, Google (conditional), links | Real API `/auth/login`; Firebase when configured |
| `/register` | Name/email/password/confirm, show password, submit, links | Real API `/auth/register` |
| `/invite/:token` | Preview, accept, dashboard/sign-in links | Real invite API |
| `/dashboard` | New tree, import, find connection, tree cards, rename/delete | Real tree APIs; local dialogs/navigation |
| `/trees` | Search/filter, open/share/rename/delete | Real tree APIs; local filtering |
| `/trees/:id` | Toolbar, canvas, add person, add relationship, auto-arrange, zoom/fit, undo/redo, save, share, export/import, timeline/templates/suggestions/connect, node edit/delete/collapse, side panels, socket presence/cursors | Mix of local canvas state and real API/autosave; UI-006…UI-011, UI-014…UI-016, UI-022 |
| `/connect` | Tree scope select, person search, relationship search, route legend | Real API; local result rendering |
| `/settings` | Profile form, photo upload, password, sessions, theme/accent/surface, language, notifications | Real API where supported; local/preview-only where labeled |
| `/admin` | Tabs, refresh, search/filter, admin/user/dictionary/settings CRUD, announcements, backups | Real admin APIs; permission-gated |
| `/public/:slug`, `/share/:slug`, `/preview/:slug` | Tree canvas, person drawer, share/copy/QR, export, connection search | Anonymous read APIs; local rendering |

## Audit conclusion

No production fake-success path, hardcoded admin credential, static kinship result, or automatic unknown-parent generator was found. The remaining risks are behavioral rather than fabricated: optimistic autosave, partially modeled in-law/adoption flows, native confirmation dialogs, and hosted-service credential gates. These are covered explicitly by the live Phase 2–20 checks in `TEST_CASES.md`; skipped and not-implemented cases are never counted as passed.

## Final live outcomes after remediation

The final orchestrated run is `run-mx0q7yev-c6bc`: 15/15 phases passed, 239 executed checks passed, 0 failed, and 1 credential-gated SKIP (`STORAGE-008`). The full result table with expected/actual values, evidence, files, fixes and retest commands is in `TEST_RESULTS.md`; the final verify chain is in `logs/qa-final-verify.log`.

| Test ID | Expected | Final actual | Status | Evidence | Files | Fix | Retest result |
|---|---|---|---|---|---|---|---|
| UI-007 | New person survives refresh via real API | `apiPeople=2, found=true, pageErrors=0` | PASS | `tree=LjO8BGM3KyGJvbzf0m7N1` | `frontend/src/components/AddRelationshipModal.jsx`, `backend/repositories/NeonRepository.js` | Blank optional fields are normalized to `NULL` instead of posting `''` | Exact ID UI-007 PASS; full UI 23/23 PASS |
| DB-006/007/008 | Mongo/Turso projections reflect isolated tree | `outboxSettled=true, batches=21, failures=0`; Mongo 1/1/1/1; `backupMetadata=2` | PASS | `treeId=LiiTL8hhCYM8qdk3SOM-A; drainedBatches=21` | `scripts/qa/phase-09-db-realtime.mjs`, `backend/services/syncWorker.js` | QA connects Mongoose and drains the real worker before asserting | Phase 09 18/18 PASS |
| UI-013 | Theme and language survive reload | `theme=light/light, themeSynced=true, language=tamil, languageSynced=true, pageErrors=0` | PASS | `isolated account=ui-lang-mx0qc0xo-595018@example.com` | `frontend/src/main.jsx`, `frontend/src/store/uiStore.js`, `frontend/tests/phase-16-ui.spec.js` | Removed racing ThemeBridge mirror PUT; waited for real save and isolated the account | Exact ID UI-013 PASS; full UI 23/23 PASS |
| UI-014 | Real public and invite URLs displayed | `checks=true/true/true, pageErrors=0` | PASS | `tree=RLAp2gzNkh-vnmlZSx8PZ; token values intentionally omitted` | `frontend/tests/phase-16-ui.spec.js` | Scoped duplicate controls and awaited the saved slug | Exact ID UI-014 PASS; full UI 23/23 PASS |
| UI-017 | Admin hidden for users, visible for isolated admin | `userLink=0, denied=true, adminRole=admin, adminOverview=true, pageErrors=0` | PASS | `adminFixture=ui-admin-mx0qc0xo-595018@example.com; password intentionally omitted` | `frontend/tests/phase-16-ui.spec.js` | Waited for the lazy `/admin` route to render before asserting | Exact ID UI-017 PASS; full UI 23/23 PASS |
| UI-018/020/021 | Mobile nav, loading states and representative buttons work | `/trees` reached, `overflow=390/390`, skeleton and error states seen, buttons responded, `pageErrors=0` | PASS | `tree=Fea6SoeA28MYo5n3qR8zn; isolated account=ui-empty-mx0qc0xo-595018@example.com` | `frontend/tests/phase-16-ui.spec.js` | Corrected `My Trees` label, waited for real skeleton, scoped duplicate `Zoom In` | Exact IDs UI-018/020/021 PASS; full UI 23/23 PASS |
| STORAGE-008 | Hosted Firebase Auth/Storage/FCM verified | No real credentials available | SKIP | `FIREBASE_PROJECT_ID`/`FIREBASE_CLIENT_EMAIL`/`FIREBASE_PRIVATE_KEY` absent | `scripts/qa/phase-13-storage-fcm.mjs` | No code change; intentionally not claimed as PASS | Remains SKIP pending hosted credentials |
