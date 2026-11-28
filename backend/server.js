'use strict';

require('dotenv').config();

const http = require('node:http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');

const neon = require('./db/neon');
const repo = require('./repositories/NeonRepository');
const firebase = require('./services/firebase');
const {
  initRealtime, closeRealtime, isRealtimeReady,
} = require('./services/realtime');
const { connectDB, disconnectDB, isMongoLive } = require('./config/db');
const { protect } = require('./middleware/auth');
const { authLimiter } = require('./middleware/rateLimits');
const { startSessionCleanup } = require('./services/sessionCleanup');
const { sanitizeRequest, requestLogger, notFoundHandler, errorHandler } = require('./middleware/security');

const authRoutes = require('./routes/auth');
const treeRoutes = require('./routes/trees');
const memberRoutes = require('./routes/members');
const relationshipRoutes = require('./routes/relationships');
const adminRoutes = require('./routes/admin');
const publicRoutes = require('./routes/public');
const dictionaryRoutes = require('./routes/dictionary');
const inviteRoutes = require('./routes/invites');
const dictionaryController = require('./controllers/dictionaryController');
const { searchPeople } = require('./controllers/relationshipController');

const app = express();
app.disable('x-powered-by');

// Helmet's default cross-origin policy blocks remote avatars/photos; relax only
// that header while keeping all of Helmet's other protections.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

const allowedOrigins = String(process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));

// Production keeps the strict 300/15m bucket. Development allows repeated
// verification runs without exhausting a shared localhost IP bucket; an
// explicit GENERAL_RATE_LIMIT always wins in either environment.
const configuredGeneralLimit = Number(process.env.GENERAL_RATE_LIMIT);
const generalLimit = Number.isFinite(configuredGeneralLimit) && configuredGeneralLimit >= 1
  ? Math.floor(configuredGeneralLimit)
  : (process.env.NODE_ENV === 'production' ? 300 : 2000);

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: generalLimit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again later.' },
});

app.use(requestLogger);
// 6 MB allows a 5 MB validated image plus base64 overhead; per-controller
// checks still enforce the 5 MB image limit and the global rate limiter applies.
app.use(express.json({ limit: '6mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(sanitizeRequest);

// Secondary stores are optional. Health reports live state where a cheap check
// exists; `firebase` is configuration state and `realtime` is the attached
// socket server, as documented in API_DOCUMENTATION.md.
let tursoInitialized = false;
let syncWorker = null;

async function tursoIsLive() {
  if (!tursoInitialized) return false;
  let timer;
  try {
    const turso = require('./db/turso');
    await Promise.race([
      turso.health(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('archive health check timed out')), 750);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/health', async (_req, res) => {
  let neonReady = false;
  try { neonReady = await neon.health(); } catch { neonReady = false; }
  const [mongoLive, tursoLive] = await Promise.all([isMongoLive(), tursoIsLive()]);
  res.json({
    status: neonReady ? 'ok' : 'degraded',
    service: 'kinmap',
    databases: {
      neon: neonReady ? 'connected' : 'disconnected',
      mongo: mongoLive ? 'connected' : 'disconnected',
      turso: tursoLive ? 'connected' : 'disconnected',
      firebase: firebase.isFirebaseConfigured() ? 'configured' : 'disabled',
      realtime: isRealtimeReady() ? 'connected' : 'disconnected',
    },
  });
});

app.use('/api', generalLimiter);
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/trees', treeRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/relationships', relationshipRoutes);
app.use('/api/invites', inviteRoutes);
app.get('/api/people/search', protect, searchPeople);
app.use('/api/admin', adminRoutes);
app.use('/api/public/dictionary', dictionaryRoutes);
app.use('/api/public', publicRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

/** Ensure the configured main administrator exists in the authoritative store. */
async function bootstrapMainAdmin() {
  const email = String(process.env.MAIN_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.MAIN_ADMIN_PASSWORD;
  if (!email || !password) return;

  let admin = await repo.findUserByEmail(email);
  if (!admin) {
    admin = await repo.createUser({
      name: 'Main Administrator',
      email,
      passwordHash: await bcrypt.hash(String(password), 12),
      role: 'main_admin',
      status: 'active',
    });
  } else {
    admin = await repo.updateUser(admin.id, { role: 'main_admin', status: 'active' });
  }
  console.log(`[kinmap][admin] main admin bootstrapped: ${email}`);
  return admin;
}

/** Migrate Neon, attach optional secondary stores, then start listening. */
async function start() {
  if (process.env.NODE_ENV === 'production' && !neon.isConfigured()) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL/Neon connection string in production');
  }
  await neon.migrate();

  // Neon-only bounded sweep for expired JWT revocations and session ledger rows.
  startSessionCleanup();

  // Backfill newly added dictionary keys without overwriting admin overrides.
  // This runs at startup as well as from the explicit seed script; read routes
  // never seed.
  try {
    await dictionaryController.ensureSeeded();
  } catch (error) {
    console.warn('[kinmap][dictionary] term backfill unavailable:', error.message);
  }

  // MongoDB is a derived projection store: a failure must not block startup.
  try {
    await connectDB();
  } catch (error) {
    console.warn('[kinmap][mongo] secondary store unavailable:', error.message);
  }

  // Turso is archival only: a failure must not block startup. Loaded lazily
  // because opening its local file is a side effect of importing the module.
  try {
    const turso = require('./db/turso');
    await turso.init();
    tursoInitialized = true;
  } catch (error) {
    console.warn('[kinmap][turso] archive unavailable:', error.message);
  }

  // Safe no-op when Firebase credentials are absent.
  firebase.initializeFirebase();

  await bootstrapMainAdmin();

  // The worker also imports Turso, so load it after the optional stores have
  // been set up. Secondary failures remain non-fatal.
  try {
    syncWorker = require('./services/syncWorker');
    syncWorker.startSyncWorker();
  } catch (error) {
    console.warn('[kinmap][sync] worker unavailable:', error.message);
  }

  if (process.env.NODE_ENV === 'test') return null;

  const port = Number(process.env.PORT) || 5000;
  const server = http.createServer(app);
  initRealtime(server);
  server.listen(port, () => {
    console.log(`🚀 KinMap API listening on http://localhost:${port}`);
    console.log('🔌 Socket.io collaboration enabled');
  });

  const shutdown = async (signal) => {
    console.log(`[kinmap] ${signal} received — closing server`);
    syncWorker?.stopSyncWorker();
    closeRealtime();
    server.close(async () => {
      try {
        await disconnectDB();
      } catch (error) {
        console.warn('[kinmap][mongo] shutdown warning:', error.message);
      }
      try {
        await neon.close();
      } catch (error) {
        console.warn('[kinmap][neon] shutdown warning:', error.message);
      }
      process.exit(0);
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  return server;
}

if (require.main === module) {
  start().catch((error) => {
    // Do not call process.exit here — dev reloaders/HMR keep the process alive
    // and can retry once the database becomes available.
    console.error('[kinmap] failed to start:', error.message);
    if (process.env.NODE_ENV === 'production') process.exit(1);
  });
}

// Exported as `{ app, start }` while remaining usable as a plain Express app.
module.exports = app;
module.exports.app = app;
module.exports.start = start;
