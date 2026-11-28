'use strict';

/**
 * Authoritative data-access layer for KinMap.
 * Every permanent write is a Neon PostgreSQL transaction that also inserts an
 * outbox event in the SAME transaction. Secondary stores are projections of
 * those events and are never read for relationship calculation.
 */
const crypto = require('node:crypto');
const { nanoid } = require('nanoid');
const neon = require('../db/neon');
const { preparePersonData, findDuplicatePerson } = require('../utils/personInput');
const { badRequest, conflict, notFound } = require('../utils/errors');

const newId = () => nanoid(21);
const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/* ------------------------------------------------------------------ mappers */

function mapUser(r) {
  if (!r) return null;
  return {
    id: r.id, _id: r.id, firebaseUid: r.firebase_uid || null, name: r.name, email: r.email,
    role: r.role, status: r.status, version: r.version, seedKey: r.seed_key || null,
    // Profile fields are joined where available so serializers expose them too.
    avatar: r.avatar_url || r.photo_url || '', language: r.language_preference || 'all',
    permissions: [],
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapTree(r) {
  if (!r) return null;
  return {
    id: r.id, _id: r.id, title: r.title, description: r.description || '',
    ownerId: r.owner_id, owner: r.owner_id, visibility: r.visibility,
    publicSlug: r.public_slug || null,
    settings: { showBirthDate: true, showPhoto: true, showContact: false, allowDownload: true, allowPublicRelationshipSearch: true, ...(r.settings || {}) },
    sourceTreeId: r.source_tree_id || null,
    importedFrom: r.imported_from || null, theme: r.settings?.theme || 'dark',
    seedKey: r.seed_key || null, version: r.version,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapPerson(r) {
  if (!r) return null;
  const storedPosition = r.position && typeof r.position === 'object' ? r.position : {};
  const x = Number(storedPosition.x);
  const y = Number(storedPosition.y);
  const position = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : { x: 0, y: 0 };
  return {
    id: r.id, _id: r.id, treeId: r.tree_id, originalName: r.original_name || '',
    nickname: r.nickname || '', displayName: r.display_name,
    searchName: String(r.display_name || '').toLowerCase(), searchTokens: [],
    gender: r.gender || null, birthDate: r.birth_date || null,
    birthOrder: r.birth_order ?? null, instagramUsername: r.instagram_username || null,
    photo: r.photo_url || null, notes: r.notes || '', contact: r.contact || {},
    isUnknown: Boolean(r.is_unknown), unknownKind: r.unknown_kind || null,
    position, verified: r.verified !== false,
    createdBy: r.created_by || null, seedKey: r.seed_key || null, version: r.version,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapRelationship(r) {
  if (!r) return null;
  return {
    id: r.id, _id: r.id, treeId: r.tree_id, personA: r.person_a, personB: r.person_b,
    relationshipType: r.relationship_type, parentRole: r.parent_role || null,
    lineage: r.lineage || null, kind: r.kind || 'blood', verified: r.verified !== false,
    version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapInvitation(r) {
  if (!r) return null;
  return {
    id: r.id, treeId: r.tree_id, email: r.email, role: r.role,
    permissions: r.permissions || [], status: r.status,
    invitedBy: r.invited_by || null, invitedByName: r.invited_by_name || null,
    invitedUserId: r.invited_user_id || null, invitedUserName: r.invited_user_name || null,
    treeTitle: r.tree_title || null, message: r.message || '',
    expiresAt: r.expires_at, acceptedAt: r.accepted_at || null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function json(value) {
  return JSON.stringify(value == null ? {} : value);
}

/* ------------------------------------------------------- derived projections */

/** Read a complete tree bundle using an existing transaction client. */
async function loadTreeBundle(client, treeId) {
  const { rows: treeRows } = await client.query('SELECT * FROM family_trees WHERE id = $1', [treeId]);
  if (!treeRows.length) return null;
  const [peopleResult, relationshipsResult] = await Promise.all([
    client.query('SELECT * FROM people WHERE tree_id = $1 ORDER BY created_at ASC', [treeId]),
    client.query('SELECT * FROM relationships WHERE tree_id = $1 ORDER BY created_at ASC', [treeId]),
  ]);
  return {
    tree: mapTree(treeRows[0]),
    people: peopleResult.rows.map(mapPerson),
    relationships: relationshipsResult.rows.map(mapRelationship),
  };
}

/** Advance the tree version whenever its graph changes, keeping projections monotonic. */
async function bumpTreeVersion(client, treeId) {
  if (!treeId) return null;
  const { rows } = await client.query(
    'UPDATE family_trees SET version = version + 1, updated_at = now() WHERE id = $1 RETURNING version',
    [treeId]
  );
  return rows.length ? rows[0].version : null;
}

/** Build versioned Mongo/Turso projection specs from the authoritative rows. */
async function treeProjectionSpecs(client, treeId, requestedVersion, { archive = false } = {}) {
  const bundle = await loadTreeBundle(client, treeId);
  if (!bundle) return [];
  const version = Number(requestedVersion || bundle.tree.version || 1);
  const positions = {};
  for (const person of bundle.people) positions[person.id] = person.position || {};
  const nodes = bundle.people.map((person) => ({
    id: person.id, label: person.displayName, isUnknown: person.isUnknown,
    gender: person.gender, position: person.position || {},
  }));
  const edges = bundle.relationships.map((relationship) => ({
    id: relationship.id, source: relationship.personA, target: relationship.personB,
    type: relationship.relationshipType, parentRole: relationship.parentRole,
    lineage: relationship.lineage, kind: relationship.kind,
  }));

  const specs = [
    {
      eventType: 'tree.snapshot',
      aggregateType: 'tree-projection',
      aggregateId: `snapshot:${treeId}`,
      payload: {
        treeId,
        title: bundle.tree.title,
        version,
        people: bundle.people,
        relationships: bundle.relationships,
        positions,
      },
      version,
    },
    {
      eventType: 'graph.rebuild',
      aggregateType: 'tree-projection',
      aggregateId: `graph:${treeId}`,
      payload: { treeId, version, nodes, edges },
      version,
    },
  ];

  if (archive) {
    specs.push({
      eventType: 'tree.archived',
      aggregateType: 'tree-archive',
      aggregateId: `archive:${treeId}`,
      payload: { treeId, title: bundle.tree.title, version, snapshot: bundle },
      version,
    });
  }
  return specs;
}

/** Append projection specs for every tree touched by a batch mutation. */
async function projectionSpecsForTrees(client, treeIds, { archive = false } = {}) {
  const specs = [];
  for (const treeId of [...new Set(treeIds.filter(Boolean)).values()]) {
    const version = await bumpTreeVersion(client, treeId);
    specs.push(...await treeProjectionSpecs(client, treeId, version, { archive }));
  }
  return specs;
}

/* ------------------------------------------------------------------ outbox */

async function enqueueEventInTx(client, { eventType, aggregateType, aggregateId, payload = {}, version = 1 }) {
  await client.query(
    `INSERT INTO sync_outbox
       (id, event_type, aggregate_type, aggregate_id, payload, version, status, attempts, next_attempt_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'pending', 0, now())`,
    [newId(), eventType, aggregateType, aggregateId, json(payload), version]
  );
}

async function enqueueEvent(event) {
  return neon.withTransaction((client) => enqueueEventInTx(client, event));
}

/** Mutate in a transaction and enqueue one or more events atomically. */
async function mutate(fn, eventFor) {
  return neon.withTransaction(async (client) => {
    const result = await fn(client);
    if (eventFor) {
      const spec = typeof eventFor === 'function' ? await eventFor(result, client) : eventFor;
      const specs = Array.isArray(spec) ? spec.filter(Boolean) : spec ? [spec] : [];
      for (const event of specs) await enqueueEventInTx(client, event);
    }
    return result;
  });
}

async function claimPendingEvents(limit = 25) {
  const { rows } = await neon.query(
    `UPDATE sync_outbox
        SET status = 'processing', updated_at = now()
      WHERE id IN (
        SELECT id FROM sync_outbox
         WHERE status = 'pending' AND next_attempt_at <= now()
         ORDER BY created_at ASC
         LIMIT $1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *`,
    [limit]
  );
  return rows;
}

async function markEventDone(id) {
  await neon.query(
    `UPDATE sync_outbox SET status = 'done', last_error = NULL, updated_at = now() WHERE id = $1`,
    [id]
  );
}

async function markEventFailed(id, error, attempts, nextAttemptAt) {
  await neon.query(
    `UPDATE sync_outbox
        SET status = $3, attempts = $4, last_error = $2,
            next_attempt_at = COALESCE($5, now()), updated_at = now()
      WHERE id = $1`,
    [id, String(error?.message || error || 'Unknown error').slice(0, 1000),
      nextAttemptAt ? 'pending' : 'failed', attempts, nextAttemptAt]
  );
}

/**
 * Recover events left in `processing` by a previous worker process.
 * `maxAgeMinutes = 0` is used once at startup: no worker is running yet, so any
 * `processing` row is an orphan. During normal operation only older leases are
 * recovered, to avoid stealing an event from a live worker.
 */
async function requeueStaleEvents(maxAgeMinutes = 10) {
  const ageMinutes = Math.max(0, Number(maxAgeMinutes) || 0);
  const { rows } = await neon.query(
    `UPDATE sync_outbox
        SET status = 'pending', next_attempt_at = now(), updated_at = now()
      WHERE status = 'processing'
        AND updated_at < now() - ($1::int * interval '1 minute')
      RETURNING id`,
    [ageMinutes]
  );
  return rows.length;
}

/** Admin-initiated retry for terminally failed projections. */
async function requeueFailedEvents({ eventId = null, limit = 100 } = {}) {
  return neon.withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE sync_outbox
          SET status = 'pending', attempts = 0, last_error = NULL,
              next_attempt_at = now(), updated_at = now()
        WHERE id IN (
          SELECT id FROM sync_outbox
           WHERE status = 'failed' AND ($1::text IS NULL OR id = $1)
           ORDER BY created_at ASC LIMIT $2 FOR UPDATE SKIP LOCKED
        )
        RETURNING id, event_type, aggregate_id`,
      [eventId || null, Math.max(1, Math.min(Number(limit) || 100, 500))]
    );
    if (rows.length) {
      await client.query(
        `DELETE FROM sync_status WHERE status = 'failed' AND event_id = ANY($1::text[])`,
        [rows.map((row) => row.id)]
      );
    }
    return rows;
  });
}

async function listSyncFailures(limit = 50) {
  const { rows } = await neon.query(
    `SELECT o.id, o.event_type, o.aggregate_id, o.attempts, o.last_error,
            o.created_at, o.updated_at,
            COALESCE(json_agg(
              json_build_object('target', s.target, 'status', s.status,
                'lastError', s.last_error, 'appliedVersion', s.applied_version)
            ) FILTER (WHERE s.event_id IS NOT NULL), '[]'::json) AS targets
       FROM sync_outbox o
       LEFT JOIN sync_status s ON s.event_id = o.id
      WHERE o.status = 'failed'
      GROUP BY o.id, o.event_type, o.aggregate_id, o.attempts, o.last_error,
               o.created_at, o.updated_at
      ORDER BY o.updated_at DESC
      LIMIT $1`,
    [Math.max(1, Math.min(Number(limit) || 50, 200))]
  );
  return rows;
}

async function upsertSyncStatus({ target, eventId, aggregateId, status, attempts = 0, lastError = null, appliedVersion = null }) {
  await neon.query(
    `INSERT INTO sync_status (id, target, event_id, aggregate_id, status, attempts, last_error, applied_version, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (target, event_id) DO UPDATE SET
       status = EXCLUDED.status, attempts = EXCLUDED.attempts,
       last_error = EXCLUDED.last_error, applied_version = EXCLUDED.applied_version,
       updated_at = now()`,
    [newId(), target, eventId, aggregateId, status, attempts,
      lastError ? String(lastError).slice(0, 1000) : null, appliedVersion]
  );
}

async function getSyncAppliedVersion(target, aggregateId) {
  const { rows } = await neon.query(
    `SELECT applied_version FROM sync_status
      WHERE target = $1 AND aggregate_id = $2 AND status = 'applied'
      ORDER BY applied_version DESC NULLS LAST LIMIT 1`,
    [target, aggregateId]
  );
  return rows.length ? rows[0].applied_version : null;
}

async function listSyncStatus(limit = 100) {
  const { rows } = await neon.query('SELECT * FROM sync_status ORDER BY updated_at DESC LIMIT $1', [limit]);
  return rows;
}

/* -------------------------------------------------------------------- users */

// Profile fields are merged into the user object so the admin table and the
// account menu can show the avatar, language and join date without extra calls.
const USER_SELECT = `
  SELECT u.*, p.avatar_url, p.language_preference
    FROM users u
    LEFT JOIN user_profiles p ON p.user_id = u.id`;

async function findUserByEmail(email) {
  const { rows } = await neon.query(`${USER_SELECT} WHERE lower(u.email) = lower($1)`, [email]);
  return mapUser(rows[0]);
}

async function findUserByFirebaseUid(uid) {
  const { rows } = await neon.query(`${USER_SELECT} WHERE u.firebase_uid = $1`, [uid]);
  return mapUser(rows[0]);
}

async function findUserById(id) {
  const { rows } = await neon.query(`${USER_SELECT} WHERE u.id = $1`, [id]);
  return mapUser(rows[0]);
}

async function listUsers() {
  const { rows } = await neon.query(`${USER_SELECT} ORDER BY u.created_at DESC`);
  return rows.map(mapUser);
}

async function findUserBySeedKey(seedKey) {
  const { rows } = await neon.query(`${USER_SELECT} WHERE u.seed_key = $1`, [seedKey]);
  return mapUser(rows[0]);
}

async function createUser({ id, firebaseUid, name, email, passwordHash, role = 'user', status = 'active', profile = {}, seedKey = null }) {
  const userId = id || newId();
  return mutate(async (client) => {
    await client.query(
      `INSERT INTO users (id, firebase_uid, name, email, password_hash, role, status, seed_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [userId, firebaseUid || null, name, email.toLowerCase(), passwordHash || null, role, status, seedKey]
    );
    await client.query(
      `INSERT INTO user_profiles (id, user_id, avatar_url, language_preference, settings, contact)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [newId(), userId, profile.avatarUrl || profile.photoUrl || null,
        profile.languagePreference || 'all', json(profile.settings || {}), json(profile.contact || {})]
    );
    const { rows } = await client.query(`${USER_SELECT} WHERE u.id = $1`, [userId]);
    return mapUser(rows[0]);
  }, () => ({ eventType: 'user.created', aggregateType: 'user', aggregateId: userId, payload: { id: userId } }));
}

async function updateUser(id, patch) {
  const allowed = ['name', 'email', 'role', 'status', 'firebase_uid', 'password_hash', 'seed_key'];
  const sets = [];
  const values = [];
  for (const key of allowed) {
    const column = key === 'firebase_uid' ? 'firebase_uid' : key === 'password_hash' ? 'password_hash' : key;
    if (patch[key] !== undefined) {
      values.push(key === 'email' ? String(patch[key]).toLowerCase() : patch[key]);
      sets.push(`${column} = $${values.length}`);
    }
  }
  if (!sets.length) return findUserById(id);
  values.push(id);
  return mutate(async (client) => {
    await client.query(
      `UPDATE users SET ${sets.join(', ')}, version = version + 1, updated_at = now() WHERE id = $${values.length}`,
      values
    );
    const { rows } = await client.query(`${USER_SELECT} WHERE u.id = $1`, [id]);
    return mapUser(rows[0]);
  }, () => ({ eventType: 'user.updated', aggregateType: 'user', aggregateId: id }));
}

async function deleteUser(id) {
  await mutate(async (client) => {
    await client.query('DELETE FROM users WHERE id = $1', [id]);
  }, () => ({ eventType: 'user.deleted', aggregateType: 'user', aggregateId: id }));
  return { success: true };
}

async function getUserProfile(userId) {
  const { rows } = await neon.query('SELECT * FROM user_profiles WHERE user_id = $1', [userId]);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id, userId: r.user_id, avatarUrl: r.avatar_url || null,
    languagePreference: r.language_preference, settings: r.settings || {}, contact: r.contact || {},
    version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

async function updateUserProfile(userId, patch) {
  const sets = [];
  const values = [];
  const map = { avatarUrl: 'avatar_url', languagePreference: 'language_preference', settings: 'settings', contact: 'contact' };
  for (const [key, column] of Object.entries(map)) {
    if (patch[key] !== undefined) {
      values.push(['settings', 'contact'].includes(key) ? json(patch[key]) : patch[key]);
      sets.push(`${column} = $${values.length}`);
    }
  }
  if (!sets.length) return getUserProfile(userId);
  values.push(userId);
  return mutate(async (client) => {
    const existing = await client.query('SELECT id FROM user_profiles WHERE user_id = $1', [userId]);
    if (!existing.rows.length) {
      await client.query(
        `INSERT INTO user_profiles (id, user_id, avatar_url, language_preference, settings, contact)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
        [newId(), userId, patch.avatarUrl || null, patch.languagePreference || 'all',
          json(patch.settings || {}), json(patch.contact || {})]
      );
    } else {
      await client.query(
        `UPDATE user_profiles SET ${sets.join(', ')}, version = version + 1, updated_at = now() WHERE user_id = $${values.length}`,
        values
      );
    }
    return getUserProfile(userId);
  });
}

/* ------------------------------------------------------------- device tokens */

async function listDeviceTokens(userId) {
  const { rows } = await neon.query(
    'SELECT token FROM device_tokens WHERE user_id = $1 ORDER BY last_seen_at DESC LIMIT 20',
    [userId]
  );
  return rows.map((row) => row.token).filter(Boolean);
}

async function upsertDeviceToken({ userId, token, platform = null }) {
  const clean = String(token || '').trim();
  if (!clean) return { applied: false, reason: 'no-token' };
  await neon.query(
    `INSERT INTO device_tokens (id, user_id, token, token_hash, platform)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (token_hash) DO UPDATE SET
       user_id = EXCLUDED.user_id, token = EXCLUDED.token,
       platform = EXCLUDED.platform, last_seen_at = now()`,
    [newId(), userId, clean.slice(0, 2048), tokenHash(clean), platform ? String(platform).slice(0, 50) : null]
  );
  return { applied: true };
}

async function clearDeviceTokens(userId) {
  const { rowCount } = await neon.query('DELETE FROM device_tokens WHERE user_id = $1', [userId]);
  return { removed: rowCount };
}

async function revokeToken({ tokenId, userId = null, expiresAt }) {
  if (!tokenId) return { applied: false, reason: 'no-token-id' };
  await neon.query(
    `INSERT INTO revoked_tokens (token_hash, user_id, expires_at)
     VALUES ($1, $2, COALESCE($3, now() + interval '7 days'))
     ON CONFLICT (token_hash) DO NOTHING`,
    [tokenHash(tokenId), userId || null, expiresAt || null]
  );
  return { applied: true };
}

async function isTokenRevoked(tokenId) {
  if (!tokenId) return false;
  const { rows } = await neon.query(
    'SELECT 1 FROM revoked_tokens WHERE token_hash = $1 AND (expires_at IS NULL OR expires_at > now())',
    [tokenHash(tokenId)]
  );
  return rows.length > 0;
}

/* -------------------------------------------------------------------- trees */

async function getTree(id) {
  const { rows } = await neon.query('SELECT * FROM family_trees WHERE id = $1', [id]);
  return mapTree(rows[0]);
}

async function getTreeBySlug(slug) {
  const { rows } = await neon.query('SELECT * FROM family_trees WHERE public_slug = $1', [slug]);
  return mapTree(rows[0]);
}

async function findTreeBySeedKey(seedKey) {
  const { rows } = await neon.query('SELECT * FROM family_trees WHERE seed_key = $1', [seedKey]);
  return mapTree(rows[0]);
}

async function listTreesForUser(userId, isAdmin = false) {
  const sql = isAdmin
    ? 'SELECT * FROM family_trees ORDER BY updated_at DESC'
    : `SELECT t.* FROM family_trees t
       LEFT JOIN tree_permissions p ON p.tree_id = t.id AND p.user_id = $1
       WHERE t.owner_id = $1 OR p.permission IS NOT NULL
       GROUP BY t.id ORDER BY t.updated_at DESC`;
  // The admin query has no placeholders, so passing [userId] would make pg
  // reject the bind message ("supplies 1 parameters ... requires 0").
  const { rows } = await neon.query(sql, isAdmin ? [] : [userId]);
  return rows.map(mapTree);
}

async function createTree(data) {
  const id = data.id || newId();
  const slug = data.publicSlug || null;
  return mutate(async (client) => {
    await client.query(
      `INSERT INTO family_trees (id, title, description, owner_id, visibility, public_slug, settings, source_tree_id, imported_from, seed_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10)`,
      [id, data.title || 'Untitled Family Tree', data.description || '', data.ownerId,
        data.visibility || 'private', slug, json(data.settings || {}),
        data.sourceTreeId || null, data.importedFrom ? json(data.importedFrom) : null,
        data.seedKey || null]
    );
    const { rows } = await client.query('SELECT * FROM family_trees WHERE id = $1', [id]);
    return mapTree(rows[0]);
  }, async (tree, client) => [
    {
      eventType: 'tree.created', aggregateType: 'tree', aggregateId: id,
      payload: { treeId: id, title: tree.title, version: tree.version }, version: tree.version,
    },
    ...await treeProjectionSpecs(client, id, tree.version),
  ]);
}

async function updateTree(id, patch) {
  const sets = [];
  const values = [];
  const map = {
    title: 'title', description: 'description', visibility: 'visibility',
    publicSlug: 'public_slug', settings: 'settings', sourceTreeId: 'source_tree_id',
    importedFrom: 'imported_from', seedKey: 'seed_key', ownerId: 'owner_id',
  };
  for (const [key, column] of Object.entries(map)) {
    if (patch[key] !== undefined) {
      values.push(['settings', 'imported_from'].includes(key) ? json(patch[key]) : patch[key]);
      sets.push(`${column} = $${values.length}`);
    }
  }
  if (!sets.length) return getTree(id);
  values.push(id);
  return mutate(async (client) => {
    await client.query(
      `UPDATE family_trees SET ${sets.join(', ')}, version = version + 1, updated_at = now() WHERE id = $${values.length}`,
      values
    );
    const { rows } = await client.query('SELECT * FROM family_trees WHERE id = $1', [id]);
    return mapTree(rows[0]);
  }, async (tree, client) => [
    {
      eventType: 'tree.updated', aggregateType: 'tree', aggregateId: id,
      payload: { treeId: id, title: tree.title, version: tree.version }, version: tree.version,
    },
    ...await treeProjectionSpecs(client, id, tree.version),
  ]);
}

async function deleteTree(id) {
  return mutate(async (client) => {
    const bundle = await loadTreeBundle(client, id);
    const version = (bundle?.tree?.version || 1) + 1;
    await client.query('DELETE FROM family_trees WHERE id = $1', [id]);
    return { id, deleted: true, version, bundle };
  }, (result) => ([
    {
      eventType: 'tree.deleted', aggregateType: 'tree', aggregateId: id,
      payload: { treeId: id, version: result.version }, version: result.version,
    },
    ...(result.bundle ? [{
      eventType: 'tree.archived', aggregateType: 'tree-archive', aggregateId: `archive:${id}`,
      payload: {
        treeId: id, title: result.bundle.tree.title, version: result.version,
        snapshot: result.bundle,
      },
      version: result.version,
    }] : []),
  ]));
}

async function setTreeShare(id, { visibility, slug, settings = {} }) {
  return mutate(async (client) => {
    const versionRes = await client.query('SELECT version FROM family_trees WHERE id = $1', [id]);
    const version = (versionRes.rows[0]?.version || 1) + 1;
    await client.query(
      `UPDATE family_trees SET visibility = $2, public_slug = $3, version = $4, updated_at = now() WHERE id = $1`,
      [id, visibility, slug, version]
    );
    if (slug) {
      await client.query(
        `INSERT INTO public_shares (id, tree_id, slug, visibility, allow_download, show_photo, show_contact, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tree_id) DO UPDATE SET
           slug = EXCLUDED.slug, visibility = EXCLUDED.visibility,
           allow_download = EXCLUDED.allow_download, show_photo = EXCLUDED.show_photo,
           show_contact = EXCLUDED.show_contact, version = EXCLUDED.version, updated_at = now()`,
        [newId(), id, slug, visibility, Boolean(settings.allowDownload),
          settings.showPhoto !== false, Boolean(settings.showContact), version]
      );
    } else {
      // A private tree has no public slug; public_shares.slug is NOT NULL, so
      // remove any stale share projection instead of trying to insert NULL.
      await client.query('DELETE FROM public_shares WHERE tree_id = $1', [id]);
    }
    const { rows } = await client.query('SELECT * FROM family_trees WHERE id = $1', [id]);
    return mapTree(rows[0]);
  }, async (tree, client) => [
    {
      eventType: 'tree.updated', aggregateType: 'tree', aggregateId: id,
      payload: { treeId: id, title: tree.title, version: tree.version }, version: tree.version,
    },
    ...await treeProjectionSpecs(client, id, tree.version),
  ]);
}

async function getPublicShare(treeId) {
  const { rows } = await neon.query('SELECT * FROM public_shares WHERE tree_id = $1', [treeId]);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id, treeId: r.tree_id, slug: r.slug, visibility: r.visibility,
    allowDownload: Boolean(r.allow_download), showPhoto: Boolean(r.show_photo),
    showContact: Boolean(r.show_contact), expiresAt: r.expires_at, version: r.version,
  };
}

async function getTreeBundle(id) {
  const tree = await getTree(id);
  if (!tree) return null;
  const [people, relationships] = await Promise.all([
    listPeople(id), listRelationships(id),
  ]);
  return { tree, people, relationships };
}

/** Emit a fresh snapshot/graph projection after a multi-step controller flow. */
async function refreshTreeProjections(treeId, options = {}) {
  return mutate(async () => ({ treeId }), (_result, client) =>
    projectionSpecsForTrees(client, [treeId], options));
}

/* ------------------------------------------------------------------- people */

async function getPerson(id) {
  const { rows } = await neon.query('SELECT * FROM people WHERE id = $1', [id]);
  return mapPerson(rows[0]);
}

async function listPeople(treeId) {
  const { rows } = await neon.query('SELECT * FROM people WHERE tree_id = $1 ORDER BY created_at ASC', [treeId]);
  return rows.map(mapPerson);
}

/** Cross-tree read for the admin dashboard. Never used for relationship logic. */
async function listAllPeople(limit = 500) {
  const { rows } = await neon.query(
    'SELECT * FROM people ORDER BY created_at DESC LIMIT $1', [Number(limit) || 500]
  );
  return rows.map(mapPerson);
}

async function findUnidentifiedParent(treeId, role) {
  const { rows } = await neon.query(
    `SELECT * FROM people
      WHERE tree_id = $1 AND is_unknown = true AND unknown_kind = $2
      ORDER BY created_at ASC LIMIT 1`,
    [treeId, role]
  );
  return mapPerson(rows[0]);
}

async function findPersonBySeedKey(treeId, seedKey) {
  const { rows } = await neon.query(
    'SELECT * FROM people WHERE tree_id = $1 AND seed_key = $2',
    [treeId, seedKey]
  );
  return mapPerson(rows[0]);
}

function personInsertSQL(client, data, id) {
  return client.query(
    `INSERT INTO people
       (id, tree_id, original_name, nickname, display_name, gender, birth_date, birth_order,
        instagram_username, photo_url, notes, contact, is_unknown, unknown_kind, position, verified, created_by, seed_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15::jsonb,$16,$17,$18)`,
    [id, data.treeId, data.originalName || '', data.nickname || '', data.displayName,
      data.gender || null, data.birthDate || null,
      data.birthOrder === '' ? null : (data.birthOrder ?? null),
      data.instagramUsername || null, data.photo || data.photoUrl || null, data.notes || '',
      json(data.contact || {}), Boolean(data.isUnknown), data.unknownKind || null,
      json(data.position || {}), data.verified !== false, data.createdBy || null,
      data.seedKey || null]
  );
}

async function createPerson(data) {
  const id = data.id || newId();
  const created = await mutate(async (client) => {
    await personInsertSQL(client, data, id);
    const { rows } = await client.query('SELECT * FROM people WHERE id = $1', [id]);
    return mapPerson(rows[0]);
  }, async (person, client) => [
    {
      eventType: 'person.created', aggregateType: 'person', aggregateId: id,
      payload: { treeId: person.treeId, version: person.version }, version: person.version,
    },
    ...await projectionSpecsForTrees(client, [person.treeId]),
  ]);
  return created;
}

/** Create several people atomically (used by smart parent creation). */
async function createPeople(dataArray) {
  const created = await mutate(async (client) => {
    const out = [];
    for (const data of dataArray) {
      const id = data.id || newId();
      await personInsertSQL(client, data, id);
      const { rows } = await client.query('SELECT * FROM people WHERE id = $1', [id]);
      out.push(mapPerson(rows[0]));
    }
    return out;
  }, async (people, client) => {
    const byTree = new Map();
    for (const person of people) {
      byTree.set(person.treeId, (byTree.get(person.treeId) || 0) + 1);
    }
    const specs = [...byTree.entries()].map(([treeId, count]) => ({
      eventType: 'person.created', aggregateType: 'person', aggregateId: `people:${treeId}`,
      payload: { treeId, count }, version: 1,
    }));
    specs.push(...await projectionSpecsForTrees(client, [...byTree.keys()]));
    return specs;
  });
  return created;
}

async function updatePerson(id, patch) {
  const sets = [];
  const values = [];
  const map = {
    originalName: 'original_name', nickname: 'nickname', displayName: 'display_name',
    gender: 'gender', birthDate: 'birth_date', birthOrder: 'birth_order',
    instagramUsername: 'instagram_username', photo: 'photo_url', photoUrl: 'photo_url',
    notes: 'notes', contact: 'contact', isUnknown: 'is_unknown', unknownKind: 'unknown_kind',
    position: 'position', verified: 'verified', seedKey: 'seed_key',
  };
  for (const [key, column] of Object.entries(map)) {
    if (patch[key] === undefined) continue;
    let value = patch[key];
    if (['contact', 'position'].includes(key)) value = json(value);
    if (value === '' && ['gender', 'birthDate', 'birthOrder', 'instagramUsername', 'unknownKind'].includes(key)) value = null;
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  }
  if (!sets.length) return getPerson(id);
  values.push(id);
  return mutate(async (client) => {
    await client.query(
      `UPDATE people SET ${sets.join(', ')}, version = version + 1, updated_at = now() WHERE id = $${values.length}`,
      values
    );
    const { rows } = await client.query('SELECT * FROM people WHERE id = $1', [id]);
    return mapPerson(rows[0]);
  }, async (person, client) => [
    {
      eventType: 'person.updated', aggregateType: 'person', aggregateId: id,
      payload: { treeId: person.treeId, version: person.version }, version: person.version,
    },
    ...await projectionSpecsForTrees(client, [person.treeId]),
  ]);
}

async function deletePerson(id) {
  const before = await getPerson(id);
  return mutate(async (client) => {
    await client.query('DELETE FROM people WHERE id = $1', [id]);
    return { id, deleted: true };
  }, async (_result, client) => [
    {
      eventType: 'person.deleted', aggregateType: 'person', aggregateId: id,
      payload: { treeId: before?.treeId }, version: (before?.version || 1) + 1,
    },
    ...await projectionSpecsForTrees(client, [before?.treeId]),
  ]);
}

async function bulkReplacePeople(treeId, people) {
  return mutate(async (client) => {
    await client.query('DELETE FROM people WHERE tree_id = $1', [treeId]);
    for (const data of people) await personInsertSQL(client, data, data.id || newId());
    const { rows } = await client.query('SELECT * FROM people WHERE tree_id = $1', [treeId]);
    return rows.map(mapPerson);
  }, async (rows, client) => {
    const version = await bumpTreeVersion(client, treeId);
    return [
      {
        eventType: 'person.created', aggregateType: 'person', aggregateId: `people:${treeId}`,
        payload: { treeId, count: rows.length, version }, version,
      },
      ...await treeProjectionSpecs(client, treeId, version),
    ];
  });
}

async function searchPeople({ q, treeId, includeUnknown = false }) {
  const term = `%${String(q || '').replace(/^@/, '').toLowerCase()}%`;
  const conditions = [
    `(lower(display_name) LIKE $1 OR lower(original_name) LIKE $1
      OR lower(nickname) LIKE $1 OR lower(COALESCE(instagram_username,'')) LIKE $1
      OR id ILIKE $1)`,
  ];
  const values = [term];
  if (treeId) { values.push(treeId); conditions.push(`tree_id = $${values.length}`); }
  if (!includeUnknown) conditions.push('is_unknown = false');
  const { rows } = await neon.query(
    `SELECT * FROM people WHERE ${conditions.join(' AND ')} ORDER BY display_name ASC LIMIT 50`, values
  );
  return rows.map(mapPerson);
}

/* ------------------------------------------------------------- relationships */

async function listRelationships(treeId) {
  const { rows } = await neon.query('SELECT * FROM relationships WHERE tree_id = $1 ORDER BY created_at ASC', [treeId]);
  return rows.map(mapRelationship);
}

/** Cross-tree read for the admin dashboard. */
async function listAllRelationships(limit = 500) {
  const { rows } = await neon.query(
    'SELECT * FROM relationships ORDER BY created_at DESC LIMIT $1', [Number(limit) || 500]
  );
  return rows.map(mapRelationship);
}

async function relationshipsForPerson(personId) {
  const { rows } = await neon.query(
    'SELECT * FROM relationships WHERE person_a = $1 OR person_b = $1', [personId]
  );
  return rows.map(mapRelationship);
}

/**
 * Insert an edge. Bulk/autosave paths are idempotent and want the existing row;
 * single-edge creation wants `null` so the API can return an honest 409.
 */
async function relInsertSQL(client, data, id, returnExisting = true) {
  const relationshipId = id || newId();
  const inserted = await client.query(
    `INSERT INTO relationships
       (id, tree_id, person_a, person_b, relationship_type, parent_role, lineage, kind, verified)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (tree_id, person_a, person_b, relationship_type, COALESCE(parent_role, ''))
     DO NOTHING RETURNING *`,
    [relationshipId, data.treeId, data.personA, data.personB, data.relationshipType,
      data.parentRole || null, data.lineage || null, data.kind || 'blood', data.verified !== false]
  );
  if (inserted.rows[0]) return mapRelationship(inserted.rows[0]);
  if (!returnExisting) return null;

  // The edge already exists. Return the authoritative row instead of a fresh
  // id that has no row behind it.
  const existing = await client.query(
    `SELECT * FROM relationships
      WHERE tree_id = $1 AND person_a = $2 AND person_b = $3
        AND relationship_type = $4 AND COALESCE(parent_role, '') = COALESCE($5, '')
      LIMIT 1`,
    [data.treeId, data.personA, data.personB, data.relationshipType, data.parentRole || null]
  );
  return mapRelationship(existing.rows[0]);
}

/** Check the same uniqueness key used by relInsertSQL without writing a row. */
async function relationshipExists(client, data) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM relationships
      WHERE tree_id = $1 AND person_a = $2 AND person_b = $3
        AND relationship_type = $4 AND COALESCE(parent_role, '') = COALESCE($5, '')
      LIMIT 1`,
    [data.treeId, data.personA, data.personB, data.relationshipType, data.parentRole || null]
  );
  return rowCount > 0;
}

async function createRelationship(data) {
  const id = data.id || newId();
  const created = await mutate(
    async (client) => relInsertSQL(client, data, id, false),
    async (rel, client) => {
      if (!rel) return []; // duplicate: no phantom outbox event
      return [
        {
          eventType: 'relationship.created', aggregateType: 'relationship', aggregateId: id,
          payload: { treeId: data.treeId }, version: rel.version || 1,
        },
        ...await projectionSpecsForTrees(client, [data.treeId]),
      ];
    }
  );
  return created;
}

async function createRelationships(dataArray) {
  return mutate(async (client) => {
    for (const data of dataArray) await relInsertSQL(client, data, data.id || newId());
    return { count: dataArray.length };
  }, async (_result, client) => {
    const byTree = new Map();
    for (const data of dataArray) {
      byTree.set(data.treeId, (byTree.get(data.treeId) || 0) + 1);
    }
    const specs = [...byTree.entries()].map(([treeId, count]) => ({
      eventType: 'relationship.created', aggregateType: 'relationship', aggregateId: `relationships:${treeId}`,
      payload: { treeId, count }, version: 1,
    }));
    specs.push(...await projectionSpecsForTrees(client, [...byTree.keys()]));
    return specs;
  });
}

/* ------------------------------------------------- explicit family additions */

const EXPLICIT_LINEAGE = { father: 'paternal', mother: 'maternal' };

function explicitNextPosition(index) {
  return { x: 240 + (index % 4) * 260, y: 140 + Math.floor(index / 4) * 180 };
}

/**
 * Throw from inside the Neon transaction so every intermediate person insert is
 * rolled back when a relationship cannot be saved.
 */
function explicitError(code, side = null, details = {}) {
  switch (code) {
    case 'invalid_subject':
      return notFound('The person you selected was not found in this tree');
    case 'invalid_person':
      return badRequest('The selected person does not belong to this tree');
    case 'same_person':
      return badRequest('Choose two different people');
    case 'side_required':
      return badRequest('Choose whether this is the father’s or mother’s side of the family');
    case 'name_required':
      return badRequest('Enter a name for the new family member');
    case 'duplicate_person':
      return conflict('A person with this name and details already exists in this tree');
    case 'duplicate_relationship':
      return conflict('This relationship already exists');
    case 'duplicate_spouse':
      return conflict('This spouse is already recorded');
    case 'multiple_spouses':
      return conflict('KinMap records one spouse per person. Select the recorded spouse or change the existing relationship first.');
    case 'intermediate_required':
      return conflict(`Select or create the ${side || 'parent'} first. KinMap never invents an unknown person.`);
    case 'anchor_required':
      return conflict(`Select or create the ${side || 'required family member'} first. KinMap never invents an unknown person.`);
    case 'invalid_anchor':
      return badRequest('That anchor cannot be used for this relationship');
    case 'gender_mismatch':
      return badRequest('The selected person’s recorded gender does not match this relationship');
    case 'ambiguous_intermediate':
      return conflict(
        `More than one ${side || 'parent'} is recorded. Select the correct one before saving this relationship.`,
        { details: { candidates: details.candidates || [] } }
      );
    case 'cycle_detected':
      return conflict('That relationship would create a parent-child cycle');
    case 'invalid_relation':
      return badRequest('That relationship is not supported');
    default:
      return badRequest('The relationship could not be saved');
  }
}

async function resolveExplicitPerson(client, {
  treeId, spec, existingPeople, createdPeople, createdBy, expectedGender = null,
}) {
  if (!spec || typeof spec !== 'object') return { error: 'invalid_person' };

  const matchesGender = (person) => !expectedGender || !person.gender || person.gender === expectedGender;

  if (spec.personId) {
    const id = String(spec.personId);
    const known = [...existingPeople, ...createdPeople].find((person) => String(person.id) === id);
    const stored = known ? null : (await client.query(
      'SELECT * FROM people WHERE id = $1 AND tree_id = $2', [id, treeId]
    )).rows[0];
    const mapped = known || (stored ? mapPerson(stored) : null);
    if (!mapped) return { error: 'invalid_person' };
    if (!matchesGender(mapped)) return { error: 'gender_mismatch' };
    return { person: mapped };
  }

  const input = spec.newPerson || spec;
  const data = preparePersonData({
    ...input,
    gender: input.gender || expectedGender || null,
    treeId,
    createdBy,
    isUnknown: false,
    unknownKind: null,
    position: input.position || explicitNextPosition(existingPeople.length + createdPeople.length),
  });
  if (!data.displayName) return { error: 'name_required' };
  if (findDuplicatePerson([...existingPeople, ...createdPeople], data)) {
    return { error: 'duplicate_person' };
  }

  const id = newId();
  await personInsertSQL(client, data, id);
  const { rows } = await client.query('SELECT * FROM people WHERE id = $1', [id]);
  const person = mapPerson(rows[0]);
  createdPeople.push(person);
  return { person };
}

async function recordedParentsFor(client, treeId, subjectId, parentRole) {
  const { rows } = await client.query(
    `SELECT * FROM relationships
       WHERE tree_id = $1 AND person_b = $2
         AND (parent_role = $3 OR relationship_type = $3)
       ORDER BY created_at ASC`,
    [treeId, subjectId, parentRole]
  );
  return rows.map(mapRelationship);
}

const PARENT_EDGE_FILTER = `(
  relationship_type IN ('father','mother','parent','grandfather','grandmother')
  OR parent_role IS NOT NULL
)`;

async function parentEdgesFor(client, treeId) {
  const { rows } = await client.query(
    `SELECT person_a, person_b FROM relationships WHERE tree_id = $1 AND ${PARENT_EDGE_FILTER}`,
    [treeId]
  );
  return rows.map((row) => ({ from: String(row.person_a), to: String(row.person_b) }));
}

/** A parent edge from `from` to `to` is illegal when `to` already ancestors `from`. */
function createsCycle(edges, from, to) {
  if (from === to) return true;
  const children = new Map();
  for (const edge of edges) {
    if (!children.has(edge.from)) children.set(edge.from, new Set());
    children.get(edge.from).add(edge.to);
  }
  const stack = [String(to)];
  const seen = new Set();
  while (stack.length) {
    const current = stack.pop();
    if (current === String(from)) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const child of children.get(current) || []) stack.push(child);
  }
  return false;
}

async function hasSiblingLink(client, treeId, personA, personB) {
  const direct = await client.query(
    `SELECT 1 FROM relationships
      WHERE tree_id = $1 AND relationship_type IN ('brother','sister','sibling')
        AND ((person_a = $2 AND person_b = $3) OR (person_a = $3 AND person_b = $2))
      LIMIT 1`,
    [treeId, personA, personB]
  );
  if (direct.rowCount) return true;

  const shared = await client.query(
    `SELECT person_a FROM relationships
      WHERE tree_id = $1 AND person_b IN ($2, $3) AND ${PARENT_EDGE_FILTER}
      GROUP BY person_a HAVING COUNT(DISTINCT person_b) = 2 LIMIT 1`,
    [treeId, personA, personB]
  );
  return shared.rowCount > 0;
}

/** Record the explicitly chosen elder/younger order on both compared endpoints. */
async function applyBirthOrderUpdate(client, { update, resolvedIds, people }) {
  const targetId = resolvedIds[update.person];
  const relativeId = resolvedIds[update.relativeTo];
  if (!targetId || !relativeId) return;

  const fetchOrder = async (id) => {
    const known = people.find((person) => String(person.id) === String(id));
    if (known?.birthOrder !== null && known?.birthOrder !== undefined) return Number(known.birthOrder);
    const { rows } = await client.query('SELECT birth_order, birth_date FROM people WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) return null;
    if (row.birth_order !== null && row.birth_order !== undefined) return Number(row.birth_order);
    if (row.birth_date) {
      const year = Number(String(row.birth_date).slice(0, 4));
      if (Number.isFinite(year)) {
        await client.query('UPDATE people SET birth_order = $1 WHERE id = $2 AND birth_order IS NULL', [year, id]);
        return year;
      }
    }
    return null;
  };

  const relativeOrder = await fetchOrder(relativeId);
  const base = relativeOrder ?? 1;
  if (relativeOrder === null) {
    await client.query('UPDATE people SET birth_order = $1 WHERE id = $2 AND birth_order IS NULL', [base, relativeId]);
  }
  const targetOrder = update.age === 'elder' ? base - 1 : base + 1;
  await client.query('UPDATE people SET birth_order = $1 WHERE id = $2', [targetOrder, targetId]);
}

/**
 * Save one explicitly chosen family member as real, typed lineage in a single
 * Neon transaction. Intermediate people are only ever selected or named by an
 * admin — nothing here invents an unknown placeholder.
 */
async function addExplicitRelationship({
  treeId, subjectId, relation, plan, anchors = [],
  person = null, createdBy = null, verified = false,
}) {
  return mutate(async (client) => {
    if (!plan) throw explicitError('invalid_relation');

    const { rows: subjectRows } = await client.query(
      'SELECT * FROM people WHERE id = $1 AND tree_id = $2', [String(subjectId), treeId]
    );
    if (!subjectRows.length) throw explicitError('invalid_subject');
    const subjectIdValue = String(subjectRows[0].id);
    const side = plan.side;
    const sideForError = side || '';

    const { rows: peopleRows } = await client.query(
      'SELECT * FROM people WHERE tree_id = $1 ORDER BY created_at ASC', [treeId]
    );
    const existingPeople = peopleRows.map(mapPerson);
    const createdPeople = [];
    const resolve = (spec, expectedGender = null) => resolveExplicitPerson(client, {
      treeId, spec, existingPeople, createdPeople, createdBy, expectedGender,
    });

    // Resolve ordered anchors first: hops refer to them by numeric position.
    const anchorIds = Array((plan.anchors || []).length).fill(null);
    for (let index = 0; index < (plan.anchors || []).length; index += 1) {
      const definition = plan.anchors[index];
      const spec = anchors[index]?.spec || null;
      if (!spec) {
        if (definition.required) throw explicitError('anchor_required', definition.label || sideForError);
        continue;
      }
      if (spec.recorded === true) {
        if (!definition.recordable) throw explicitError('invalid_anchor', definition.label || sideForError);
        if (!definition.side) throw explicitError('side_required');
        const recorded = await recordedParentsFor(client, treeId, subjectIdValue, definition.side);
        if (recorded.length > 1) throw explicitError('ambiguous_intermediate', definition.side, { candidates: recorded });
        if (!recorded.length) throw explicitError('anchor_required', definition.label || definition.side);
        anchorIds[index] = String(recorded[0].personA || recorded[0].source || '');
      } else {
        const resolved = await resolve(spec, definition.gender || null);
        if (resolved.error) throw explicitError(resolved.error, definition.label || sideForError);
        anchorIds[index] = String(resolved.person.id);
      }
      if (!anchorIds[index] && definition.required) {
        throw explicitError('anchor_required', definition.label || sideForError);
      }
    }

    const relative = await resolve(person, plan.personGender || null);
    if (relative.error) throw explicitError(relative.error, sideForError);
    const targetId = String(relative.person.id);

    // One spouse per person is enforced before any row is inserted.
    if (plan.hops.some((item) => ['husband', 'wife', 'spouse'].includes(item.type))) {
      const { rows: spouseRows } = await client.query(
        `SELECT person_a, person_b, relationship_type FROM relationships
          WHERE tree_id = $1 AND relationship_type IN ('husband','wife','spouse')
            AND (person_a = $2 OR person_b = $2)`,
        [treeId, subjectIdValue]
      );
      const spouseIds = new Set(spouseRows.map((row) => (
        String(row.person_a) === subjectIdValue ? String(row.person_b) : String(row.person_a)
      )));
      if (spouseIds.size && !spouseIds.has(targetId)) throw explicitError('multiple_spouses');
      if (spouseIds.has(targetId)) {
        const recordedInThisDirection = spouseRows.some((row) => (
          String(row.person_a) === targetId && String(row.person_b) === subjectIdValue
          && ['husband', 'wife'].includes(String(row.relationship_type))
        ));
        if (!recordedInThisDirection) throw explicitError('duplicate_spouse');
      }
    }

    const relationships = [];
    const parentEdges = await parentEdgesFor(client, treeId);
    const anyAnchor = anchorIds.some(Boolean);

    for (const raw of plan.hops) {
      const endpoint = (token) => {
        if (token === 'subject') return subjectIdValue;
        if (token === 'person') return targetId;
        const match = /^anchor:(\d+)$/.exec(String(token || ''));
        return match ? anchorIds[Number(match[1])] || null : null;
      };
      const from = endpoint(raw.from);
      const to = endpoint(raw.to);
      if (!from || !to) continue; // Optional anchor was not supplied.
      if (raw.when === 'no-anchors' && anyAnchor) continue;
      if (raw.skipRole && anchorIds.some((id, index) => (
        id && plan.anchors[index]?.side === raw.skipRole
      ))) continue;

      const anchorToken = [raw.from, raw.to].find((token) => /^anchor:\d+$/.test(String(token || '')));
      const anchorIndex = anchorToken ? Number(String(anchorToken).split(':')[1]) : null;
      const hopSide = (anchorIndex !== null && plan.anchors[anchorIndex]?.side) || side;
      const type = raw.type === 'sideRole' ? hopSide : raw.type;
      const parentRole = raw.parentRole === 'side' ? hopSide : raw.parentRole || null;
      const lineage = raw.lineage === 'sideLineage' ? EXPLICIT_LINEAGE[hopSide] : raw.lineage || null;
      if (!type) throw explicitError('side_required');
      if (from === to) throw explicitError('same_person');

      // Optional/skip-duplicate hops are reconciliation links: when the typed
      // edge already exists, skip it before cycle validation. Otherwise adding
      // a grandparent through a recorded parent looks like a parent→child cycle.
      if ((raw.optional || raw.skipDuplicate) && await relationshipExists(client, {
        treeId, personA: from, personB: to, relationshipType: type, parentRole,
      })) continue;

      const isParentEdge = Boolean(parentRole) || ['father', 'mother', 'parent', 'grandfather', 'grandmother'].includes(type);
      if (isParentEdge && createsCycle(parentEdges, from, to)) throw explicitError('cycle_detected');
      if (raw.skipSiblingLink) {
        const [a, b] = raw.skipSiblingLink.map(endpoint);
        if (a && b && await hasSiblingLink(client, treeId, a, b)) continue;
      }

      const created = await relInsertSQL(client, {
        treeId,
        personA: from,
        personB: to,
        relationshipType: type,
        parentRole,
        lineage,
        kind: raw.kind || 'blood',
        verified,
        createdBy,
      }, newId(), false);
      if (!created) {
        if (raw.optional || raw.skipDuplicate) continue;
        throw explicitError('duplicate_relationship');
      }
      relationships.push(created);
      if (isParentEdge) parentEdges.push({ from, to });
    }

    if (!relationships.length) throw explicitError('duplicate_relationship');

    const resolvedIds = { subject: subjectIdValue, person: targetId };
    anchorIds.forEach((id, index) => { resolvedIds[`anchor:${index}`] = id; });
    for (const update of plan.updates || []) {
      await applyBirthOrderUpdate(client, { update, resolvedIds, people: existingPeople });
    }

    // Return authoritative values, including any explicit birth-order updates.
    const { rows: refreshedRows } = await client.query(
      'SELECT * FROM people WHERE tree_id = $1 ORDER BY created_at ASC', [treeId]
    );
    const refreshed = refreshedRows.map(mapPerson);
    const findPerson = (id) => refreshed.find((item) => String(item.id) === String(id)) || null;

    return {
      subject: findPerson(subjectIdValue),
      person: findPerson(targetId),
      createdPeople: createdPeople.map((item) => findPerson(item.id)).filter(Boolean),
      relationships,
    };
  }, async (result, client) => {
    if (result.error) return [];
    const events = [];
    if (result.createdPeople.length) {
      events.push({
        eventType: 'person.created', aggregateType: 'person',
        aggregateId: `people:${treeId}`,
        payload: { treeId, count: result.createdPeople.length }, version: 1,
      });
    }
    events.push({
      eventType: 'relationship.created', aggregateType: 'relationship',
      aggregateId: `relationships:${treeId}`,
      payload: { treeId, count: result.relationships.length, relation }, version: 1,
    });
    events.push(...await projectionSpecsForTrees(client, [treeId]));
    return events;
  });
}

async function deleteRelationship(id) {
  const before = await neon.query('SELECT tree_id FROM relationships WHERE id = $1', [id]);
  const treeId = before.rows[0]?.tree_id;
  return mutate(async (client) => {
    await client.query('DELETE FROM relationships WHERE id = $1', [id]);
    return { id, deleted: true };
  }, async (_result, client) => [
    {
      eventType: 'relationship.deleted', aggregateType: 'relationship', aggregateId: id,
      payload: { treeId }, version: 1,
    },
    ...await projectionSpecsForTrees(client, [treeId]),
  ]);
}

async function bulkReplaceRelationships(treeId, relationships) {
  return mutate(async (client) => {
    await client.query('DELETE FROM relationships WHERE tree_id = $1', [treeId]);
    for (const data of relationships) await relInsertSQL(client, data, data.id || newId());
    const { rows } = await client.query('SELECT * FROM relationships WHERE tree_id = $1', [treeId]);
    return rows.map(mapRelationship);
  }, async (rows, client) => {
    const version = await bumpTreeVersion(client, treeId);
    return [
      {
        eventType: 'relationship.created', aggregateType: 'relationship', aggregateId: `relationships:${treeId}`,
        payload: { treeId, count: rows.length, version }, version,
      },
      ...await treeProjectionSpecs(client, treeId, version),
    ];
  });
}

/* --------------------------------------------------------------- logs/history */

async function appendActivity(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO activity_logs (id, user_id, action, tree_id, details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [id, data.userId || null, data.action, data.treeId || null, json(data.details || {})]
  );
  return { id };
}

async function appendNotificationDelivery(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO notification_deliveries
       (id, user_id, event_type, title, body, data, status, reason)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`,
    [id, data.userId, data.eventType || 'notification', String(data.title || '').slice(0, 300),
      String(data.body || '').slice(0, 1000), json(data.data || {}), data.status || 'skipped',
      data.reason ? String(data.reason).slice(0, 500) : null]
  );
  return { id };
}

async function createAnnouncement(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO announcements (id, author_id, title, body, audience, recipient_count)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
    [id, data.authorId, data.title, data.body, json(data.audience || {}), Number(data.recipientCount) || 0]
  );
  const { rows } = await neon.query('SELECT * FROM announcements WHERE id = $1', [id]);
  return mapAnnouncement(rows[0]);
}

function mapAnnouncement(r) {
  if (!r) return null;
  return {
    id: r.id, authorId: r.author_id, title: r.title, body: r.body,
    audience: r.audience || {}, recipientCount: r.recipient_count,
    createdAt: r.created_at,
  };
}

async function listAnnouncements(limit = 50) {
  const { rows } = await neon.query(
    'SELECT * FROM announcements ORDER BY created_at DESC LIMIT $1', [Number(limit) || 50]
  );
  return rows.map(mapAnnouncement);
}

async function createBackupJob(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO backup_jobs (id, tree_id, requested_by, status, details)
     VALUES ($1,$2,$3,'pending',$4::jsonb)`,
    [id, data.treeId, data.requestedBy || null, json(data.details || {})]
  );
  return { id, status: 'pending' };
}

async function completeBackupJob(id, { status, archiveId, details = {} }) {
  await neon.query(
    `UPDATE backup_jobs
        SET status = $2, archive_id = $3, details = details || $4::jsonb, completed_at = now()
      WHERE id = $1`,
    [id, status, archiveId || null, json(details)]
  );
  const { rows } = await neon.query('SELECT * FROM backup_jobs WHERE id = $1', [id]);
  return mapBackupJob(rows[0]);
}

function mapBackupJob(r) {
  if (!r) return null;
  return {
    id: r.id, treeId: r.tree_id, requestedBy: r.requested_by, status: r.status,
    archiveId: r.archive_id, details: r.details || {},
    createdAt: r.created_at, completedAt: r.completed_at,
  };
}

async function listBackupJobs(treeId, limit = 50) {
  const { rows } = await neon.query(
    `SELECT * FROM backup_jobs ${treeId ? 'WHERE tree_id = $1' : ''}
      ORDER BY created_at DESC LIMIT $${treeId ? 2 : 1}`,
    treeId ? [treeId, Number(limit) || 50] : [Number(limit) || 50]
  );
  return rows.map(mapBackupJob);
}

async function listActivity({ treeId, userId, limit = 100 } = {}) {
  const conditions = [];
  const values = [];
  if (treeId) { values.push(treeId); conditions.push(`tree_id = $${values.length}`); }
  if (userId) { values.push(userId); conditions.push(`user_id = $${values.length}`); }
  values.push(limit);
  const { rows } = await neon.query(
    `SELECT * FROM activity_logs ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY created_at DESC LIMIT $${values.length}`, values
  );
  return rows.map((r) => ({
    id: r.id, userId: r.user_id, action: r.action, treeId: r.tree_id,
    details: r.details || {}, createdAt: r.created_at,
  }));
}

const treeLinkPairKey = (treeA, treeB) => [String(treeA), String(treeB)].sort().join(':');

async function listTreeLinks(treeId) {
  const { rows } = await neon.query(
    `SELECT l.*,
            CASE WHEN l.tree_a = $1 THEN tb.title ELSE ta.title END AS other_title
       FROM tree_links l
       JOIN family_trees ta ON ta.id = l.tree_a
       JOIN family_trees tb ON tb.id = l.tree_b
      WHERE l.tree_a = $1 OR l.tree_b = $1
      ORDER BY l.created_at DESC`,
    [treeId]
  );
  return rows.map((r) => ({
    id: r.id,
    treeId: String(r.tree_a) === String(treeId) ? r.tree_b : r.tree_a,
    title: r.other_title || 'Untitled tree',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
  }));
}

async function hasTreeLink(treeA, treeB) {
  if (!treeA || !treeB || String(treeA) === String(treeB)) return false;
  const { rowCount } = await neon.query(
    'SELECT 1 FROM tree_links WHERE pair_key = $1',
    [treeLinkPairKey(treeA, treeB)]
  );
  return rowCount > 0;
}

async function createTreeLink({ treeA, treeB, createdBy = null }) {
  const pairKey = treeLinkPairKey(treeA, treeB);
  const existing = await neon.query('SELECT * FROM tree_links WHERE pair_key = $1', [pairKey]);
  if (existing.rows[0]) {
    const row = existing.rows[0];
    return {
      id: row.id,
      treeA: row.tree_a,
      treeB: row.tree_b,
      pairKey: row.pair_key,
      alreadyLinked: true,
    };
  }

  const id = newId();
  await mutate(async (client) => {
    await client.query(
      `INSERT INTO tree_links (id, tree_a, tree_b, pair_key, created_by)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (pair_key) DO NOTHING`,
      [id, treeA, treeB, pairKey, createdBy]
    );
  }, () => ({
    eventType: 'tree.linked',
    aggregateType: 'tree',
    aggregateId: String(treeA),
    payload: { treeA, treeB, createdBy },
  }));
  return { id, treeA, treeB, pairKey, alreadyLinked: false };
}

async function deleteTreeLink(treeA, treeB) {
  const pairKey = treeLinkPairKey(treeA, treeB);
  return mutate(async (client) => {
    const { rowCount } = await client.query('DELETE FROM tree_links WHERE pair_key = $1', [pairKey]);
    return { success: rowCount > 0, deleted: rowCount > 0 };
  }, (result) => (result.deleted ? {
    eventType: 'tree.unlinked',
    aggregateType: 'tree',
    aggregateId: String(treeA),
    payload: { treeA, treeB },
  } : []));
}

async function listImportHistory({ limit = 100 } = {}) {
  const { rows } = await neon.query(
    `SELECT i.*, u.name AS user_name, t.title AS tree_title
       FROM import_history i
       LEFT JOIN users u ON u.id = i.user_id
       LEFT JOIN family_trees t ON t.id = i.tree_id
      ORDER BY i.created_at DESC LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    userName: r.user_name || 'Unknown user',
    treeId: r.tree_id,
    treeTitle: r.tree_title || 'Untitled tree',
    sourceTreeId: r.source_tree_id || null,
    filename: r.filename || '',
    summary: r.summary || {},
    createdAt: r.created_at,
  }));
}

async function listExportHistory({ limit = 100 } = {}) {
  const { rows } = await neon.query(
    `SELECT e.*, u.name AS user_name, t.title AS tree_title
       FROM export_history e
       LEFT JOIN users u ON u.id = e.user_id
       LEFT JOIN family_trees t ON t.id = e.tree_id
      ORDER BY e.created_at DESC LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    userName: r.user_name || 'Unknown user',
    treeId: r.tree_id,
    treeTitle: r.tree_title || 'Untitled tree',
    format: r.format,
    createdAt: r.created_at,
  }));
}

async function appendImportHistory(data) {
  const id = data.id || newId();
  const version = Number(data.version || 1);
  return mutate(async (client) => {
    await client.query(
      `INSERT INTO import_history (id, user_id, tree_id, source_tree_id, filename, summary)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
      [id, data.userId, data.treeId, data.sourceTreeId || null, data.filename || '', json(data.summary || {})]
    );
    return { id };
  }, () => ({
    eventType: 'import.stage',
    aggregateType: 'import',
    aggregateId: `stage:${id}`,
    payload: {
      stageId: id,
      treeId: data.treeId,
      version,
      filename: data.filename || 'import.kinmap',
      payload: data.payload || data.summary || {},
    },
    version,
  }));
}

async function appendExportHistory(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO export_history (id, user_id, tree_id, format) VALUES ($1,$2,$3,$4)`,
    [id, data.userId, data.treeId, data.format]
  );
  return { id };
}

async function appendCalculationHistory(data) {
  const id = data.id || newId();
  const personA = String(data.personA || '');
  const personB = String(data.personB || '');
  return mutate(async (client) => {
    await client.query(
      `INSERT INTO relationship_calculation_history (id, tree_id, person_a, person_b, result)
       VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [id, data.treeId, personA, personB, json(data.result || {})]
    );
    const { rows } = await client.query('SELECT version FROM family_trees WHERE id = $1', [data.treeId]);
    return { id, version: Number(rows[0]?.version || 1) };
  }, (result) => ({
    eventType: 'relationship.calculated',
    aggregateType: 'relationship-cache',
    aggregateId: `cache:${data.treeId}:${personA}:${personB}`,
    payload: {
      treeId: data.treeId, personA, personB,
      result: data.result || {}, version: result.version,
    },
    version: result.version,
  }));
}

async function listAdminStats() {
  const tables = ['family_trees', 'people', 'relationships', 'users', 'admins'];
  const stats = {};
  for (const table of tables) {
    const { rows } = await neon.query(`SELECT count(*)::int AS n FROM ${table}`);
    stats[table] = rows[0].n;
  }
  const { rows: visibility } = await neon.query(
    'SELECT visibility, count(*)::int AS n FROM family_trees GROUP BY visibility'
  );
  const { rows: unknown } = await neon.query('SELECT count(*)::int AS n FROM people WHERE is_unknown = true');
  const { rows: admins } = await neon.query("SELECT count(*)::int AS n FROM users WHERE role IN ('admin','main_admin')");
  return {
    trees: stats.family_trees, people: stats.people, relationships: stats.relationships,
    users: stats.users, admins: admins[0].n, unknownPeople: unknown[0].n,
    publicTrees: visibility.find((v) => v.visibility === 'public')?.n || 0,
    privateTrees: visibility.find((v) => v.visibility === 'private')?.n || 0,
    unlistedTrees: visibility.find((v) => v.visibility === 'unlisted')?.n || 0,
  };
}

/* ---------------------------------------------------------------- permissions */

async function getAdmin(userId) {
  const { rows } = await neon.query('SELECT * FROM admins WHERE user_id = $1', [userId]);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id, userId: r.user_id, permissions: r.permissions || [],
    status: r.status, addedBy: r.added_by, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

async function listAdmins() {
  const { rows } = await neon.query(
    `SELECT a.*, u.name, u.email, u.role FROM admins a JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC`
  );
  return rows.map((r) => ({
    id: r.id, userId: r.user_id, name: r.name, email: r.email, role: r.role,
    permissions: r.permissions || [], status: r.status, addedBy: r.added_by,
    createdAt: r.created_at,
  }));
}

async function upsertAdmin({ userId, permissions = [], status = 'active', addedBy }) {
  return mutate(async (client) => {
    const existing = await client.query('SELECT id FROM admins WHERE user_id = $1', [userId]);
    if (existing.rows.length) {
      await client.query(
        `UPDATE admins SET permissions = $2::jsonb, status = $3, updated_at = now() WHERE user_id = $1`,
        [userId, json(permissions), status]
      );
    } else {
      await client.query(
        `INSERT INTO admins (id, user_id, permissions, status, added_by) VALUES ($1,$2,$3::jsonb,$4,$5)`,
        [newId(), userId, json(permissions), status, addedBy || null]
      );
    }
    return getAdmin(userId);
  });
}

async function deleteAdmin(id) {
  await neon.query('DELETE FROM admins WHERE id = $1', [id]);
  return { id, deleted: true };
}

async function getTreePermissions(treeId) {
  const { rows } = await neon.query('SELECT * FROM tree_permissions WHERE tree_id = $1', [treeId]);
  return rows.map((r) => ({ id: r.id, treeId: r.tree_id, userId: r.user_id, permission: r.permission }));
}

async function grantTreePermission({ treeId, userId, permission, grantedBy }) {
  await neon.query(
    `INSERT INTO tree_permissions (id, tree_id, user_id, permission, granted_by)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tree_id, user_id, permission) DO NOTHING`,
    [newId(), treeId, userId, permission, grantedBy || null]
  );
  return { treeId, userId, permission };
}

async function revokeTreePermission(treeId, userId, permission) {
  await neon.query('DELETE FROM tree_permissions WHERE tree_id = $1 AND user_id = $2 AND permission = $3',
    [treeId, userId, permission]);
  return { deleted: true };
}

/* ------------------------------------------------------- shared collaboration */

const INVITE_SELECT = `
  SELECT i.*, t.title AS tree_title,
         ib.name AS invited_by_name, iu.name AS invited_user_name
    FROM tree_invitations i
    LEFT JOIN family_trees t ON t.id = i.tree_id
    LEFT JOIN users ib ON ib.id = i.invited_by
    LEFT JOIN users iu ON iu.id = i.invited_user_id`;

async function createTreeInvitation(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO tree_invitations
       (id, tree_id, email, role, permissions, token_hash, invited_by, message, expires_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)`,
    [id, data.treeId, String(data.email || '').trim().toLowerCase(), data.role || 'viewer',
      json(data.permissions || []), data.tokenHash, data.invitedBy || null,
      data.message || '', data.expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()]
  );
  const { rows } = await neon.query(`${INVITE_SELECT} WHERE i.id = $1`, [id]);
  return mapInvitation(rows[0]);
}

async function listTreeInvitations(treeId) {
  const { rows } = await neon.query(
    `${INVITE_SELECT} WHERE i.tree_id = $1 ORDER BY i.created_at DESC`, [treeId]
  );
  return rows.map(mapInvitation);
}

async function findTreeInvitationById(id) {
  const { rows } = await neon.query(`${INVITE_SELECT} WHERE i.id = $1`, [id]);
  return mapInvitation(rows[0]);
}

async function findTreeInvitationByTokenHash(tokenHash) {
  const { rows } = await neon.query(`${INVITE_SELECT} WHERE i.token_hash = $1`, [tokenHash]);
  return mapInvitation(rows[0]);
}

async function acceptTreeInvitation({ id, userId, permissions = [] }) {
  return mutate(async (client) => {
    const { rows } = await client.query(
      `UPDATE tree_invitations
          SET status = 'accepted', invited_user_id = $2, accepted_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'pending' AND expires_at > now()
        RETURNING *`,
      [id, userId]
    );
    if (!rows.length) return { accepted: false };

    for (const permission of [...new Set(permissions.map(String))]) {
      await client.query(
        `INSERT INTO tree_permissions (id, tree_id, user_id, permission, granted_by, updated_at)
         SELECT $1, i.tree_id, $2, $3, i.invited_by, now()
           FROM tree_invitations i WHERE i.id = $4
         ON CONFLICT (tree_id, user_id, permission) DO NOTHING`,
        [newId(), userId, permission, id]
      );
    }

    const invited = await client.query(`${INVITE_SELECT} WHERE i.id = $1`, [id]);
    return { accepted: true, invitation: mapInvitation(invited.rows[0]) };
  });
}

async function revokeTreeInvitation(id) {
  const { rows } = await neon.query(
    `UPDATE tree_invitations SET status = 'revoked', updated_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING id`, [id]
  );
  return { id, revoked: rows.length > 0 };
}

async function listTreeCollaborators(treeId) {
  const { rows } = await neon.query(
    `SELECT u.id, u.name, u.email, u.role, u.status,
            COALESCE(array_agg(p.permission ORDER BY p.permission)
              FILTER (WHERE p.permission IS NOT NULL), '{}') AS permissions,
            MIN(p.created_at) AS joined_at
       FROM tree_permissions p
       JOIN users u ON u.id = p.user_id
      WHERE p.tree_id = $1
      GROUP BY u.id, u.name, u.email, u.role, u.status
      ORDER BY joined_at ASC`, [treeId]
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, email: r.email, role: r.role,
    status: r.status, permissions: r.permissions || [],
    joinedAt: r.joined_at,
  }));
}

async function replaceTreeCollaboratorPermissions({ treeId, userId, permissions = [], grantedBy = null }) {
  await mutate(async (client) => {
    await client.query('DELETE FROM tree_permissions WHERE tree_id = $1 AND user_id = $2', [treeId, userId]);
    for (const permission of [...new Set(permissions.map(String))]) {
      await client.query(
        `INSERT INTO tree_permissions (id, tree_id, user_id, permission, granted_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (tree_id, user_id, permission) DO NOTHING`,
        [newId(), treeId, userId, permission, grantedBy]
      );
    }
    return { treeId, userId };
  });
  return listTreeCollaborators(treeId);
}

async function removeTreeCollaborator(treeId, userId) {
  const { rowCount } = await neon.query(
    'DELETE FROM tree_permissions WHERE tree_id = $1 AND user_id = $2', [treeId, userId]
  );
  return { treeId, userId, removed: rowCount > 0 };
}

/* -------------------------------------------------------------- app settings */

/* ---------------------------------------------------------- language terms */

function mapTerm(r) {
  if (!r) return null;
  return {
    id: r.id, _id: r.id, key: r.key, english: r.english, tamil: r.tamil,
    tanglish: r.tanglish, alternatives: r.alternatives || [],
    region: r.region || '', genderRequirement: r.gender_requirement || '',
    ageRequirement: r.age_requirement || '', approved: Boolean(r.approved),
    createdBy: r.created_by || null, reviewedBy: r.reviewed_by || null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

async function listLanguageTerms(approvedOnly = false) {
  const { rows } = await neon.query(
    `SELECT * FROM language_terms ${approvedOnly ? 'WHERE approved = true' : ''} ORDER BY key ASC`
  );
  return rows.map(mapTerm);
}

async function getLanguageTermByKey(key) {
  const { rows } = await neon.query('SELECT * FROM language_terms WHERE lower(key) = lower($1)', [key]);
  return mapTerm(rows[0]);
}

async function getLanguageTermById(id) {
  const { rows } = await neon.query('SELECT * FROM language_terms WHERE id = $1', [id]);
  return mapTerm(rows[0]);
}

async function createLanguageTerm(data) {
  const id = data.id || newId();
  await neon.query(
    `INSERT INTO language_terms
       (id, key, english, tamil, tanglish, alternatives, region, gender_requirement, age_requirement, approved, created_by)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)`,
    [id, data.key, data.english, data.tamil, data.tanglish, json(data.alternatives || []),
      data.region || '', data.genderRequirement || '', data.ageRequirement || '',
      data.approved !== false, data.createdBy || null]
  );
  return getLanguageTermById(id);
}

async function updateLanguageTerm(id, patch) {
  const sets = [];
  const values = [];
  const map = {
    key: 'key', english: 'english', tamil: 'tamil', tanglish: 'tanglish',
    alternatives: 'alternatives', region: 'region',
    genderRequirement: 'gender_requirement', ageRequirement: 'age_requirement',
    approved: 'approved', reviewedBy: 'reviewed_by',
  };
  for (const [field, column] of Object.entries(map)) {
    if (patch[field] !== undefined) {
      values.push(field === 'alternatives' ? json(patch[field]) : patch[field]);
      sets.push(`${column} = $${values.length}`);
    }
  }
  if (!sets.length) return getLanguageTermById(id);
  values.push(id);
  await neon.query(
    `UPDATE language_terms SET ${sets.join(', ')}, version = version + 1, updated_at = now() WHERE id = $${values.length}`,
    values
  );
  return getLanguageTermById(id);
}

async function deleteLanguageTerm(id) {
  await neon.query('DELETE FROM language_terms WHERE id = $1', [id]);
  return { id, deleted: true };
}

async function getUserSearchHistory(userId) {
  const profile = await getUserProfile(userId);
  return profile?.settings?.searchHistory || [];
}

async function setUserSearchHistory(userId, history) {
  const profile = await getUserProfile(userId);
  if (!profile) return [];
  const settings = { ...(profile.settings || {}), searchHistory: history.slice(0, 50) };
  await updateUserProfile(userId, { settings });
  return settings.searchHistory;
}

async function getAppSettings(key = 'global') {
  const { rows } = await neon.query('SELECT settings FROM app_settings WHERE key = $1', [key]);
  return rows[0]?.settings || {};
}

async function updateAppSettings(key, settings) {
  await neon.query(
    `INSERT INTO app_settings (key, settings, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()`,
    [key, json(settings)]
  );
  return getAppSettings(key);
}

module.exports = {
  newId, query: neon.query, withTransaction: neon.withTransaction,
  enqueueEvent, claimPendingEvents, markEventDone, markEventFailed, requeueStaleEvents,
  requeueFailedEvents, listSyncFailures,
  upsertSyncStatus, getSyncAppliedVersion, listSyncStatus,
  findUserByEmail, findUserByFirebaseUid, findUserById, findUserBySeedKey, listUsers, createUser, updateUser, deleteUser,
  getUserProfile, updateUserProfile,
  listDeviceTokens, upsertDeviceToken, clearDeviceTokens, revokeToken, isTokenRevoked,
  getTree, getTreeBySlug, findTreeBySeedKey, listTreesForUser, createTree, updateTree, deleteTree,
  setTreeShare, getPublicShare, getTreeBundle, refreshTreeProjections,
  getPerson, listPeople, listAllPeople, findUnidentifiedParent, findPersonBySeedKey, createPerson, createPeople,
  updatePerson, deletePerson, bulkReplacePeople, searchPeople,
  listRelationships, listAllRelationships, relationshipsForPerson, createRelationship, createRelationships,
  addExplicitRelationship, deleteRelationship, bulkReplaceRelationships,
  appendActivity, listActivity, appendImportHistory, appendExportHistory, appendCalculationHistory,
  listImportHistory, listExportHistory,
  appendNotificationDelivery, createAnnouncement, listAnnouncements,
  createBackupJob, completeBackupJob, listBackupJobs,
  listAdminStats, getAdmin, listAdmins, upsertAdmin, deleteAdmin,
  getTreePermissions, grantTreePermission, revokeTreePermission,
  createTreeInvitation, listTreeInvitations, findTreeInvitationById, findTreeInvitationByTokenHash,
  acceptTreeInvitation, revokeTreeInvitation,
  listTreeCollaborators, replaceTreeCollaboratorPermissions, removeTreeCollaborator,
  listTreeLinks, hasTreeLink, createTreeLink, deleteTreeLink,
  getAppSettings, updateAppSettings,
  getUserSearchHistory, setUserSearchHistory,
  listLanguageTerms, getLanguageTermByKey, getLanguageTermById,
  createLanguageTerm, updateLanguageTerm, deleteLanguageTerm,
};
