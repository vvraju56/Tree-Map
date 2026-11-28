'use strict';

/**
 * MongoDB secondary store. Contains derived data only:
 *  - visualization snapshots
 *  - flexible graph documents
 *  - import staging
 *  - relationship calculation cache (analytics/display only, NEVER used to
 *    answer a relationship query)
 *
 * Writes are driven by the Neon outbox worker. A version guard prevents older
 * projections from overwriting newer ones.
 */
const mongoose = require('mongoose');

const snapSchema = new mongoose.Schema({
  _id: { type: String },
  treeId: { type: String, required: true, index: true },
  version: { type: Number, required: true },
  title: String,
  people: { type: Array, default: [] },
  relationships: { type: Array, default: [] },
  positions: { type: Object, default: {} },
}, { timestamps: true, collection: 'tree_snapshots' });
snapSchema.index({ treeId: 1, version: -1 });

const graphSchema = new mongoose.Schema({
  _id: { type: String },
  treeId: { type: String, required: true, index: true },
  version: { type: Number, required: true },
  nodes: { type: Array, default: [] },
  edges: { type: Array, default: [] },
}, { timestamps: true, collection: 'graph_documents' });

const stagingSchema = new mongoose.Schema({
  _id: { type: String },
  eventId: { type: String, required: true, index: true },
  treeId: String,
  version: Number,
  filename: String,
  payload: { type: Object, default: {} },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 60 * 60 * 1000) },
}, { timestamps: true, collection: 'import_staging' });
stagingSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const cacheSchema = new mongoose.Schema({
  _id: { type: String },
  treeId: { type: String, required: true, index: true },
  personA: String,
  personB: String,
  version: { type: Number, required: true },
  result: { type: Object, default: {} },
}, { timestamps: true, collection: 'relationship_cache' });
cacheSchema.index({ treeId: 1, personA: 1, personB: 1 }, { unique: true });

const aggregateSchema = new mongoose.Schema({
  _id: { type: String },
  aggregateId: { type: String, required: true, index: true },
  eventType: String,
  version: Number,
  payload: { type: Object, default: {} },
}, { timestamps: true, collection: 'aggregate_events' });

const models = {};
function model(name, schema) {
  if (!models[name]) models[name] = mongoose.model(name, schema);
  return models[name];
}

/**
 * Version guard: skip if a projection with an equal/newer version exists.
 * Sorting explicitly means a legacy collection with multiple rows for one key
 * is compared against the newest row, never an arbitrary older document.
 */
async function shouldApply(Model, filter, version) {
  const existing = await Model.findOne(filter).sort({ version: -1 }).lean();
  if (!existing) return true;
  return Number(existing.version) < Number(version);
}

async function saveTreeSnapshot({ treeId, version, title, people, relationships, positions }) {
  const Model = model('TreeSnapshot', snapSchema);
  const id = `snapshot-${treeId}`;
  if (!await shouldApply(Model, { _id: id }, version)) return { applied: false, reason: 'newer-or-equal-version-exists' };
  await Model.updateOne(
    { _id: id },
    { $set: { treeId, version, title, people, relationships, positions } },
    { upsert: true }
  );
  return { applied: true };
}

async function saveGraphDocument({ treeId, version, nodes, edges }) {
  const Model = model('GraphDocument', graphSchema);
  const id = `graph-${treeId}`;
  if (!await shouldApply(Model, { _id: id }, version)) return { applied: false, reason: 'newer-or-equal-version-exists' };
  await Model.updateOne({ _id: id }, { $set: { treeId, version, nodes, edges } }, { upsert: true });
  return { applied: true };
}

async function stageImport({ eventId, treeId, version, filename, payload }) {
  const Model = model('ImportStaging', stagingSchema);
  await Model.updateOne(
    { _id: `stage-${eventId}` },
    { $set: { eventId, treeId, version, filename, payload } },
    { upsert: true }
  );
  return { applied: true };
}

async function cacheRelationship({ treeId, personA, personB, result, version }) {
  const Model = model('RelationshipCache', cacheSchema);
  const key = `cache-${treeId}-${personA}-${personB}`;
  if (!await shouldApply(Model, { _id: key }, version)) return { applied: false, reason: 'newer-or-equal-version-exists' };
  await Model.updateOne(
    { _id: key },
    { $set: { treeId, personA, personB, version, result } },
    { upsert: true }
  );
  return { applied: true };
}

async function recordAggregateEvent(event) {
  const Model = model('AggregateEvent', aggregateSchema);
  await Model.updateOne(
    { _id: event.id },
    { $set: { aggregateId: event.aggregate_id, eventType: event.event_type, version: event.version, payload: event.payload } },
    { upsert: true }
  );
  return { applied: true };
}

async function removeTreeData(treeId) {
  await model('TreeSnapshot', snapSchema).deleteMany({ treeId });
  await model('GraphDocument', graphSchema).deleteMany({ treeId });
  await model('RelationshipCache', cacheSchema).deleteMany({ treeId });
  await model('AggregateEvent', aggregateSchema).deleteMany({ aggregateId: treeId });
  return { applied: true };
}

/** Read-only accessors for admin/analytics screens: always the newest projection. */
async function getSnapshot(treeId) {
  return model('TreeSnapshot', snapSchema).findOne({ treeId }).sort({ version: -1 }).lean();
}
async function getGraph(treeId) {
  return model('GraphDocument', graphSchema).findOne({ treeId }).sort({ version: -1 }).lean();
}
async function listStaging(limit = 50) {
  return model('ImportStaging', stagingSchema).find().sort({ createdAt: -1 }).limit(limit).lean();
}

module.exports = {
  saveTreeSnapshot, saveGraphDocument, stageImport, cacheRelationship,
  recordAggregateEvent, removeTreeData, getSnapshot, getGraph, listStaging,
};
