# KinMap deployment guide

## 1. Architecture

```
Browser ──> Netlify / Vercel / Firebase Hosting (frontend/dist)
        ──> HTTPS API on Render / Railway (/api)
                 ├─> Neon PostgreSQL          AUTHORITATIVE
                 ├─> MongoDB                  derived projections
                 ├─> Turso / libSQL           archives + explicit fallback
                 └─> Firebase                 Google auth, Storage, FCM
```

Neon is the only database allowed to answer relationship queries. MongoDB and Turso are updated asynchronously from Neon's transactional outbox; failures are recorded in `sync_status` and can be retried from the admin API. Never configure either secondary store as a primary source. Details: [`MULTI_DATABASE_ARCHITECTURE.md`](MULTI_DATABASE_ARCHITECTURE.md) and [`../DATABASE_SCHEMA.md`](../DATABASE_SCHEMA.md).

The frontend uses `VITE_API_URL` in production. Locally, Vite proxies `/api` and `/socket.io` to `http://localhost:5000`. Socket.io uses the API origin by default; set `VITE_SOCKET_URL` if the frontend host cannot proxy WebSocket upgrades. `FRONTEND_URL` must exactly match the deployed web origin because it is used for CORS, Socket.io handshake, and invite links.

---

## 2. Neon PostgreSQL (authoritative)

1. Create a Neon project and database (PostgreSQL 15/16 compatible).
2. Copy the pooled connection string into `DATABASE_URL`.
3. Set `PGSSLMODE=require`. Certificate verification is enabled by default; set `PGSSL_REJECT_UNAUTHORIZED=false` only for a documented self-signed/insecure case.
4. On startup the API applies `backend/db/migrations/001_initial.sql` through `005_security.sql` in filename order using a `schema_migrations` checksum ledger. Re-running startup is safe: unchanged migrations are skipped and changed idempotent migrations are re-applied.

Local equivalent:

```bash
npm run db:up
# DATABASE_URL=postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap
# PGSSLMODE=disable
```

---

## 3. MongoDB (secondary)

Create an Atlas cluster or use the local container from `docker-compose.yml`.

```env
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster.mongodb.net/kinmap
MONGODB_DB=kinmap
```

MongoDB is optional at startup, but pending events targeting it remain in `sync_outbox`/`sync_status` until a worker successfully projects them. Never point a relationship query at Mongo.

---

## 4. Turso / libSQL (archive)

```env
TURSO_DATABASE_URL=libsql://your-db.turso.io
TURSO_AUTH_TOKEN=your-token
```

Locally the default is `file:./.data/turso-archive.db`. Turso stores `archived_snapshots`, `backup_metadata`, and explicitly labelled `fallback_datasets` rows. Fallback reads are only available through the admin archive endpoint `GET /api/admin/backups/:treeId/archive` and are returned with `source: 'archive'`.

---

## 5. Firebase

### Backend Admin SDK

```env
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk@your-project-id.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
FIREBASE_STORAGE_BUCKET=your-project-id.firebasestorage.app
```

Keep service-account JSON and private keys out of git. Use a secret manager. With these unset, Firebase is a safe no-op and email/password JWT auth continues to work; photo and FCM endpoints return honest `501`/`skipped` responses instead of pretending success.

Required Firebase setup:
- Enable Email/Password and Google sign-in providers.
- Add the deployed web origin to Authorized Domains.
- Create a Storage bucket and CORS rules that allow the web origin.
- Enable Cloud Messaging and add the web push certificate (VAPID key) to the frontend.

### Frontend Web config

```env
VITE_API_URL=https://your-api.onrender.com/api
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_VAPID_KEY=
```

These are public browser values. Never put Admin SDK credentials or database URLs in `VITE_` variables.

---

## 6. Backend → Render (or Railway)

`render.yaml` uses `npm ci`, `NODE_ENV=production`, `PGSSLMODE=require`, and a generated `JWT_SECRET` (replace with your own managed secret in a real deployment).

Required/variable settings:

| Key | Value |
|---|---|
| `DATABASE_URL` | Neon pooled connection string (**required**) |
| `PGSSLMODE` | `require` |
| `PGSSL_REJECT_UNAUTHORIZED` | `true` unless you explicitly opt out |
| `MONGODB_URI`, `MONGODB_DB` | Optional secondary projection store |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Optional archive store |
| `FIREBASE_*` | Optional but required for Google auth, Storage, and FCM |
| `JWT_SECRET` | Long random value; missing/weak values fail closed in production |
| `JWT_EXPIRES_IN` | `7d` |
| `FRONTEND_URL` | Deployed web origin, no trailing slash |
| `INVITE_WEBHOOK_URL` | Optional; invite URLs are always returned in the API response |
| `MAIN_ADMIN_EMAIL`, `MAIN_ADMIN_PASSWORD` | Initial Main Admin; rotate after first login |
| `NODE_ENV` | `production` |
| `SYNC_INTERVAL_MS` | Outbox worker interval, default `10000` |

Bootstrap once from a machine that can reach Neon:

```bash
cd backend
DATABASE_URL=... MAIN_ADMIN_EMAIL=... MAIN_ADMIN_PASSWORD=... npm run seed
```

Production seeding creates only the Main Admin and dictionary terms. It never creates a demo user or sample tree, regardless of `SEED_DEMO_DATA`.

---

## 7. Frontend → Netlify / Vercel / Firebase Hosting

- **Netlify:** `netlify.toml` sets `base = "frontend"`, `command = "npm run build"`, and `publish = "dist"` (relative to the base directory), with SPA rewrites.
- **Vercel:** `vercel.json` runs `npm --prefix frontend run build` and serves `frontend/dist`.
- **Firebase Hosting:** `firebase.json` serves `frontend/dist` with SPA rewrites. Run `firebase use <project-id>` locally before deploying; project IDs are intentionally not committed.

---

## 8. Post-deploy checklist

- [ ] `GET /api/health` reports `databases.neon: "connected"` and `status: "ok"`
- [ ] `FRONTEND_URL` exactly matches the web origin; CORS and Socket.io handshake succeed
- [ ] `GET /api/health` reports `realtime: "connected"`; Firebase is `configured` only where credentials exist
- [ ] Neon tables through `005_security.sql` exist; `schema_migrations` has five rows
- [ ] Main admin logs in with `MAIN_ADMIN_EMAIL`; password is rotated immediately
- [ ] Google sign-in works when Firebase Web/Admin config is present
- [ ] Member photo upload and avatar upload succeed through Firebase Storage
- [ ] FCM delivery rows in `notification_deliveries` are `sent`/`failed` honestly; no fake success
- [ ] Mongo/Turso report `connected` only when configured; failed events are visible via `GET /api/admin/sync/failures`
- [ ] Announcements and backup jobs work; archive reads are labelled `source: 'archive'`
- [ ] Public tree URL `/shared/<slug>` loads without a token and is read-only
- [ ] Relationship analysis returns both paternal and maternal routes when present
- [ ] `npm run verify` passes against the intended environment (set `API_URL`, `DATABASE_URL`, `MONGODB_URI`, `PGSSLMODE`, etc.)
- [ ] No `.env`, service-account JSON, private key, or JWT secret is committed

---

## 9. Custom domains

Set the custom domain on the frontend and API hosts, then update `FRONTEND_URL` so CORS, invite URLs, and share links use the new origin. Redeploy both services and repeat the post-deploy checklist.
