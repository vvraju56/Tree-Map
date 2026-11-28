'use strict';

/**
 * Reliable background projection worker.
 *
 * Reads committed events from the Neon outbox and projects them into the
 * secondary stores (MongoDB, Turso). It never writes back to Neon except for
 * outbox/sync bookkeeping. Version guards in each projection prevent older
 * snapshots from overwriting newer authoritative data.
 */
const repo = require('../repositories/NeonRepository');
const mongoStore = require('../stores/MongoStore');
const tursoArchive = require('../db/turso');

const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 2000;
const BATCH_SIZE = 25;

let timer = null;
let running = false;
let stopped = false;

function backoffMs(attempt) {
  return Math.min(BASE_DELAY_MS * (2 ** Math.max(0, attempt - 1)), 32000);
}

/** Decide which targets apply to an event. */
function targetsFor(eventType) {
  switch (eventType) {
    case 'tree.snapshot':
    case 'graph.rebuild':
    case 'relationship.calculated':
      return ['mongo'];
    case 'tree.archived':
    case 'backup.metadata':
      return ['turso'];
    case 'import.stage':
      return ['mongo', 'turso'];
    case 'tree.created':
    case 'tree.updated':
    case 'tree.deleted':
    case 'tree.linked':
    case 'tree.unlinked':
    case 'person.created':
    case 'person.updated':
    case 'person.deleted':
    case 'relationship.created':
    case 'relationship.deleted':
    case 'user.created':
    case 'user.updated':
    case 'user.deleted':
      return ['mongo', 'turso'];
    default:
      // Unknown committed events still get an explicit, auditable projection
      // attempt. Never silently mark an event done with zero targets.
      return ['mongo', 'turso'];
  }
}

/** Version guard shared by every target: skip when target is already newer. */
function isStale(event, appliedVersion) {
  if (appliedVersion === null || appliedVersion === undefined) return false;
  return Number(appliedVersion) >= Number(event.version);
}

async function applyToMongo(event) {
  const payload = event.payload || {};
  switch (event.event_type) {
    case 'tree.snapshot':
      return mongoStore.saveTreeSnapshot({
        treeId: payload.treeId || event.aggregate_id,
        version: event.version,
        title: payload.title,
        people: payload.people || [],
        relationships: payload.relationships || [],
        positions: payload.positions || {},
      });
    case 'graph.rebuild':
      return mongoStore.saveGraphDocument({
        treeId: payload.treeId || event.aggregate_id,
        version: event.version,
        nodes: payload.nodes || [],
        edges: payload.edges || [],
      });
    case 'import.stage':
      return mongoStore.stageImport({ eventId: event.id, ...payload, version: event.version });
    case 'relationship.calculated':
      return mongoStore.cacheRelationship({
        treeId: payload.treeId,
        personA: payload.personA,
        personB: payload.personB,
        result: payload.result,
        version: event.version,
      });
    case 'tree.created':
    case 'tree.updated':
    case 'person.created':
    case 'person.updated':
    case 'person.deleted':
    case 'relationship.created':
    case 'relationship.deleted':
    case 'tree.linked':
    case 'tree.unlinked':
    case 'user.created':
    case 'user.updated':
    case 'user.deleted':
      return mongoStore.recordAggregateEvent(event);
    case 'tree.deleted':
      return mongoStore.removeTreeData(event.aggregate_id);
    default:
      return mongoStore.recordAggregateEvent(event);
  }
}

async function applyToTurso(event) {
  const payload = event.payload || {};
  switch (event.event_type) {
    case 'tree.archived':
      return tursoArchive.archiveSnapshot({
        id: `snapshot-${event.id}`,
        treeId: payload.treeId || event.aggregate_id,
        version: event.version,
        title: payload.title,
        payload: payload.snapshot || payload,
      });
    case 'backup.metadata':
    case 'tree.created':
    case 'tree.updated':
    case 'tree.deleted':
    case 'import.stage':
    case 'person.created':
    case 'person.updated':
    case 'person.deleted':
    case 'relationship.created':
    case 'relationship.deleted':
    case 'user.created':
    case 'user.updated':
    case 'user.deleted':
    case 'tree.linked':
    case 'tree.unlinked':
    default:
      return tursoArchive.recordBackup({
        id: `backup-${event.id}`,
        treeId: payload.treeId || event.aggregate_id,
        eventType: event.event_type,
        version: event.version,
        details: payload,
      });
  }
}

async function projectEvent(event, target) {
  const appliedVersion = await repo.getSyncAppliedVersion(target, event.aggregate_id);
  if (isStale(event, appliedVersion)) {
    await repo.upsertSyncStatus({
      target, eventId: event.id, aggregateId: event.aggregate_id,
      status: 'skipped', attempts: event.attempts + 1, appliedVersion,
      lastError: `Target version ${appliedVersion} >= event version ${event.version}`,
    });
    return 'skipped';
  }

  const outcome = target === 'mongo'
    ? await applyToMongo(event)
    : await applyToTurso(event);

  if (outcome && outcome.applied === false && outcome.reason === 'newer-or-equal-version-exists') {
    await repo.upsertSyncStatus({
      target, eventId: event.id, aggregateId: event.aggregate_id,
      status: 'skipped', attempts: event.attempts + 1, appliedVersion,
      lastError: outcome.reason,
    });
    return 'skipped';
  }

  if (outcome && outcome.applied === false && outcome.reason) {
    throw new Error(`Projection skipped: ${outcome.reason}`);
  }

  await repo.upsertSyncStatus({
    target, eventId: event.id, aggregateId: event.aggregate_id,
    status: 'applied', attempts: event.attempts + 1, appliedVersion: event.version,
    lastError: outcome?.reason || null,
  });
  return 'applied';
}

/** Process one batch. Returns the number of events handled. */
async function processBatch() {
  const events = await repo.claimPendingEvents(BATCH_SIZE);
  let handled = 0;
  for (const event of events) {
    const targets = targetsFor(event.event_type);
    const completed = new Map();
    try {
      for (const target of targets) {
        completed.set(target, await projectEvent(event, target));
      }
      await repo.markEventDone(event.id);
      handled++;
    } catch (err) {
      const attempts = event.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      await repo.markEventFailed(event.id, err.message, attempts, failed ? null : new Date(Date.now() + backoffMs(attempts)));
      for (const target of targets) {
        if (completed.has(target)) continue; // Keep the truthful applied/skipped row.
        const appliedVersion = await repo.getSyncAppliedVersion(target, event.aggregate_id);
        await repo.upsertSyncStatus({
          target, eventId: event.id, aggregateId: event.aggregate_id,
          status: 'failed', attempts, lastError: err.message, appliedVersion,
        });
      }
      console.error(`[kinmap][sync] event ${event.id} failed (attempt ${attempts}): ${err.message}`);
    }
  }
  return handled;
}

async function tick() {
  if (running || stopped) return;
  running = true;
  try {
    const handled = await processBatch();
    if (handled) console.log(`[kinmap][sync] projected ${handled} event(s)`);
  } catch (err) {
    console.error(`[kinmap][sync] batch failed: ${err.message}`);
  } finally {
    running = false;
  }
}

function startSyncWorker() {
  if (timer) return;
  stopped = false;
  const interval = Number(process.env.SYNC_INTERVAL_MS || 10000);
  timer = setInterval(tick, interval);
  timer.unref?.();
  console.log(`[kinmap][sync] worker started (interval ${interval}ms)`);
  // No worker is running at startup, so every `processing` row is an orphan
  // from a previous process. Recover them immediately instead of waiting for
  // the 10-minute lease used during normal operation.
  repo.requeueStaleEvents(0)
    .then((count) => {
      if (count) console.log(`[kinmap][sync] recovered ${count} orphaned event(s)`);
      return tick();
    })
    .catch((err) => console.error(`[kinmap][sync] recovery failed: ${err.message}`));
}

function stopSyncWorker() {
  stopped = true;
  if (timer) clearInterval(timer);
  timer = null;
  console.log('[kinmap][sync] worker stopped');
}

module.exports = {
  startSyncWorker, stopSyncWorker, processBatch, tick, targetsFor, MAX_ATTEMPTS,
};
