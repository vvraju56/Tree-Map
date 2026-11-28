# KinMap database schema

This document describes the schemas actually applied by the code in this repository. **Neon PostgreSQL is authoritative.** MongoDB and Turso are derived projections only and are never queried for relationship answers or authorization decisions.

Migration files are applied in filename order by `backend/db/neon.js` with a `schema_migrations` checksum ledger: unchanged migrations are skipped; changed idempotent migrations are re-applied and recorded again.

## 1. Migration inventory

| File | Purpose |
|---|---|
| `backend/db/migrations/001_initial.sql` | Core users, trees, people, relationships, permissions, shares, logs, history, outbox, dictionary, settings, seed markers |
| `backend/db/migrations/002_collaboration.sql` | Tokenized invitations, pending-invite uniqueness, grant timestamps/indexes |
| `backend/db/migrations/003_tree_links.sql` | Explicit permissioned tree-to-tree links for cross-tree search |
| `backend/db/migrations/004_production_integrity.sql` | Null-safe relationship uniqueness, dictionary review attribution, announcements, notification deliveries, backup jobs |
| `backend/db/migrations/005_security.sql` | Normalized FCM device tokens, JWT revocation ledger |
| `backend/db/migrations/006_legacy_table_documentation.sql` | Documentation-only comments marking `tree_members` and `admin_permissions` as legacy/non-authoritative (no data change) |
| `backend/db/migrations/007_auth_sessions.sql` | Hashed `jti` ledger so password changes can revoke every other session |

## 2. Authoritative tables (Neon)

### Identity and profile

| Table | Key columns | Rules |
|---|---|---|
| `users` | `id PK`, `firebase_uid UNIQUE NULL`, `email UNIQUE`, `password_hash NULL`, `role IN ('user','admin','main_admin')`, `status IN ('active','suspended')`, `version`, `seed_key NULL` | Main Admin is bootstrap-created from server env only. Public registration always creates `user`. Suspended users cannot authenticate. |
| `user_profiles` | `id PK`, `user_id UNIQUE FK → users`, `avatar_url`, `language_preference`, `settings JSONB`, `contact JSONB`, `version` | Avatar URLs point to Firebase Storage objects; profile photos are never inline base64. `settings.fcmTokens` remains only as a legacy read fallback; `device_tokens` is canonical. |

### Trees and graph

| Table | Key columns | Rules |
|---|---|---|
| `family_trees` | `id PK`, `owner_id FK → users`, `title`, `description`, `visibility IN ('public','unlisted','private')`, `public_slug UNIQUE NULL`, `settings JSONB`, `source_tree_id NULL`, `imported_from JSONB`, `version`, `seed_key NULL` | `version` bumps on every graph mutation and is used by all projection events. Imports create new rows with `source_tree_id`; they never mutate the source tree. |
| `people` | `id PK`, `tree_id FK → family_trees`, `original_name`, `nickname`, `display_name`, `gender NULL`, `birth_date`, `birth_order`, `instagram_username`, `photo_url`, `notes`, `contact JSONB`, `is_unknown`, `unknown_kind`, `position JSONB`, `verified`, `created_by FK NULL`, `version`, `seed_key NULL` | Unknown placeholders have stable IDs; identifying one keeps its ID and edges. Instagram is a manual identifier only — no scraping or inference. |
| `relationships` | `id PK`, `tree_id FK`, `person_a FK → people`, `person_b FK → people`, `relationship_type`, `parent_role NULL`, `lineage IN ('paternal','maternal','other') NULL`, `kind`, `verified`, `version` | Unique via `uq_relationship_nullsafe` on `(tree_id, person_a, person_b, relationship_type, COALESCE(parent_role,''))`. The null-safe index prevents duplicate spouse/sibling/cousin edges. Parent hops are stored parent→child with `father`/`mother`/`parent`/`grandfather`/`grandmother` types plus `parent_role` and `lineage` metadata; sibling (`brother`/`sister`/`sibling`) and spouse (`husband`/`wife`) edges carry no lineage of their own. Application rule: `husband`/`wife` edges are `kind:'marriage'` with `parent_role:NULL`, and one spouse per person is recorded; a second marriage returns `409` and rolls back. The explicit extended-family flow never stores direct `uncle`/`aunt`/`nephew`/`niece`/`cousin` rows (see §6). |
| `tree_members` | `id PK`, `tree_id FK`, `person_id FK`, `added_by FK NULL`, `role_in_tree`, `UNIQUE(tree_id, person_id)` | Legacy membership marker kept for backward compatibility. Not read or written by the API; authoritative membership is `people.tree_id`, and user access comes from `tree_permissions`. Migration 006 documents this in the schema itself. |

### Sharing, grants, invitations

| Table | Key columns | Rules |
|---|---|---|
| `tree_permissions` | `id PK`, `tree_id FK`, `user_id FK`, `permission`, `granted_by FK NULL`, `UNIQUE(tree_id,user_id,permission)` | Tree-scoped grants are checked on every protected tree/member/relationship/export request. Roles map to sets of these rows. |
| `tree_invitations` | `id PK`, `tree_id FK`, `email`, `role IN ('viewer','editor','co-owner')`, `permissions JSONB`, `token_hash UNIQUE`, `status`, `invited_by`, `invited_user_id`, `message`, `expires_at`, `accepted_at` | Raw token exists only in `/invite/:token`; Neon stores SHA-256 hash. Pending invite unique per `(tree_id, lower(email))`. |
| `tree_links` | `id PK`, `tree_a FK`, `tree_b FK`, `pair_key UNIQUE`, `created_by`, `CHECK (tree_a <> tree_b)` | Cross-tree relationship search requires an explicit link. Otherwise the API returns: `These family trees are not linked. Link them before searching across trees.` |
| `public_shares` | `id PK`, `tree_id UNIQUE FK`, `slug UNIQUE`, `visibility`, `allow_download`, `show_photo`, `show_contact`, `expires_at NULL`, `version` | `POST /api/trees/share/:id` sets `expires_at` from a future ISO timestamp or clears it with `null` (400 on invalid/past values). Public reads enforce `expires_at` and return `410` before reading tree data. Deleting a slug removes stale share rows. Public viewers are read-only. |

### Administration, audit, history

| Table | Key columns | Rules |
|---|---|---|
| `admins` | `id PK`, `user_id UNIQUE FK`, `permissions JSONB`, `status`, `added_by` | Admin rows do not grant Main Admin privileges. `admins.permissions` JSONB is the authoritative admin grant set. |
| `admin_permissions` | `id PK`, `admin_id FK`, `permission`, `granted_by`, `UNIQUE(admin_id,permission)` | Legacy rows kept for backward compatibility. Not consulted by the API; migration 006 documents that `admins.permissions` is authoritative. |
| `activity_logs` | `id PK`, `user_id FK NULL`, `action`, `tree_id NULL`, `details JSONB`, `created_at` | Audits creates, edits, deletes, sharing, imports, downloads, admin changes, permission changes, sync requeues, and backups. |
| `import_history` / `export_history` | `id PK`, `user_id FK`, `tree_id FK`, `source_tree_id` / `format`, `filename`, `summary JSONB`, `created_at` | Real history rows written by actual import/export endpoints. |
| `relationship_calculation_history` | `id PK`, `tree_id FK`, `person_a`, `person_b`, `result JSONB`, `created_at` | Records authoritative relationship analyses. |
| `language_terms` | `id PK`, `key UNIQUE`, `english`, `tamil`, `tanglish`, `alternatives JSONB`, `region`, `gender_requirement`, `age_requirement`, `approved`, `created_by`, `reviewed_by FK NULL`, `version` | Moderation writes reviewer attribution. Case-insensitive key uniqueness enforced by `uq_language_terms_key_lower`. Keys include the directional maternal-aunt, nephew/niece and all eight named cousin terms (§6); `dictionaryController.ensureSeeded()` backfills only missing keys and never overwrites admin edits. |
| `app_settings` | `key PK`, `settings JSONB`, `updated_at` | Server-side application settings; admin-only writes. |
| `announcements` | `id PK`, `author_id FK`, `title`, `body`, `audience JSONB`, `recipient_count`, `created_at` | Persisted admin announcements. Delivery numbers reflect real dispatch attempts. |
| `notification_deliveries` | `id PK`, `user_id FK`, `event_type`, `title`, `body`, `data JSONB`, `status IN ('sent','skipped','failed')`, `reason`, `created_at` | Honest FCM bookkeeping. Missing tokens and missing Firebase config are logged, not reported as sent. |
| `backup_jobs` | `id PK`, `tree_id FK`, `requested_by FK NULL`, `status IN ('pending','completed','failed')`, `archive_id`, `details JSONB`, `created_at`, `completed_at` | On-demand restore-point registry. Actual archive rows live in Turso. |

### Sync and security

| Table | Key columns | Rules |
|---|---|---|
| `sync_outbox` | `id PK`, `event_type`, `aggregate_type`, `aggregate_id`, `payload JSONB`, `version`, `status IN ('pending','processing','done','failed')`, `attempts`, `next_attempt_at`, `last_error` | Written in the same transaction as authoritative graph/identity changes. Retried with backoff; `processing` rows younger than 10 minutes are requeued at worker startup (not on a periodic timer). |
| `sync_status` | `id PK`, `target IN ('mongo','turso')`, `event_id FK`, `aggregate_id`, `status IN ('applied','skipped','failed')`, `attempts`, `last_error`, `applied_version`, `UNIQUE(target,event_id)` | Version guard prevents older projections from overwriting newer data. `appliedVersion` is reported truthfully on skips. |
| `device_tokens` | `id PK`, `user_id FK`, `token`, `token_hash UNIQUE`, `platform`, `last_seen_at` | Canonical FCM token store. Re-registering a token moves it to the current user. |
| `revoked_tokens` | `token_hash PK`, `user_id FK NULL`, `expires_at`, `revoked_at` | Logout revokes the presented JWT `jti`; a password change revokes all *other* live JTIs. Revoked tokens fail authentication with `This session has been signed out`. The bounded Neon-only sweep deletes only rows with `expires_at <= now()`, never an unexpired revocation. |
| `auth_sessions` | `token_hash PK`, `user_id FK`, `expires_at`, `revoked_at NULL`, `created_at` | Hashed jti ledger written before each JWT is returned. Password change marks every row except the current jti revoked and mirrors them into `revoked_tokens`. Expired rows are removed by the same cleanup sweep. |
| `schema_migrations` | `filename PK`, `checksum`, `applied_at` | Durable migration ledger created by `backend/db/neon.js`. |

## 3. Derived MongoDB collections

Defined in `backend/stores/MongoStore.js`. All writes come from the Neon outbox worker.

| Collection | Contents | Guard |
|---|---|---|
| `tree_snapshots` | `{ treeId, version, title, people, relationships, positions }` | Skip when the newest existing `version >= incoming version`; reads sort by `version` descending. |
| `graph_documents` | `{ treeId, version, nodes, edges }` | Same version guard and newest-first reads. |
| `import_staging` | `{ eventId, treeId, version, filename, payload, expiresAt }` | TTL index; never an authoritative import. |
| `relationship_cache` | `{ treeId, personA, personB, version, result }` | Display/analytics only. Relationship queries never read it. |
| `aggregate_events` | `{ aggregateId, eventType, version, payload }` | Appendable projection log; removed when a tree is removed from projections. |

## 4. Derived Turso tables

Defined in `backend/db/turso.js`.

| Table | Contents |
|---|---|
| `archived_snapshots` | Append-only tree snapshots with `source_version`, `title`, JSON `payload`, `archived_at`. Writes require a positive integer version (`invalid-version` otherwise) and reject anything older than the newest stored snapshot for that tree. |
| `backup_metadata` | One row per projected backup event with `event_type`, `source_version`, JSON `details`. Stale versions are skipped, not written over newer metadata. |
| `fallback_datasets` | Explicit read-only datasets. Writes use the same real-version/stale guard; reads sort by `source_version` descending. Read only through `GET /api/admin/backups/:treeId/archive`, returned with `source: 'archive'`. Turso is never consulted for authorization or relationship answers. |

## 5. Data rules enforced in code

- Every immutable ID is an application-generated 21-character `nanoid`; IDs are identical across Neon, projections, exports, and API responses.
- Repository methods return camelCase objects with `id`; `_id` is retained only as a compatibility alias.
- All SQL is parameterized. No user input is concatenated into queries.
- Photo uploads are validated (PNG/JPEG/WebP, magic bytes, 5 MB limit) and written to Firebase Storage. `people.photo_url` and `user_profiles.avatar_url` store only absolute HTTP(S) URLs: generic create/update paths reject `data:` inline bytes, relative URLs, non-strings and values over 2048 characters. Dedicated photo endpoints are the only paths that accept base64 image bytes.
- Deleting a tree link now enqueues a `tree.unlinked` outbox event atomically with the Neon delete.
- Invite tokens and JWT IDs are hashed before persistence; raw tokens are never logged. `auth_sessions` stores only the jti hash.
- Imports sanitize credentials, sharing flags and HTML/control-character markup in names, notes and contact fields, and mint fresh IDs; source trees are never modified. Malformed payloads return `400` before any tree is created.
- Relationship queries always load people/relationships from Neon, never Mongo/Turso.
- Admin announcement and notification endpoints log real delivery outcomes; no fake success counters.

## 6. Explicit extended-family relationship contract

`backend/utils/explicitRelationshipPlan.js` is the canonical contract for `POST /api/relationships/add-family`. `backend/routes/relationships.js` validates against its `RELATION_KEYS`, `backend/controllers/relationshipController.js` resolves `buildPlan(...)`, and `backend/repositories/NeonRepository.js` writes exactly the returned hops. `frontend/src/components/AddRelationshipModal.jsx` mirrors the same keys and groups in its grouped buttons. There are **29 supported relation keys**:

| Group | Keys |
|---|---|
| Start | `root` |
| Direct (4) | `father`, `mother`, `husband`, `wife` |
| Grandparents (2) | `grandfather`, `grandmother` (require `relationSide: father\|mother`) |
| Children (2) | `son`, `daughter` |
| Siblings (2) | `brother`, `sister` |
| Uncle (3) | `fathersElderBrother`, `fathersYoungerBrother`, `mothersBrother` |
| Aunt (3) | `fathersSister`, `mothersElderSister`, `mothersYoungerSister` |
| Nephew & niece (4) | `brothersSon`, `brothersDaughter`, `sistersSon`, `sistersDaughter` |
| Cousins (8) | `fathersBrothersSon`, `fathersBrothersDaughter`, `fathersSistersSon`, `fathersSistersDaughter`, `mothersBrothersSon`, `mothersBrothersDaughter`, `mothersSistersSon`, `mothersSistersDaughter` |

### Anchors and atomic writes

- Multi-hop plans use **sparse anchors** referenced as `anchor:0`, `anchor:1`, …; `normalizeExplicitAnchors` keeps up to four fixed positions so an omitted earlier anchor never shifts a later one. Each anchor is an explicitly selected existing person, an explicitly named new person, or `{ recorded: true }` reuse of a uniquely recorded parent. Missing required intermediates return `409` (“KinMap never invents an unknown person”) instead of creating an `isUnknown:true` row.
- For the grandparent plan, `anchor:0` is the intermediate parent: the side is resolved from `relationSide` (including the fixed paternal-grandmother path, which stays `paternal` with `parent_role: 'father'`), and the optional intermediate side link is duplicate-skipped when that parent is already recorded.
- `repo.addExplicitRelationship` resolves anchors and the relative, checks duplicates, gender, one-spouse-per-person, and parent-child cycles, then inserts every hop through one `mutate(...)` Neon transaction. Any failure throws from inside the transaction and rolls back all intermediate person and edge inserts; outbox and projection events are enqueued only after commit.
- Parent hops use parent→child `father`/`mother`/`parent`/`grandfather`/`grandmother` types with `parent_role` and `lineage` metadata; siblings and spouses are real `brother`/`sister`/`sibling` and `husband`/`wife` edges. Uncles, aunts, nephews, nieces and cousins are **derived** from that lineage — this flow writes no direct shortcut rows for them.

### Birth order and terminology

- `relationAge: elder|younger` is an explicit user choice. `applyBirthOrderUpdate` writes `people.birth_order` on the compared endpoints in the same transaction for sibling and uncle/aunt options. Gender and age are never guessed from names or unreliable age; the engine only uses explicitly recorded `gender`, `birth_date` or `birth_order`, and otherwise returns an uncertain neutral term.
- `backend/utils/kinshipDictionary.js` provides the maternal elder/younger sister (`mothersElderSister`, `mothersYoungerSister`), brother's/sister's son/daughter (`brothersSon`, `brothersDaughter`, `sistersSon`, `sistersDaughter`) and all eight named cousin keys. `backend/controllers/dictionaryController.js` `ensureSeeded()` inserts only missing keys (approved, with Tamil/Tanglish alternatives); admin edits to existing rows are preserved. `backend/server.js` calls it during startup after migrations, with failures logged as non-fatal warnings. Read routes never write.

### Route classification and verification

- `backend/utils/relationshipEngine.js` classifies lineage from typed edges only. A sibling hop marks the family branch: the typed parent edge before it establishes paternal/maternal side; parent edges after it describe the branch member's own children and do not flip the colour. Lineage-constrained BFS keeps **both** paternal and maternal routes; paternal is primary when present, with paternal `#EF4444`, maternal `#3B82F6` and unclassified/other `#A78BFA`.
- `npm run verify:extended-family` (`scripts/verify-extended-family-relationships.mjs`) is part of `npm run verify`. It exercises every extended button against the live API and Neon and checks derived terminology, absence of shortcut rows and unknown placeholders, rollback, cycle protection, refresh persistence, direct Neon rows and dictionary keys. `node scripts/test-relationship-engine.mjs` covers directional elder/younger siblings and all named cousin branches without a database.
