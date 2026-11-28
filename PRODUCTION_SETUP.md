# KinMap production setup

This document states exactly what must be configured for a real deployment and which behaviors are **credential-gated**. Local verification uses local Postgres/Mongo, a local Turso file, and Firebase disabled; it does not prove hosted services work.

## 1. Required services

| Service | Role | Required for |
|---|---|---|
| Neon PostgreSQL | Authoritative database | All real usage. The API refuses to start in production without `DATABASE_URL`. |
| Render/Railway or equivalent | API host | REST + Socket.io |
| Netlify/Vercel/Firebase Hosting | Web host | Frontend static build |
| Firebase Auth | Identity | Google sign-in. Email/password JWT works without it. |
| Firebase Storage | Files | Member/avatar photos. Photo endpoints return `501` when unconfigured. |
| Firebase Cloud Messaging | Push | Notification delivery. Delivery rows are `skipped`/`failed` honestly when unconfigured. |
| MongoDB Atlas | Derived projections | Visualization snapshots/graph docs. Optional, but outbox events remain pending/failed until configured. |
| Turso | Archive | Backup jobs and explicit archive reads. Optional. |

## 2. Backend secrets

Set these in the API host's secret manager, not in committed files:

```env
NODE_ENV=production
DATABASE_URL=postgresql://USER:PASSWORD@HOST/kinmap   # Neon pooled URL
PGSSLMODE=require
JWT_SECRET=<long-random-value>
JWT_EXPIRES_IN=7d
FRONTEND_URL=https://your-web-origin
MAIN_ADMIN_EMAIL=you@example.com
MAIN_ADMIN_PASSWORD=<strong-password>
```

Optional secondary services:

```env
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster.mongodb.net/kinmap
MONGODB_DB=kinmap
TURSO_DATABASE_URL=libsql://your-db.turso.io
TURSO_AUTH_TOKEN=<token>
FIREBASE_PROJECT_ID=<project-id>
FIREBASE_CLIENT_EMAIL=firebase-adminsdk@<project-id>.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
FIREBASE_STORAGE_BUCKET=<project-id>.firebasestorage.app
INVITE_WEBHOOK_URL=<optional-https-hook>
SYNC_INTERVAL_MS=10000
# Optional Neon-only revocation cleanup: enabled by default, 1h startup+interval sweep.
REVOKED_TOKEN_CLEANUP_ENABLED=true
REVOKED_TOKEN_CLEANUP_INTERVAL_MS=3600000
```

Security rules:
- Missing or weak `JWT_SECRET` fails closed in production.
- `PGSSL_REJECT_UNAUTHORIZED=true` is the default posture. Set it to `false` only for an explicitly reviewed self-signed case.
- The initial Main Admin is created only from `MAIN_ADMIN_*`; registration cannot elevate role.
- Production creates no demo user/tree. The API bootstraps the Main Admin and backfills missing dictionary keys at startup; the optional seed script does the same without demo data.
- Any Firebase service-account JSON or `.env` file present locally must remain untracked. If a key was ever committed or exposed, rotate it before launch.

## 3. Frontend configuration

```env
VITE_API_URL=https://your-api-host/api
VITE_SOCKET_URL=                       # optional; defaults to API origin
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_VAPID_KEY=
```

Firebase Web config values are public by design. Never put Admin SDK credentials, `DATABASE_URL`, or `JWT_SECRET` in a `VITE_` variable.

## 4. Deploy steps

1. Create Neon, MongoDB Atlas, Turso and Firebase projects.
2. Configure Firebase: Email/Password + Google providers, authorized web domain, Storage bucket/CORS, and FCM web push certificate.
3. Set backend secrets on the API host. `render.yaml` is a starting point; use `npm ci` and `npm start`.
4. Set frontend env vars on the web host. Netlify publishes `dist` relative to `base = "frontend"`.
5. Deploy API first. On startup it runs migrations 001–007 through the `schema_migrations` ledger, starts the bounded expired-revocation sweep, backfills dictionary keys, and bootstraps the Main Admin.
6. If startup seeding is needed, run `npm --prefix backend run seed` once with production `DATABASE_URL` and `MAIN_ADMIN_*`.
7. Deploy frontend.
8. Rotate the bootstrap Main Admin password after first login.

## 5. Production verification checklist

Run these against the deployed environment. Record actual outputs; do not mark a check passed without evidence.

```bash
curl -fsS https://your-api-host/api/health
npm run verify                 # full chain with API_BASE/API_URL, DATABASE_URL, MONGODB_URI, TURSO_* pointed at production
npm run verify:family          # focused live API/Neon check for the original explicit relationship flow
npm run verify:extended-family # focused live API/Neon check for every extended Add Family Member option
```

`verify:extended-family` creates a temporary account and tree through the API, writes every extended relationship through `/api/relationships/add-family`, re-reads them through the API and directly from Neon, then deletes the tree. It uses no mocks or simulated successes. Do not mark it passed without the actual output; see [`PROJECT_AUDIT.md`](PROJECT_AUDIT.md) H6 for the latest local result and H7 for the fixed grandparent reconciliation path re-verified by `verify:family` in the full chain.

Expected evidence:
- `/api/health`: `status: "ok"`, `databases.neon: "connected"`, `mongo`/`turso` `connected` when those optional stores are live, `realtime: "connected"`. `status` follows Neon only; a secondary store may legitimately read `disconnected`.
- Firebase reported `configured` wherever Google auth/Storage/FCM are expected; `disabled` only where intentionally unused.
- Google sign-in returns a KinMap JWT after Firebase verifies `email_verified`.
- Invalid Firebase ID token is rejected with `401`; Firebase-unconfigured login is rejected with `401`, never a fake local user.
- Member photo and avatar upload produce Firebase Storage URLs; replacing/deleting removes the old KinMap object.
- With FCM unconfigured, `notification_deliveries` rows are `skipped` or `failed`, never falsely `sent`.
- With FCM configured, a targeted user receives a push and the corresponding delivery row is `sent`.
- Mongo and Turso events settle; failures appear in `GET /api/admin/sync/failures` and can be retried via `POST /api/admin/sync/requeue`.
- Admin announcements, backup jobs, and `GET /api/admin/backups/:treeId/archive` work; archive reads include `source: 'archive'`.
- Cross-tree search without a `tree_links` row returns the explicit link-required error; adding the link allows the search.
- Both paternal and maternal routes appear in relationship analysis when present, with `#EF4444` and `#3B82F6`; paternal is primary, and cousin routes through a father’s sister or mother’s brother keep the correct family side.
- Extended Add Family Member options save only real typed parent/sibling/marriage rows: no `uncle`/`aunt`/`nephew`/`niece`/`cousin` shortcuts, no newly invented unknown placeholders, and honest `409`s for missing required intermediates, duplicates, cycles, and second marriages.
- Elder/younger choices are explicit `birth_order` values; terminology is directional and available in English, Tamil, and Tanglish from the approved configurable dictionary, with no inference from names or approximate age.
- Public share URLs load without a token, are read-only, and reject expired slugs with `410` before reading any tree data. A future ISO expiry (or `null` to clear) can be set through `POST /api/trees/share/:id`.
- No demo credentials, sample tree, private key or JWT secret is present in the deployed frontend bundle or repository.

## 6. Operational notes

- Outbox events are retried with backoff. Failed events are retained and visible to admins; they are never silently discarded. Link removal now enqueues `tree.unlinked` atomically with the Neon delete.
- Mongo caches and Turso archives are never consulted for relationship answers or authorization. `tree_members` and `admin_permissions` are legacy tables documented as non-authoritative by migration 006.
- Logout idempotently revokes the current JWT `jti`; a password change revokes every *other* live session in `revoked_tokens` and disconnects their sockets. Revoked tokens stay denied until expiry. The Neon-only cleanup sweep deletes only rows whose `expires_at <= now()`; check its startup log line and tune `REVOKED_TOKEN_CLEANUP_*` if needed.
- The global REST limiter defaults to 300 requests per 15 minutes per client IP in production; development defaults to 2000 so repeated `npm run verify` runs do not exhaust a shared localhost bucket. `GENERAL_RATE_LIMIT` overrides both. Behind a load balancer or proxy, configure Express `trust proxy` correctly or all clients will share a single bucket.
- Generic create/update paths reject inline base64 photo data; only the dedicated photo endpoints accept image bytes (PNG/JPEG/WebP, magic-byte validated, 5 MB). Legacy inline-base64 values already in a database are not retroactively cleaned — audit and migrate them separately if present.
- Imports accept JSON or a bounded 10 MB multipart `.json`/`.kinmap` upload and are throttled; JSON bodies are capped at 6 MB.
- Add monitoring for `/api/health`, `sync_outbox.status='failed'`, `notification_deliveries.status='failed'`, and 5xx rates.
- Back up Neon independently. Backup jobs in KinMap record restore points but do not replace database-level backups.
