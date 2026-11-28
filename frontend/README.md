# KinMap web client

React + Vite frontend for KinMap. This is the UI layer only: it never owns authoritative data. All persistent writes go through the Express REST API; Socket.io emits presence, cursors, and post-commit change notifications.

## Run locally

```bash
npm install
npm run dev     # http://localhost:5173
```

The Vite dev server proxies `/api` and `/socket.io` to `http://localhost:5000` (see `vite.config.js`). Start the API with `npm run dev:backend` from the repository root.

## Environment

Copy `frontend/.env.example` to `frontend/.env` (gitignored). All variables are public-by-design `VITE_` values:

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | API base URL. Leave blank locally to use the Vite proxy. |
| `VITE_SOCKET_URL` | Optional Socket.io origin; defaults to the API origin. |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | Firebase Web SDK config for Google sign-in, Storage and FCM. Google sign-in is hidden when these are absent. |
| `VITE_FIREBASE_VAPID_KEY` | FCM web push certificate. |

Never place Admin SDK credentials, `DATABASE_URL`, or `JWT_SECRET` in a `VITE_` variable.

## Scripts

```bash
npm run lint    # ESLint
npm run build   # production static build to dist/
npm run preview # serve the built bundle locally
```

## Structure

| Path | Contents |
|---|---|
| `src/pages/` | Routes: landing, auth, dashboard, tree list/editor, connections, public read-only view, invite acceptance, settings, admin |
| `src/components/` | Canvas, dialogs, relationship results, toolbar, topbar, footer, import/export |
| `src/store/` | Zustand stores for auth, trees, search, and UI state |
| `src/services/` | API client, Firebase Web SDK helpers, Socket.io client |
| `src/utils/` | Client-side relationship rendering helpers, export utilities, tree templates |
| `src/i18n/` | English, Tamil and Tanglish dictionaries |

## Data and permission rules

- Settings/profile edits call the API; local state is updated only after a successful response. Failed saves roll back.
- A failed or unconfigured Firebase/Storage/FCM feature shows an explicit error or `501` state — never a fake success.
- Editing, inviting, sharing, linking and uploading are gated by the tree-scoped permissions returned from `GET /api/trees/:id`. A regular admin does not get a universal bypass; only owners and Main Admin do.
- Public trees (`/public/:slug`, `/public/preview/:slug`) are strictly read-only.
- Member photos upload through `/api/members/photo` and `/api/members/:id/photo`; no inline base64 is persisted.

## Related docs

See the repository root for [`API_DOCUMENTATION.md`](../API_DOCUMENTATION.md), [`DATABASE_SCHEMA.md`](../DATABASE_SCHEMA.md), [`PROJECT_AUDIT.md`](../PROJECT_AUDIT.md), [`IMPLEMENTATION_REPORT.md`](../IMPLEMENTATION_REPORT.md), and [`PRODUCTION_SETUP.md`](../PRODUCTION_SETUP.md).

Brand accent: `#3b82f6` / `#93c5fd` / `#2563eb`. Relationship route colors: `#EF4444` paternal, `#3B82F6` maternal, `#A78BFA` other/unclassified.
