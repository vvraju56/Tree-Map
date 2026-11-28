# KinMap — Shared Implementation Contract

This document is the single source of truth for the KinMap rebuild. Both `backend/` and `frontend/` implement exactly this contract.

Brand: **KinMap** · Accent `#3b82f6` (the earlier pink accent is superseded) · Dark glassmorphism · © 2026 KinMap. Made with ❤️ by VV.

---

## 1. Database (Neon PostgreSQL authoritative)

> This section describes the public data shape. Storage ownership, outbox flow and secondary projections are defined in [`MULTI_DATABASE_ARCHITECTURE.md`](MULTI_DATABASE_ARCHITECTURE.md). MongoDB and Turso are never authoritative.

All IDs are application-generated 21-character strings and are identical in Neon, Mongo/Turso projections, exports and API responses. Repositories return `id` and camelCase fields; `_id` is included as a compatibility alias.

### users / user_profiles
```js
{
  id, firebaseUid: String|null, name, email (unique, lowercase),
  passwordHash: String|null, role: 'user'|'admin'|'main_admin',
  status: 'active'|'suspended', version, createdAt, updatedAt,
  profile: {
    avatarUrl: String|null, language: 'all'|'english'|'tamil'|'tanglish',
    settings: Object, contact: Object
  }
}
```
The main admin is created/promoted only from `MAIN_ADMIN_EMAIL` / `MAIN_ADMIN_PASSWORD` on the server.

### family_trees
```js
{
  id, title, description, ownerId,
  visibility: 'public'|'unlisted'|'private',
  publicSlug: String|null,
  settings: {
    showBirthDate, showPhoto, showContact,
    allowDownload, allowPublicRelationshipSearch
  },
  sourceTreeId: String|null, importedFrom: Object|null,
  version, createdAt, updatedAt
}
```

### people
```js
{
  id, treeId,
  originalName, nickname, displayName,
  instagramUsername: String|null,
  gender: 'male'|'female'|'other'|null, birthDate: String|null,
  birthOrder: Number|null, photo: String|null, notes, contact: Object,
  position: { x, y },
  isUnknown: Boolean, unknownKind: String|null,
  verified: Boolean, createdBy, version, createdAt, updatedAt
}
```
Rules: every new person requires `originalName` OR `nickname` supplied by an admin. KinMap never auto-generates `isUnknown:true` parents or placeholder boxes; existing legacy unknown rows are preserved and can be identified by editing them in place. Unknown people are excluded from `/api/people/search` until identified. Editing an unknown person keeps the same `id` and all relationships. Never infer gender from a name.

### relationships
```js
{
  id, treeId, personA, personB,
  relationshipType: 'father'|'mother'|'son'|'daughter'|'brother'|'sister'|
     'husband'|'wife'|'grandfather'|'grandmother'|'uncle'|'aunt'|'cousin'|
     'parent'|'spouse'|'sibling'|'other',
  parentRole: 'father'|'mother'|null,
  lineage: 'paternal'|'maternal'|'other'|'unknown'|null,
  kind: 'blood'|'marriage'|'adoption'|'step'|'social'|'unknown',
  verified: Boolean, version, createdAt, updatedAt
}
```
Null-safe uniqueness via `uq_relationship_nullsafe(tree_id, person_a, person_b, relationship_type, COALESCE(parent_role,''))` — this prevents duplicate spouse/sibling/cousin edges where `parentRole` is NULL.

### Other authoritative tables
`tree_members`, `tree_permissions`, `tree_invitations`, `admins`, `admin_permissions`, `public_shares`, `activity_logs`, `import_history`, `export_history`, `relationship_calculation_history`, `sync_outbox`, `sync_status`, and the language dictionary.

`tree_invitations` stores a SHA-256 hash of the acceptance token, never the raw token. Pending invitations are unique per `(tree_id, email)`. Accepting an invitation creates `tree_permissions` rows in the same Neon transaction. Roles grant these tree-scoped permissions:

| Role | Permissions |
|---|---|
| `viewer` | `tree.view` |
| `editor` | `tree.view`, `tree.edit`, `tree.download`, `person.create`, `person.edit`, `person.delete`, `relationship.edit`, `unknown.manage` |
| `co-owner` | all editor permissions plus `tree.upload`, `tree.publish`, `invite.manage` |

---

## 2. Response envelope

Every route returns `{ success: true, ...payload }` or `{ success:false, message }`. Errors use appropriate HTTP status codes.

## 3. Auth & permissions

JWT in `Authorization: Bearer <token>`. `protect` → `req.user`. `requireRole(...roles)`, `requirePermission(key)`.
`main_admin` bypasses all permission checks. `admin` can only do what `permissions` allows. Public endpoints need no token and are strictly read-only. Ownership is checked on every tree/member/relationship mutation.

Permission keys: `tree.create`, `tree.edit`, `tree.delete`, `tree.publish`, `tree.download`, `tree.upload`, `tree.view`, `invite.manage`, `person.create`, `person.edit`, `person.delete`, `relationship.edit`, `unknown.manage`, `dictionary.manage`, `admin.manage`, `user.manage`, `audit.view`, `settings.manage`.

Tree-scoped grants are checked in Neon on every protected tree/member/relationship/export request. Owners and `main_admin` are unrestricted; collaborators only receive the permissions attached to their grant. Public invitations are capabilities: the raw token appears only in the invite URL, and the signed-in acceptor's email must match the invited email.

## 4. API routes

### Auth
`POST /api/auth/register` `{name,email,password}` → `{token,user}` (role is always `user`)
`POST /api/auth/login` `{email,password}` → `{token,user}`
`POST /api/auth/firebase` `{idToken}` → `{token,user}` (Google ID token verified by Firebase Admin; `email_verified` required; honest `401` when Firebase is unconfigured)
`GET  /api/auth/me` → `{user}`
`PUT  /api/auth/me` → `{user}` (API result authoritative)
`PUT  /api/auth/settings` `{settings?}` → `{settings}`
`POST /api/auth/password` `{currentPassword,newPassword}` → `{message}`
`POST /api/auth/fcm-token` `{fcmToken,platform?}` → `{settings,tokenCount}` (normalized `device_tokens` row)
`POST /api/auth/photo` `{dataUrl}` → Firebase Storage URL or honest `501`
`POST /api/auth/logout` → `{message}` (revokes the presented JWT `jti`)

### Trees
`GET /api/trees` → `{trees:[{id,title,description,visibility,publicSlug,memberCount,relationshipCount,createdAt,updatedAt,sourceTreeId}]}`
`POST /api/trees` `{title,description?}` → `{tree}`
`GET /api/trees/:id` → `{tree:{id,title,description,visibility,publicSlug,settings,permissions:[caller's tree-scoped grants],people:[],relationships:[],...}}`
`PUT /api/trees/:id` `{title?,description?,visibility?,people?,relationships?}` → `{tree}` (change visibility/slug/share settings via `POST /api/trees/share/:id`)
`DELETE /api/trees/:id` → `{message}`
`POST /api/trees/share/:id` `{visibility,settings?}` → `{tree,url}`
`POST /api/trees/import/preview` JSON `{payload}` or multipart `.json`/`.kinmap` file → `{preview:{title,people,relationships,unknownPeople,generations,sourceOwner,sourceTreeId}}`
`POST /api/trees/import` JSON `{payload,title?}` or multipart file upload → `{tree}` (always creates a **new independent** tree with `sourceTreeId` metadata; malformed/oversized uploads return 400/413)
`GET /api/trees/:id/export?format=json|kinmap` → file download (schemaVersion, exportDate, no credentials)
`GET /api/trees/:id/export/pdf` → PDF
`GET /api/trees/:id/export/png` → server-rendered PNG file download (via `sharp`)
`GET /api/trees/:id/links` → `{links:[{id,treeId,title,createdBy,createdAt}]}`
`POST /api/trees/:id/links` `{treeId}` → `{link}`; an existing link returns the existing row with `alreadyLinked:true`; both trees must be readable by the caller
`DELETE /api/trees/:id/links/:linkedTreeId` → `{message}`

### Members
`GET /api/trees/:id/people` → `{people}`
`POST /api/members` `{treeId,originalName,nickname?,gender?,birthDate?,instagramUsername?,photo?,notes?,contact?,birthOrder?,position?,fatherId?,motherId?}` → `{person,createdParents:[],relationships:[]}` (`photo` must be an absolute HTTP(S) URL; inline base64 is rejected; missing parents stay missing)
`PUT /api/members/:id` same editable fields → `{person}`
`DELETE /api/members/:id` → `{message,cascadedRelationships}`
`POST /api/members/photo` `{treeId,dataUrl}` → Firebase Storage URL or honest `501`
`POST /api/members/:id/photo` `{dataUrl}` → `{person}` or honest `501`
`DELETE /api/members/:id/photo` → `{person}` with photo URL cleared and Storage object deleted

### Relationships
`GET /api/trees/:id/relationships` → `{relationships}`
`POST /api/relationships/add-family` `{treeId,subjectId?,relation,relationSide?,relationAge?,person,anchors?}` → `{relation,relationLabel,subject,person,createdPeople,relationships}`; 29 camelCase `relation` keys, normalized case-insensitively (full list below); sparse `anchors[0..3]` keep their indices when earlier entries are `null`; legacy `intermediate` remains accepted for grandparents; husband/wife are marriage-only and KinMap records one spouse per person (second marriage returns `409`)

Explicit Add Family rules (one Neon transaction, no invented people):
- Keys: `root`, `father`, `mother`, `husband`, `wife`, `grandfather`, `grandmother`, `son`, `daughter`, `brother`, `sister`, `fathersElderBrother`, `fathersYoungerBrother`, `mothersBrother`, `fathersSister`, `mothersElderSister`, `mothersYoungerSister`, `brothersSon`, `brothersDaughter`, `sistersSon`, `sistersDaughter`, `fathersBrothersSon`, `fathersBrothersDaughter`, `fathersSistersSon`, `fathersSistersDaughter`, `mothersBrothersSon`, `mothersBrothersDaughter`, `mothersSistersSon`, `mothersSistersDaughter`.
- `person` is `{personId}` or `{newPerson}`; `root` creates the first member from `rootPerson`/`person` without a `subjectId`. `relationSide:'father'|'mother'` is required for grandparents and optional elsewhere. `relationAge:'elder'|'younger'` is stored only when explicitly chosen or encoded in the key; it writes `birth_order` on the compared endpoints and is never inferred from names or unreliable age.
- Each anchor is `{role,side?,spec}` with `spec` `{recorded:true}`, `{personId}` or `{newPerson}`; indexed order is `[other father, other mother]` for children, `[shared father, shared mother]` for siblings, `[parent]` for grandparents/uncles/aunts, `[sibling]` for nephews/nieces, and `[parent, parent's sibling]` for cousins. `null` entries are omitted anchors and do not shift later indices.
- Children allow father, mother, both or neither known parent; missing parents are skipped, never invented. Siblings allow full/half via a shared father and/or mother and fall back to a real `sibling` link when parent data is incomplete.
- Uncle/aunt/nephew/niece/cousin options write only typed parent/sibling/marriage hops; there are no direct shortcut rows for those terms. Required intermediates must be selected or explicitly named: a missing one returns `409` and rolls back the candidate person, as do cycles and duplicate relationships.

`POST /api/relationships` `{treeId,source,target,relationType,parentRole?,kind?,verified?,lineage?}` → `{relationship}`
`DELETE /api/relationships/:id` → `{message}`
`GET /api/people/search?q=&treeId=&limit=` → `{results:[{id,displayName,originalName,nickname,photo,instagramUsername,treeId,isUnknown}]}`
`GET /api/relationships/find?personA=&personB=` → `{result}` (full analysis object below)
`GET /api/relationships/shortest-path?personA=&personB=` → `{result}` (same analysis; primary + routes)
`GET /api/relationships/alternatives?personA=&personB=` → `{routes}`

### Collaboration / invites
`GET  /api/invites/tree/:treeId` → `{invites}` (owner or `invite.manage` grant; Main Admin bypasses)
`POST /api/invites/tree/:treeId` `{email,role,message?}` → `{invite,inviteUrl,emailDelivered}`
`DELETE /api/invites/:id` → `{message}`
`GET  /api/invites/preview/:token` → `{invite:{treeId,treeTitle,role,email,invitedByName,message,expiresAt}}` (no auth)
`POST /api/invites/accept/:token` → `{treeId,role,permissions}` (auth; email must match)
`GET  /api/invites/collaborators/:treeId` → `{collaborators}`
`PATCH /api/invites/collaborators/:treeId/:userId` `{role}` → `{collaborator}`
`DELETE /api/invites/collaborators/:treeId/:userId` → `{message}`

`inviteUrl` defaults to `${FRONTEND_URL}/invite/<token>`. Email delivery is optional via `INVITE_WEBHOOK_URL`; the link is always returned so it can be copied manually.

### Admin
`GET /api/admin/admins` → `{admins}` (main_admin only)
`POST /api/admin/admins` `{name,email,password?,permissions?}` → `{admin,temporaryPassword?}`; the UI must show the generated password once
`PUT /api/admin/admins/:id/permissions` `{permissions?,status?}` → `{admin}`
`DELETE /api/admin/admins/:id` → `{message}`
`GET /api/admin/stats` → `{stats:{trees,people,relationships,unknownPeople,publicTrees,privateTrees,admins,users}}`
`GET /api/admin/users` → `{users}`
`GET /api/admin/activity-logs` → `{logs}`
`GET /api/admin/settings` → `{settings}`
`PUT /api/admin/settings` `{settings}` → `{settings}`
`POST /api/admin/announcements` `{title,body,audience}` → `{announcement,recipientCount,delivered}`
`GET /api/admin/announcements` → `{announcements}`
`POST /api/admin/backups` `{treeId}` → `{job}` with real `status` and `archiveId`
`GET /api/admin/backups?treeId=` → `{jobs}`
`GET /api/admin/backups/:treeId/archive` → `{source:'archive',archive}`
`GET /api/admin/sync/failures` → `{failures}`
`POST /api/admin/sync/requeue` `{eventId?,limit?}` → `{success,requeued,events}`
`PUT /api/admin/transfer-ownership` `{treeId,newOwnerId}` → `{tree}`
`GET /api/admin/dictionary` → `{terms}` (all terms for moderation; public reads only approved terms via `/api/public/dictionary`)
`POST /api/admin/dictionary` `{...term}` → `{term}`
`PUT /api/admin/dictionary/:id` `{...term}` → `{term}`
`DELETE /api/admin/dictionary/:id` → `{message}`

### Public (no auth, read-only)
`GET /api/public/trees/:slug` → `{tree:{id,title,description,visibility,...}}`
`GET /api/public/trees/:slug/people` → `{people}` (privacy fields filtered by settings)
`GET /api/public/trees/:slug/relationships` → `{relationships}`
`GET /api/public/trees/:slug/export/pdf` → PDF download (honours share settings)
`GET /api/public/trees/:slug/analyze?personA=&personB=` → `{result}`
`GET /api/public/dictionary` → `{terms:[...approved]}`

### Health
`GET /api/health` → `{status:'ok',service:'kinmap',databases:{neon,mongo,turso,firebase,realtime}}`

### Socket.io realtime
Handshake: `auth: { token: <JWT> }` (or `Authorization: Bearer <token>`). The server reloads the user from Neon, rejects revoked JWT `jti` values, and joins them to `user:<userId>`. `tree:join {treeId}` re-checks Neon access before joining `tree:<treeId>`; `tree:leave {treeId}` removes the socket. Removing a collaborator force-leaves their active sockets; logout disconnects sockets for the revoked token.

| Event | Direction | Payload |
|---|---|---|
| `tree:presence` | server → room | `{treeId,users:[{id,name,email}],count}` |
| `tree:changed` | server → room | `{treeId,action,details,actorId,at}` |
| `user:event` | server → user | `{type,payload,at}` |
| `cursor:move` | client → server → room | `{treeId,user,position,nodeId,at}` |

REST endpoints remain the only writers. `tree:changed` is emitted **after** a successful Neon mutation; clients refresh from `/api/trees/:id` and suppress the autosave echo. Actions include `tree.updated`, `tree.deleted`, `tree.sharing`, `person.created`, `person.updated`, `person.deleted`, `relationship.created`, `relationship.deleted`, `invite.created`, `invite.revoked`, `collaborator.joined`, `collaborator.updated`, `collaborator.removed`.

---

## 5. Relationship analysis result (authoritative shape)

```js
{
  found: true,
  personA: { id, displayName, photo, gender },
  personB: { id, displayName, photo, gender },
  primary: Route | null,
  paternal: Route | null,
  maternal: Route | null,
  additional: [Route],
  allRoutes: [Route],
  sharedEdges: [edgeId],
  message: 'Relationship found' | 'No known family connection found.'
}
```

```js
Route = {
  id: 'lineage|index',
  lineage: 'paternal'|'maternal'|'other'|'unclassified',
  color: '#EF4444'|'#3B82F6'|'#A78BFA',   // paternal red, maternal blue, other purple
  path: [personId, ...],                    // ordered A → B, node ids
  edges: [{ id, from, to, relationshipType, parentRole, kind, lineage, label }],
  steps: Number,                            // edges.length
  terminology: {
    english: String, tamil: String, tanglish: String, alternatives: [String],
    key: String, uncertain: Boolean
  },
  explanation: { english: String, tamil: String, tanglish: String },
  confidence: 'high'|'medium'|'low',
  caveats: [String]
}
```

### Algorithm requirements
- Build a typed, bidirectional graph. BFS enumerates **all shortest paths** (not just one) with cycle avoidance, capped at e.g. 2000 paths / depth 12.
- Compute terminology **separately** from graph distance using path steps + gender + explicit birth order. `birth_order` on the compared endpoints is written only when `relationAge` is explicitly selected (or encoded in an age-bearing key); never infer age from names or unreliable age values. Use neutral terms and mark uncertain when unknown.
- Classify lineage from typed edges (`parentRole:'father'` → paternal, `'mother'` → maternal; explicit `lineage` field wins; otherwise `unclassified`). Never classify using a person's gender or graph length alone. A sibling hop is the branch point: the typed parent edge **before** it sets the family side (for nephew/niece routes, the first parent edge after it). Parent edges after the sibling hop describe that branch member's own children and must not flip or block the branch; paternal is `#EF4444`, maternal is `#3B82F6`.
- Find the shortest paternal route and shortest maternal route independently, even when one is longer. Show both and retain both in `allRoutes`. Do not discard valid routes.
- Paternal route is primary when it exists; otherwise maternal; otherwise shortest unclassified route.
- Directional: A→B and B→A recalculate terminology from the same edges (father ↔ son/daughter, annan ↔ thambi, elder ↔ younger reversals, etc.).
- Do not treat unverified/social edges as confirmed family facts; mark confidence lower and add caveats.
- Tamil/Tanglish terms and named keys must come from the dictionary module, with approved admin dictionary overrides and alternatives where regional variants exist.

### Tamil dictionary keys (minimum)
`father, mother, son, daughter, paternalGrandfather, paternalGrandmother, maternalGrandfather, maternalGrandmother, fathersElderBrother, fathersElderBrothersWife, fathersYoungerBrother, fathersYoungerBrothersWife, fathersSister, fathersSistersHusband, mothersBrother, mothersBrothersWife, mothersSister, mothersElderSister, mothersYoungerSister, mothersSistersHusband, brothersSon, brothersDaughter, sistersSon, sistersDaughter, fathersBrothersSon, fathersBrothersDaughter, fathersSistersSon, fathersSistersDaughter, mothersBrothersSon, mothersBrothersDaughter, mothersSistersSon, mothersSistersDaughter, elderBrother, youngerBrother, elderSister, youngerSister, youngerSisterColloquial, wife, husband, elderBrothersWife, youngerBrothersWife, wifesBrother, wifesSister, husbandsBrother, husbandsSister, fatherInLaw, motherInLaw, firstCousin, secondCousin, nephew, niece, grandfather, grandmother, greatGrandfather, greatGrandmother, unknown`

---

## 6. Export file format (`.kinmap` / JSON)

```js
{
  format: 'kinmap', schemaVersion: 1, exportDate: ISO,
  tree: { title, description, visibility, settings, sourceTreeId, importedFrom },
  people: [ Person ],
  relationships: [ Relationship ],
  layout: { [personId]: {x,y} },
  metadata: { exportedBy, generatedBy: 'KinMap', peopleCount, relationshipCount }
}
```
Never include password hashes or tokens.

---

## 7. Frontend routes & store

Routes: `/`, `/login`, `/register`, `/dashboard`, `/trees`, `/trees/:id`, `/public/:slug` and `/shared/:slug` (public, read-only), `/public/preview/:slug` (read-only preview with canonical link), `/invite/:token`, `/connect` (two-person search), `/admin` (+ nested sections via `?section=`), `/settings`.

Zustand stores: `authStore` (user, token, login/register/logout/initAuth, language preference), `treeStore` (trees, currentTree, fetch/create/save/delete/share/import), `searchStore` (recent searches, history, clearHistory), `uiStore` (theme/UI state).

Services: `api.js` axios instance with token interceptor from `localStorage['kinmap-auth']`, 401 handling.

Key components: `Footer`, `Sidebar`, `Topbar`, `BackgroundBlobs`, `PersonNode` (blue glow, custom handles), `UnionNode`, `ConnectionSearch`, `RelationshipResult`, `RouteComparison`, `RouteLegend`, `PersonDrawer`, `PersonModal` (auto parent creation, name validation), `RelationshipModal`, `ShareDialog`, `ImportDialog`, `ExportMenu`, `EmptyState`, `Skeleton`, `StatCard`, `AdminGuard`.

Language selector options: All / English / தமிழ் / Tanglish. Persist in user settings and localStorage.

Route highlighting on canvas: paternal `#EF4444`, maternal `#3B82F6`, other `#A78BFA`; unrelated nodes faded via opacity 0.25; animated edges; `fitView` on selection.

---

## 8. Security
Helmet, CORS from `FRONTEND_URL`, rate limiting (general 300, failed auth 20, invites 60, public 180, sharing 60, imports 30 per 15 min), recursive input sanitizer, parameterized SQL, validation middleware, 6 MB JSON body limit and 10 MB multipart import cap (photo bytes capped at 5 MB with magic-byte checks), bcrypt 12 rounds, JWT expiry + `jti` revocation (HTTP and Socket.io), ownership/role checks server-side, public routes read-only, file-type/size validation on import, audit logging of important actions. Secondary stores use transactional, version-guarded projections and never override Neon.

## 9. Env vars
Backend: `DATABASE_URL, PGSSLMODE, PGSSL_REJECT_UNAUTHORIZED, PGPOOL_MAX, MONGODB_URI, MONGODB_DB (scripts only), TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_STORAGE_BUCKET, PORT, JWT_SECRET, JWT_EXPIRES_IN, FRONTEND_URL, INVITE_WEBHOOK_URL, MAIN_ADMIN_EMAIL, MAIN_ADMIN_PASSWORD, SEED_DEMO_DATA, DEMO_EMAIL, DEMO_PASSWORD, SYNC_INTERVAL_MS, NODE_ENV, API_URL/API_BASE (scripts only)`

Frontend: `VITE_API_URL, VITE_SOCKET_URL, VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_STORAGE_BUCKET, VITE_FIREBASE_MESSAGING_SENDER_ID, VITE_FIREBASE_APP_ID, VITE_FIREBASE_VAPID_KEY`

---

## 10. Verification

- `npm run verify:extended-family` runs `scripts/verify-extended-family-relationships.mjs` against a live API and Neon. It covers every extended Add Family option, checks that only real parent/sibling links are saved (no uncle/aunt/nephew/niece/cousin shortcuts), verifies directional trilingual terminology and paternal/maternal colours, and asserts `409` rollback on a missing required anchor and on cycles. It is included in `npm run verify`.
- `npm test` runs the backend tests plus `node scripts/test-relationship-engine.mjs`; the engine tests cover explicit birth-order reversals and all named first-cousin branches with lineage/colour assertions.
