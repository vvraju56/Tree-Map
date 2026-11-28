'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../utils/relationshipEngine');
const dictionary = require('../utils/kinshipDictionary');
const { sanitizeImportPayload } = require('../utils/exporter');

const people = [
  { _id: 'grandpa', displayName: 'Grandfather', gender: 'male' },
  { _id: 'grandma', displayName: 'Grandmother', gender: 'female' },
  { _id: 'father', displayName: 'Father', gender: 'male' },
  { _id: 'uncle', displayName: 'Uncle', gender: 'male' },
  { _id: 'raju', displayName: 'Raju', gender: 'male' },
  { _id: 'arun', displayName: 'Arun', gender: 'male' },
  { _id: 'stranger', displayName: 'Stranger', gender: null },
];

const rel = (a, b, type, parentRole, lineage) => ({
  _id: `${a}-${b}-${type}`,
  personA: a,
  personB: b,
  relationshipType: type,
  parentRole: parentRole || null,
  lineage: lineage || null,
  kind: 'blood',
  verified: true,
});

const relationships = [
  rel('grandpa', 'father', 'father', 'father', 'paternal'),
  rel('grandma', 'father', 'mother', 'mother', 'maternal'),
  rel('grandpa', 'uncle', 'father', 'father', 'paternal'),
  rel('grandma', 'uncle', 'mother', 'mother', 'maternal'),
  rel('father', 'raju', 'father', 'father', 'paternal'),
  rel('uncle', 'arun', 'father', 'father', 'paternal'),
];

function analyze(a, b) {
  return engine.analyzeRelationship({ people, relationships, personA: a, personB: b, dictionary });
}

test('finds the classic paternal first-cousin route', () => {
  const result = analyze('raju', 'arun');
  assert.equal(result.found, true);
  assert.ok(result.primary);
  assert.equal(result.primary.lineage, 'paternal');
  assert.equal(result.primary.terminology.key, 'firstCousin');
  assert.equal(result.primary.steps, 4);
  assert.deepEqual(result.primary.path, ['raju', 'father', 'grandpa', 'uncle', 'arun']);
  assert.match(result.primary.explanation.english, /Arun is Raju's first cousin/);
});

test('reverse direction changes explanation and keeps symmetric term', () => {
  const forward = analyze('raju', 'arun');
  const reverse = analyze('arun', 'raju');
  assert.equal(reverse.found, true);
  assert.notEqual(reverse.primary.explanation.english, forward.primary.explanation.english);
  assert.match(reverse.primary.explanation.english, /Raju is Arun's first cousin/);
});

test('parent/child terms are directional', () => {
  assert.equal(analyze('raju', 'father').primary.terminology.key, 'father');
  assert.equal(analyze('father', 'raju').primary.terminology.key, 'son');
});

test('grandparent chain is classified and named', () => {
  const result = analyze('raju', 'grandpa');
  assert.equal(result.primary.lineage, 'paternal');
  assert.equal(result.primary.terminology.key, 'paternalGrandfather');
});

test('returns a clean no-path result', () => {
  const result = analyze('raju', 'stranger');
  assert.equal(result.found, false);
  assert.equal(result.message, 'No known family connection found.');
  assert.equal(result.primary, null);
});

test('sanitizeImportPayload rejects bad payloads and caps data', () => {
  assert.throws(() => sanitizeImportPayload({ format: 'nope' }), /Unsupported import format/);
  assert.throws(
    () => sanitizeImportPayload({ format: 'kinmap', schemaVersion: 2, people: [], relationships: [] }),
    /Unsupported schemaVersion/
  );
  const clean = sanitizeImportPayload({
    format: 'kinmap',
    schemaVersion: 1,
    tree: { title: 'Demo' },
    people: [{ _id: 'p1', originalName: 'A', passwordHash: 'secret' }],
    relationships: [],
    layout: {},
  });
  assert.equal(clean.people.length, 1);
  assert.equal(clean.people[0].passwordHash, undefined);
});
