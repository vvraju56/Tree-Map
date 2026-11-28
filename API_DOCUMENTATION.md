# KinMap API documentation

Base URL: local `http://localhost:5000/api`; production: `VITE_API_URL`.

## Conventions

- JSON requests/responses unless a route explicitly downloads a file.
- Success envelope: `{ "success": true, ...payload }`. Failure envelope: `{ "success": false, "message": "..." }`.
- Authenticated routes require `Authorization: Bearer <JWT>`. Missing/invalid/suspended/revoked tokens produce `401` with distinct honest messages.
- Permissions are enforced on the server. Owners and `main_admin` bypass tree-scoped checks; collaborators only receive the grants attached to their `tree_permissions` rows.
- Rate limits (15-minute windows): general `/api` 300 requests in production and 2000 in development by default; explicit `GENERAL_RATE_LIMIT` overrides both. Per-route defaults: failed auth 20; invites 60; public reads 180; sharing 60; imports 30. Throttled requests return `429 {success:false,message}`. Behind a proxy, set `trust proxy` correctly so clients are not keyed by the proxy IP.
- Request bodies: JSON up to 6 MB; multipart import uploads up to 10 MB. Only `.json`/`.kinmap` files are accepted on import routes.
- Firebase is optional locally. When disabled, Google login returns `401`, photo endpoints return `501`, and FCM deliveries are recorded as `skipped`/`failed` rather than `sent`. Credential-gated hosted behavior is not verified by local checks.
- Tree-scoped grants (from `tree_permissions`): `tree.view`, `tree.edit`, `tree.download`, `tree.upload`, `tree.publish`, `invite.manage`, `person.create`, `person.edit`, `person.delete`, `relationship.edit`, `unknown.manage`.
- Account-wide capability gates: `tree.create`, `tree.delete`, `dictionary.manage`, `admin.manage`, `user.manage`, `audit.view`, `settings.manage`.
- Regular admins need both the relevant capability gate and tree access; only `main_admin` and tree owners bypass tree-scoped checks.

## Authentication (`/api/auth`)

| Method | Path | Auth | Request | Success |
|---|---|---|---|---|
| POST | `/register` | none | `{name,email,password}` | `{success,token,user}`; role is always `user` |
| POST | `/login` | none | `{email,password}` | `{success,token,user}` |
| POST | `/firebase` | none | `{idToken}` | Verifies Firebase ID token; requires `email_verified`; returns `{success,token,user}`. Returns `401` when Firebase is unconfigured or verification fails |
| GET | `/me` | JWT | — | `{success,user}` with `id,name,email,avatar,role,permissions,status,language,createdAt,updatedAt`; no `settings` object here |
| PUT | `/me` | JWT | name/email/avatar fields | `{success,user,profile}` where `user.settings` and `profile.settings` come from `user_profiles`; API result is authoritative |
| PUT | `/settings` | JWT | `{settings?,theme?,language?,fcmToken?,platform?}` | `{success,user,settings}`; failed saves roll back local UI state |
| POST | `/fcm-token` | JWT | `{token\|fcmToken,platform?}` | Stores a normalized row in `device_tokens`; returns `{success,settings,tokenCount}` |
| POST | `/photo` | JWT | `{dataUrl}` | Uploads avatar to Firebase Storage; `501` when Storage disabled; deletes replaced KinMap object |
| POST | `/password` | JWT | `{currentPassword,newPassword}` | Verifies old password, then revokes all *other* live JWTs in `revoked_tokens`; returns `{success,message,revokedSessions}` (at least 8-character new password) |
| POST | `/logout` | JWT | — | Idempotently revokes the presented JWT `jti` in `revoked_tokens`, audits, returns `{success,message}` |

## Trees, sharing, imports and exports (`/api/trees`)

All routes under `/api/trees` require a JWT.

| Method | Path | Permission | Request | Success |
|---|---|---|---|---|
| GET | `/` | any authenticated | — | `{success,trees:[{id,title,description,visibility,publicSlug,memberCount,relationshipCount,createdAt,updatedAt,sourceTreeId}]}`; no per-user `permissions` field here |
| POST | `/` | `tree.create` | `{title,description?}` | `{success,tree}` |
| GET | `/:id` | tree view access | — | `{success,tree}`; `tree.people`, `tree.relationships` and `tree.permissions` are nested; `permissions` are the caller's real tree-scoped grants |
| PUT | `/:id` | `tree.edit` | `{title?,description?,visibility?,people?,relationships?}` | `{success,tree}`; duplicate person IDs return `409`; use `POST /share/:id` for slug/share settings |
| DELETE | `/:id` | `tree.delete` | — | `{success,message}`; cascades Neon rows and cleans Mongo/Turso projections |
| POST | `/share/:id` | `tree.publish` | `{visibility,publicSlug?,settings?,expiresAt?}` | `{success,tree,url,expiresAt}`; `tree.shareExpiresAt` mirrors `expiresAt`. Only `POST` is mounted (there is no `PUT /share/:id`) |
| POST | `/import/preview` | `tree.upload` | JSON `{payload}` **or** `multipart/form-data` with one `.json`/`.kinmap` file plus optional `title` | `{success,preview}` with counts and source metadata |
| POST | `/import` | `tree.upload` | JSON `{payload,title?}` **or** multipart file upload | `{success,tree}`; always creates a new independent tree with minted IDs and `sourceTreeId`; sharing flags are sanitized |
| GET | `/:id/export` | `tree.download` | `?format=json\|kinmap` | File download; no credentials included |
| GET | `/:id/export/pdf` | `tree.download` | — | PDF file download |
| GET | `/:id/export/png` | `tree.download` | — | PNG file download |
| GET | `/:id/people` | tree view access | — | `{success,people}` |
| GET | `/:id/relationships` | tree view access | — | `{success,relationships}` |
| GET | `/:id/links` | tree view access | — | `{success,links}` |
| POST | `/:id/links` | `tree.publish` | `{treeId}` | `{success,link}`; duplicate returns the existing link with `alreadyLinked:true` |
| DELETE | `/:id/links/:linkedTreeId` | `tree.publish` | — | `{success,message}` |

`expiresAt` is an ISO 8601 date/time with an explicit time zone (`Z` or `+HH:MM`) in the future, or `null` to clear it. Invalid, date-only, missing-zone or past values return `400` before any share write. Private shares keep no public slug; expiry applies only while a slug exists. Defaults remain `allowDownload:true` and `allowPublicRelationshipSearch:true` unless the tree settings override them.

Malformed or oversized uploads return `400`/`413` (including a payload whose `people` is not an array; no tree is created). Both import routes are throttled at 30 requests per 15 minutes.

Cross-tree analysis without a stored `tree_links` row returns `403`: `These family trees are not linked. Link them before searching across trees.`

## People and photos

`/api/members/*` routes require a JWT and tree-scoped person permissions. Two related read routes live at other mounts: `GET /api/trees/:id/people` (tree view) and `GET /api/people/search` (JWT).

| Method | Path | Permission | Request | Success |
|---|---|---|---|---|
| GET | `/api/trees/:id/people` | tree view | — | `{success,people}` |
| POST | `/` | `person.create` | `{treeId,originalName,nickname?,gender?,birthDate?,instagramUsername?,notes?,contact?,birthOrder?,position?,fatherId?,motherId?}` | `{success,person,createdParents:[],relationships}`; a name is required; exact duplicates return `409`; missing parents stay missing and no placeholder is created |
| PUT | `/:id` | `person.edit` | editable fields | `{success,person}`; identifying an unknown person keeps its ID and edges; duplicates return `409` |
| DELETE | `/:id` | `person.delete` | — | `{success,message,cascadedRelationships}` |
| POST | `/photo` | `person.edit` | `{treeId,dataUrl}` | `{success,url,...}` or honest `501` when Storage disabled; used before a person is saved |
| POST | `/:id/photo` | `person.edit` | `{dataUrl}` | `{success,person,...}`; validates MIME/magic bytes and 5 MB limit; `501` when Storage disabled |
| DELETE | `/:id/photo` | `person.edit` | — | Deletes the Firebase object and clears `people.photo_url` |
| GET | `/api/people/search` | JWT | `?q=&treeId=&limit=` | `{success,results}`; unknown placeholders excluded until identified |

Generic create/update paths (including `POST /api/members`, `PUT /api/members/:id`, `PUT /api/trees/:id`, `PUT /api/auth/me` and imports) accept only absolute HTTP(S) photo URLs or an empty value; `data:` URLs, non-HTTP(S) schemes, relative URLs, non-strings and values over 2048 characters return `400`. Base64 image bytes are accepted only by the dedicated photo endpoints above.

Instagram is a manual identifier only. KinMap does not scrape Instagram, assume private data, or infer relationships from it.

## Relationships and discovery (`/api/relationships`)

| Method | Path | Auth | Request | Success |
|---|---|---|---|---|
| GET | `/api/trees/:id/relationships` | tree view | — | `{success,relationships}` |
| POST | `/add-family` | `relationship.edit` (+ `person.create` when a new person is named) | `{treeId,subjectId?,relation,relationSide?,relationAge?,person,anchors?}` | `{success,relation,relationLabel,subject,person,createdPeople,relationships}`; 29 supported `relation` keys (below), camelCase and normalized case-insensitively; sparse `anchors[0..3]` keep their indices when earlier entries are `null`; missing required anchors, duplicates, cycles and a second spouse return `409` |
| POST | `/` | `relationship.edit` | `{treeId,source\|sourcePerson\|personA,target\|targetPerson\|personB,relationType,parentRole?,kind?,verified?,lineage?}` | `{success,relationship}`; duplicate returns `409`, including null `parentRole`; both people must belong to the tree |
| DELETE | `/:id` | `relationship.edit` | — | `{success,message}` |
| GET | `/find` | JWT | `?personA=&personB=` | `{success,result}` with full analysis |
| GET | `/shortest-path` | JWT | `?personA=&personB=` | `{success,result}`; primary + all routes |
| GET | `/alternatives` | JWT | `?personA=&personB=` | `{success,routes}` |

### Explicit family additions (`POST /api/relationships/add-family`)

Every relationship option saves real, typed parent/sibling/marriage hops in one Neon transaction. KinMap never invents an unknown person and never writes a direct `uncle`, `aunt`, `nephew`, `niece` or `cousin` shortcut: those terms are derived from the saved lineage. Naming a new intermediate person is allowed and creates a real person row.

- `relation` (camelCase, normalized case-insensitively):
  - Start/direct: `root`, `father`, `mother`, `husband`, `wife`
  - Grandparents: `grandfather`, `grandmother` — require `relationSide:'father'|'mother'`; legacy `intermediate` remains accepted for the parent anchor
  - Children: `son`, `daughter`
  - Siblings: `brother`, `sister`
  - Uncles/aunts: `fathersElderBrother`, `fathersYoungerBrother`, `mothersBrother`, `fathersSister`, `mothersElderSister`, `mothersYoungerSister`
  - Nephews/nieces: `brothersSon`, `brothersDaughter`, `sistersSon`, `sistersDaughter`
  - Named first cousins: `fathersBrothersSon`, `fathersBrothersDaughter`, `fathersSistersSon`, `fathersSistersDaughter`, `mothersBrothersSon`, `mothersBrothersDaughter`, `mothersSistersSon`, `mothersSistersDaughter`
- `person` is `{personId}` (an existing person in the tree) or `{newPerson}` (explicitly named by the caller). `root` creates the first family member from `rootPerson`/`person` and needs no `subjectId`.
- `relationSide` is `'father'|'mother'`: required for grandparents, otherwise optional because the named key carries the side. `relationAge` is `'elder'|'younger'` and is recorded only when explicitly selected or encoded in the key (for example `fathersElderBrother`). It writes `birth_order` on the two compared endpoints; age is never inferred from a name or an unreliable age value.
- `anchors` is an array of up to four indexed entries; `null` means "omitted anchor" and does **not** shift later indices. Each entry is `{role,side?,spec}` where `spec` is `{recorded:true}` (reuse the already-recorded parent), `{personId}` (selected) or `{newPerson}` (explicitly named). Index order: children `[other father, other mother]`; siblings `[shared father, shared mother]`; grandparents `[parent]`; uncles/aunts `[parent]`; nephews/nieces `[sibling]`; cousins `[parent, parent's sibling]`.
- Children accept a known father only, a known mother only, both, or neither; unsupplied parent anchors are skipped rather than invented. Siblings use a shared father and/or mother (full or half siblings) and fall back to a real `sibling` link when parent information is incomplete.
- Required intermediate anchors must be selected or explicitly named; a missing one returns `409` and rolls back the candidate person created in the same request. An ambiguous `{recorded:true}` parent returns `409` with `details.candidates`. Cycles return `409`, duplicate relationships return `409`, and a recorded second spouse returns `409`.
- Success (`201`) includes `subject`, `person`, `createdPeople`, `relationships`, plus `relation` and its human-readable `relationLabel`.

Example — a daughter with a known mother and no invented father (`anchors[0]` is `null`):

```json
{ "treeId": "...", "subjectId": "...", "relation": "daughter",
  "person": { "newPerson": { "originalName": "…", "gender": "female" } },
  "anchors": [null, { "role": "parent", "side": "mother", "spec": { "personId": "..." } }] }
```

Routes are always computed from Neon. Each route carries `lineage`, `color` (`#EF4444` paternal, `#3B82F6` maternal, `#A78BFA` other), ordered `path`, typed `edges`, `steps`, and trilingual `terminology` (English/Tamil/Tanglish with named keys and alternatives from the approved, configurable dictionary). Terminology is directional: A→B and B→A are read from the same edges in opposite directions, including elder/younger reversals. Lineage comes only from typed edges and follows the family branch *before* a sibling hop; parent edges after that hop describe the relative's own parents and do not change the branch. Both paternal and maternal routes are retained when present (paternal is primary), even when one is longer. Ages are never guessed from names. Missing data produces neutral/uncertain results, never a guess. No path returns `No known family connection found.`

## Invitations and collaboration (`/api/invites`)

| Method | Path | Auth | Request | Success |
|---|---|---|---|---|
| GET | `/preview/:token` | none | — | `{success,invite}`; raw token never stored |
| POST | `/accept/:token` | JWT | — | `{success,treeId,role,permissions}`; invitee email must match |
| GET | `/tree/:treeId` | owner/co-owner | — | `{success,invites}` |
| POST | `/tree/:treeId` | `invite.manage` | `{email,role,message?}` | `{success,invite,inviteUrl,emailDelivered}`; roles `viewer`/`editor`/`co-owner` |
| DELETE | `/:id` | `invite.manage` | — | `{success,message}` |
| GET | `/collaborators/:treeId` | tree view | — | `{success,collaborators}` |
| PATCH | `/collaborators/:treeId/:userId` | `invite.manage` | `{role}` | `{success,collaborator}` |
| DELETE | `/collaborators/:treeId/:userId` | `invite.manage` | — | `{success,message}`; active sockets are force-left |

`inviteUrl` defaults to `${FRONTEND_URL}/invite/<raw token>`. If `INVITE_WEBHOOK_URL` is unset, `emailDelivered` is false but the link is still returned.

## Admin (`/api/admin`)

All admin routes require JWT plus the listed role/permission.

| Method | Path | Requirement | Purpose |
|---|---|---|---|
| GET | `/admins` | `main_admin` | List admin records |
| POST | `/admins` | `main_admin` | Create an admin with granular permissions |
| PUT | `/admins/:id/permissions` | `main_admin` | Update permissions/status |
| DELETE | `/admins/:id` | `main_admin` | Remove an admin |
| GET | `/trees`, `/people`, `/relationships` | `audit.view` | Cross-tree audit reads |
| GET | `/stats` | admin role | Real Neon aggregate statistics |
| GET | `/users` | admin role | List users |
| PUT | `/users/:id` | `user.manage` | Update name/email/status/role |
| DELETE | `/users/:id` | `main_admin` | Delete user and dependent rows |
| POST | `/announcements` | admin role | Persist announcement and fan out notifications |
| GET | `/announcements` | admin role | List announcements |
| POST | `/backups` | `settings.manage` | Create backup job + Turso snapshot |
| GET | `/backups` | `settings.manage` | List backup jobs |
| GET | `/backups/:treeId/archive` | `settings.manage` | Explicit read-only archive; response includes `source:'archive'` |
| GET | `/sync/failures` | `settings.manage` | List failed projection events and target statuses |
| POST | `/sync/requeue` | `settings.manage` | Requeue failed events with audit |
| GET | `/import-history`, `/export-history`, `/activity-logs` | `audit.view` | Real history/audit rows |
| GET | `/settings` | `settings.manage` | Read app settings |
| PUT | `/settings` | `settings.manage` | Update app settings |
| PUT | `/transfer-ownership` | admin role | Transfer tree ownership |
| GET | `/dictionary`, `/dictionary/pending` | `dictionary.manage` | Moderation queues |
| POST | `/dictionary/:id/approve`, `/dictionary/:id/reject` | `dictionary.manage` | Review terms with `reviewed_by` |
| POST/PUT/DELETE | `/dictionary` or `/dictionary/:id` | `dictionary.manage` | Dictionary CRUD |

Announcement and backup responses report real `recipientCount`, `delivered`, `job.status`, and `archiveId`; no fabricated counters.

## Public (`/api/public`)

No authentication. Read-only. Privacy fields are filtered by `public_shares.settings`; a share whose `expires_at` has passed returns `410 {success:false,message:"This shared link has expired"}` before any tree, people or relationship rows are read. Non-expired public/unlisted slugs continue to work.

| Method | Path | Success |
|---|---|---|
| GET | `/trees/:slug` | `{success,tree}` |
| GET | `/trees/:slug/people` | `{success,people}` |
| GET | `/trees/:slug/relationships` | `{success,relationships}` |
| GET | `/trees/:slug/export/pdf` | PDF download when downloads are allowed |
| GET | `/trees/:slug/analyze?personA=&personB=` | `{success,result}` |
| GET | `/dictionary` | `{success,terms}` (approved terms only) |

## Dictionary and health

| Method | Path | Success |
|---|---|---|
| GET | `/api/public/dictionary` | `{success,terms}` approved terms; read routes never write |
| GET | `/api/health` | `{status,service,databases:{neon,mongo,turso,firebase,realtime}}`; `neon` is a live SQL query, `mongo` is the live Mongoose connection state, `turso` is a bounded `SELECT 1` archive probe, `firebase` is configuration state (`configured`/`disabled`), and `realtime` reports whether the Socket.io server is attached. `status` is driven by Neon only; a secondary store can be `disconnected` while `status:"ok"`. |

## Socket.io events

Handshake uses `auth: { token }` or `Authorization: Bearer <token>`. The handshake reloads the user from Neon and rejects revoked JWT `jti` values; logout proactively disconnects sockets opened with that token. REST endpoints remain the only writers; Socket.io emits presence, cursors, and post-commit change notifications.

| Event | Direction | Payload |
|---|---|---|
| `tree:join` / `tree:leave` | client → server | `{treeId}`; access is rechecked against Neon |
| `tree:presence` | server → room | `{treeId,users,count}` |
| `tree:changed` | server → room | `{treeId,action,details,actorId,at}` after a committed Neon write |
| `cursor:move` | client → server → room | `{treeId,user,position,nodeId,at}` |
| `user:event` | server → user | `{type,payload,at}` |

## Verification

- `npm run verify:extended-family` (`scripts/verify-extended-family-relationships.mjs`) is a live API + Neon check of the extended Add Family flow. It exercises every child, sibling, uncle/aunt, nephew/niece and named cousin option, asserts real typed hops with no shortcut rows, checks directional trilingual terminology and paternal/maternal colours, and verifies rollback on a missing required anchor plus `409` cycle protection. It uses the same API URL and `DATABASE_URL`/`PGSSLMODE` conventions as the other `verify:*` scripts.
- `npm run verify` includes `verify:extended-family` alongside content checks, tests, smoke, family/projection/realtime/feature verification and the frontend build.
- `npm test` runs the backend tests plus `node scripts/test-relationship-engine.mjs`; the engine suite covers explicit birth-order reversals and all named first-cousin branches with their lineage and colours.
