# KinMap — Visual Family Tree & Relationship Roadmap

> **Your family, beautifully connected.** Build a family tree visually, connect people with typed relationships, and discover how any two people are related in English, Tamil, and Tanglish — with paternal and maternal routes shown together.

KinMap is a database-backed full-stack genealogy platform. React + Vite provide the canvas, Express provides the authoritative REST API, and **Neon PostgreSQL is the single source of truth**. MongoDB stores derived visualization projections, Turso stores archives and explicitly labelled read-only fallback datasets, and Firebase provides optional Google sign-in, Storage uploads, and FCM notifications. Hosted production behavior that requires real credentials is listed in [`PRODUCTION_SETUP.md`](PRODUCTION_SETUP.md) and [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md); do not treat credential-gated features as verified until they are exercised against your own deployed services.

Brand accent: `#3b82f6` · soft `#93c5fd` · deep `#2563eb`. Relationship routes use `#EF4444` (paternal), `#3B82F6` (maternal), and `#A78BFA` (unclassified/other). The earlier pink accent specification is superseded.

---

## Data ownership

| Store | Responsibility | Authority |
|---|---|---|
| Neon PostgreSQL | Users, trees, people, relationships, permissions, shares, invitations, admins, logs, history, outbox | **Authoritative** |
| MongoDB | Visualization snapshots, graph documents, import staging, relationship cache | Derived only |
| Turso / libSQL | Historical snapshots, backup metadata, explicit read-only fallback data | Derived only |
| Firebase | Google Authentication, Storage, FCM | Identity/files only |

Permanent writes commit to Neon first. An atomic transactional outbox projects changes to MongoDB/Turso with retries, idempotency, and version guards. Relationship queries always read Neon; caches and archives never override authoritative data. See [`docs/MULTI_DATABASE_ARCHITECTURE.md`](docs/MULTI_DATABASE_ARCHITECTURE.md) and [`DATABASE_SCHEMA.md`](DATABASE_SCHEMA.md).

---

## Features

### Core
- JWT/Google authentication, protected routes, bcrypt password hashing, idempotent revocation on logout, and revocation of all other sessions on password change
- Visual tree editor with drag/drop, zoom/pan, auto-save, undo/redo, and timeline view
- Typed relationships and cycle-safe BFS relationship discovery
- Legacy unknown placeholders are preserved and can be identified later; the Add Family Member flow never invents new ones
- Search by name, nickname, Instagram identifier, or profile ID; unknown placeholders are excluded from general search until identified
- Member photos uploaded to Firebase Storage through validated backend endpoints — never persisted as inline base64
- Export to `.kinmap`, JSON, PDF, and PNG; imports always create independent trees
- Public/unlisted/private sharing with slugs, optional expiry (`410` after expiry), QR codes, and WhatsApp/Telegram links; public viewers are read-only

### Add Family Member
- The UI offers grouped buttons: **Direct & grandparents** (Father, Mother, Husband, Wife, Grandfather, Grandmother), **Children** (Son, Daughter), **Siblings** (Brother, Sister), **Uncle** (3 options), **Aunt** (3 options), **Nephew & niece** (4 options), and **Cousins** (all 8 father’s/mother’s brother/sister son/daughter paths)
- Every option writes real typed parent, sibling, or marriage lineage in one Neon transaction. Uncle, aunt, nephew, niece, and cousin terms are derived from that lineage — never stored as shortcut rows
- Missing parents and intermediate relatives are optional only where marked; required ones must be selected or explicitly named. KinMap never invents an unknown person, while preserving legacy unknown rows already in the tree
- Search by name or Instagram username to select an existing person or create a new one; Instagram is entered manually and never scraped. An explicit confirmation is required before saving
- Elder/younger is entered explicitly and written to `birth_order`; terminology uses only recorded birth dates/`birth_order` and explicit gender/relationship types. Names, free-form age, and guessed age order are never used
- Saving returns the authoritative rows from Neon; the editor merges them immediately, clears stale analyses, and collaborator changes refetch from Neon through socket events

### Relationship discovery
- Paternal (`#EF4444`) and maternal (`#3B82F6`) routes are computed independently and both are returned when present; paternal is primary when both exist
- Unclassified/other routes use `#A78BFA`; the legend is visible and accessible
- Branch classification follows typed lineage *before* a sibling hop, so father’s-sister and mother’s-brother cousin paths keep the correct red/blue side even when the cousin’s other parent points elsewhere
- English, Tamil, and Tanglish terminology for every step comes from the approved, configurable kinship dictionary; missing gender/age produces neutral, uncertain results rather than guesses
- Terminology is directional: A→B and B→A are read from the same typed edges in opposite directions, including elder/younger reversals
- “No known family connection found.” is returned honestly when no path exists

### Collaboration and administration
- Tree-scoped grants: `tree.view`, `tree.edit`, `tree.download`, `tree.upload`, `tree.publish`, `invite.manage`, plus person/relationship permissions
- Invite roles: `viewer`, `editor`, `co-owner`; tokens are SHA-256 hashed and only the raw token is shown in `/invite/:token`
- Cross-tree search requires an explicit stored `tree_links` grant
- Main Admin bootstrap from `MAIN_ADMIN_EMAIL` / `MAIN_ADMIN_PASSWORD`; public registration cannot create admin privileges
- Admin audit logs, dictionary moderation, announcements, backup jobs, archive reads, and projection-failure requeue
- Real-time presence, cursors, and post-commit change notifications through Socket.io; REST remains the only writer

---

## Tech stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS v4, @xyflow/react, Framer Motion, Lucide React, Zustand, React Router, Axios, Socket.io Client, Firebase Web SDK |
| Backend | Node.js, Express, Neon PostgreSQL (`pg`), MongoDB/Mongoose (secondary), Turso/libSQL, Firebase Admin, Socket.io, JWT, bcryptjs |
| Security | Helmet, CORS, rate limits, parameterized SQL, input sanitization, RBAC, transactional outbox |
| Deploy | Netlify/Vercel/Firebase Hosting (web), Render/Railway (API), Neon, MongoDB Atlas, Turso |

---

## Quick start

Prerequisites: Node.js 18+ and Docker for local PostgreSQL + MongoDB. A hosted Neon URL can be used instead of local Postgres.

```bash
npm install --prefix backend
npm install --prefix frontend
npm run db:up
```

Copy the relevant sections of [`.env.example`](.env.example) to `backend/.env` and `frontend/.env`. For local development:

```env
# backend/.env
DATABASE_URL=postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap
PGSSLMODE=disable
MONGODB_URI=mongodb://127.0.0.1:27017/kinmap
JWT_SECRET=local-development-secret-change-me
FRONTEND_URL=http://localhost:5173
NODE_ENV=development
MAIN_ADMIN_EMAIL=admin@kinmap.app
MAIN_ADMIN_PASSWORD=change-this-local-password
```

Turso defaults to a local file at `backend/.data/turso-archive.db`. Firebase is a safe no-op locally when credentials are absent.

Run both servers in separate terminals:

```bash
npm run dev:backend   # http://localhost:5000
npm run dev:frontend  # http://localhost:5173
```

Local-only demo data can be created with `npm run seed` when `NODE_ENV !== 'production'` and `SEED_DEMO_DATA !== 'false'`. Production never creates demo data: the API bootstraps the Main Admin and backfills missing dictionary keys at startup, and the optional seed script does the same without sample users or trees. See [`backend/seed.js`](backend/seed.js).

---

## Documentation

| Document | Contents |
|---|---|
| [`PROJECT_AUDIT.md`](PROJECT_AUDIT.md) | Full audit findings, exact locations, impact, and fix status |
| [`IMPLEMENTATION_REPORT.md`](IMPLEMENTATION_REPORT.md) | Every completed feature with files, endpoints, tables, tests, and actual results |
| [`DATABASE_SCHEMA.md`](DATABASE_SCHEMA.md) | Authoritative and derived schemas, migrations, and data rules |
| [`API_DOCUMENTATION.md`](API_DOCUMENTATION.md) | Request/response contracts and authorization requirements |
| [`PRODUCTION_SETUP.md`](PRODUCTION_SETUP.md) | Credentials, deployment, and post-deploy verification |
| [`.env.example`](.env.example) | All backend and frontend environment variables |
| [`docs/KINMAP_CONTRACT.md`](docs/KINMAP_CONTRACT.md) | Shared product/API contract |
| [`docs/MULTI_DATABASE_ARCHITECTURE.md`](docs/MULTI_DATABASE_ARCHITECTURE.md) | Storage ownership and projection design |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Deployment checklist |

---

## Verification

```bash
npm test                    # backend node:test suite + relationship engine checks
npm run build               # frontend production build
npm run check               # syntax checks across all backend JS + build
npm run verify              # full local suite: content, test, smoke, family, extended-family, projections, realtime, features, build
```

Individual live checks against a running API:

```bash
npm run smoke               # auth, trees, members, search, analysis, sharing, export, delete
npm run verify:family       # explicit parent/spouse/grandparent flow against the live API and Neon
npm run verify:extended-family # all extended Add Family Member buttons, typed lineage, terminology, colours, rollback, refresh, and dictionary terms
npm run verify:realtime     # socket rooms, presence, cursors, change events
npm run verify:projections  # outbox settling and Mongo/Turso projections
npm run verify:features     # admin, settings, sharing, imports, photos, and capability checks
```

`verify:family`, `verify:extended-family`, `smoke`, `verify:projections`, `verify:realtime`, and `verify:features` run against the running Express API and real Neon rows (plus local Mongo/Turso where applicable). They create temporary accounts/trees and clean up afterwards; they do not substitute mocked API responses for success. Credential-gated checks are reported as `SKIP`, and `verify:content`/syntax checks are static rather than live API verification. See [`PROJECT_AUDIT.md`](PROJECT_AUDIT.md) for prior local results and current caveats; re-run the chain after each code change.

These commands verify local services. Google sign-in, Firebase Storage, FCM delivery, hosted Neon, MongoDB Atlas, and Turso require real production credentials and must be verified separately. CI runs the available checks in `.github/workflows/ci.yml`.

---

## Security notes

- Production requires a strong `JWT_SECRET`; missing or weak values fail closed.
- PostgreSQL TLS certificate verification is enabled by default. Use `PGSSL_REJECT_UNAUTHORIZED=false` only as an explicit opt-out.
- Invite tokens are hashed; the raw token appears only in the invite URL.
- Passwords, tokens, and Firebase private keys are never included in exports or frontend environment variables.
- Root/backend `.env` files and service-account JSON are gitignored. If a key was ever committed or exposed, rotate it before deployment.

---

## Footer

Standalone footer markup and styles live in `footer/`. © 2026 KinMap. Made with ❤️ by VV.

## License

MIT.
