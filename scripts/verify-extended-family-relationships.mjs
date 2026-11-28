/**
 * Live verification for the extended explicit Add Family Member options.
 *
 * Every requested child, sibling, uncle, aunt, nephew, niece and cousin button
 * is exercised against the running API and Neon. The script asserts that the
 * saved rows are real parent/sibling links (never uncle/aunt/nephew/niece/
 * cousin shortcuts), that terminology is directional, and that rollback and
 * cycle protection remain honest. No fixtures or simulated success are used.
 *
 * Usage: node scripts/verify-extended-family-relationships.mjs [http://localhost:5000/api]
 * Env: DATABASE_URL, PGSSLMODE.
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { Pool } = require('pg');

const BASE = (process.argv[2] || process.env.API_BASE || 'http://localhost:5000/api').replace(/\/$/, '');
const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap';
const PGSSLMODE = process.env.PGSSLMODE || 'disable';
const STAMP = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
const unique = (prefix) => `${prefix} ${STAMP}`;

let failures = 0;
const check = (condition, label, extra = '') => {
  if (!condition) failures += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}${extra ? ` (${extra})` : ''}`);
};

const pg = new Pool({
  connectionString: DATABASE_URL,
  ssl: PGSSLMODE === 'disable' ? undefined : { rejectUnauthorized: PGSSLMODE === 'verify-full' },
});

async function request(path, { method = 'GET', token, body, expect } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (expect !== undefined) {
    check(res.status === expect, `${method} ${path} → ${expect}`, `received ${res.status}${data.message ? ` (${data.message})` : ''}`);
  }
  return { res, data };
}

const id = (person) => String(person?.id || person?._id || '');
const relsOf = (data) => data?.relationships || data?.data?.relationships || [];
const SHORTCUT_TYPES = new Set(['uncle', 'aunt', 'nephew', 'niece', 'cousin']);
const noShortcuts = (relationships, label) => check(
  relationships.every((rel) => !SHORTCUT_TYPES.has(String(rel.relationshipType).toLowerCase())),
  `${label}: no shortcut uncle/aunt/nephew/niece/cousin rows`,
  relationships.map((rel) => rel.relationshipType).join(',')
);

async function addRelative(token, treeId, payload, expect = 201) {
  return request('/relationships/add-family', {
    method: 'POST', token, body: { ...payload, treeId }, expect,
  });
}

async function terminology(token, treeId, personA, personB, label, expectedKey, expectedLineage) {
  const { data } = await request(
    `/relationships/shortest-path?personA=${personA}&personB=${personB}&treeId=${treeId}`, { token }
  );
  const route = data?.result?.primary || {};
  const term = route.terminology || {};
  check(String(term.key || '') === expectedKey, `${label} terminology is ${expectedKey}`,
    `${term.key || 'none'} / ${term.english || 'no term'}`);
  check(Boolean(term.tamil && term.tanglish), `${label} includes Tamil and Tanglish`,
    `${term.tamil || '-'} / ${term.tanglish || '-'}`);
  if (expectedLineage) {
    const expectedColor = expectedLineage === 'paternal' ? '#EF4444' : '#3B82F6';
    check(route.lineage === expectedLineage, `${label} is classified as ${expectedLineage}`, route.lineage || 'none');
    check(route.color === expectedColor, `${label} uses ${expectedColor}`, route.color || 'none');
  }
  return data?.result || {};
}

async function main() {
  console.log(`KinMap extended family relationship verification → ${BASE}\n`);

  const registered = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Extended Family Verifier', email: `extended-verify-${STAMP}@example.com`, password: 'ExtendedVerify123!' },
    expect: 201,
  });
  const token = registered.data?.token;
  check(Boolean(token), 'real account registered through API');
  if (!token) return;

  const treeResult = await request('/trees', {
    method: 'POST', token, body: { title: unique('Extended Family Verification Tree') }, expect: 201,
  });
  const treeId = id(treeResult.data?.tree);
  check(Boolean(treeId), 'real tree created through API');
  if (!treeId) return;

  try {
    const rootResult = await addRelative(token, treeId, {
      relation: 'root', rootPerson: { originalName: unique('Proband'), gender: 'other' },
    });
    const rootId = id(rootResult.data?.person);
    check(Boolean(rootId), 'root member saved explicitly');

    const fatherResult = await addRelative(token, treeId, {
      relation: 'father', subjectId: rootId,
      person: { newPerson: { originalName: unique('Father'), gender: 'male' } },
    });
    const fatherId = id(fatherResult.data?.person);
    const motherResult = await addRelative(token, treeId, {
      relation: 'mother', subjectId: rootId,
      person: { newPerson: { originalName: unique('Mother'), gender: 'female' } },
    });
    const motherId = id(motherResult.data?.person);
    check(Boolean(fatherId && motherId), 'father and mother saved as typed parents');

    // --- Children -----------------------------------------------------------
    const sonResult = await addRelative(token, treeId, {
      relation: 'son', subjectId: rootId,
      person: { newPerson: { originalName: unique('Son'), gender: 'male' } },
      anchors: [
        { spec: { newPerson: { originalName: unique('Son Father'), gender: 'male' } } },
        { spec: { newPerson: { originalName: unique('Son Mother'), gender: 'female' } } },
      ],
    });
    const sonId = id(sonResult.data?.person);
    const sonRels = relsOf(sonResult.data);
    check(sonRels.length === 3 && sonRels.every((rel) => ['parent', 'father', 'mother'].includes(rel.relationshipType)),
      'Son creates parent/father/mother links for a known parent pair', `${sonRels.length} links`);
    check((sonResult.data?.createdPeople || []).every((person) => person.isUnknown === false),
      'Son creates no unknown placeholders');
    noShortcuts(sonRels, 'Son');

    const daughterResult = await addRelative(token, treeId, {
      relation: 'daughter', subjectId: fatherId,
      person: { newPerson: { originalName: unique('Daughter'), gender: 'female' } },
      anchors: [null, { spec: { newPerson: { originalName: unique('Daughter Mother'), gender: 'female' } } }],
    });
    const daughterRels = relsOf(daughterResult.data);
    check(daughterRels.length === 2 && daughterRels.some((rel) => rel.relationshipType === 'father')
      && daughterRels.some((rel) => rel.relationshipType === 'mother'),
    'Daughter supports a father with one known mother and no invented parent');
    noShortcuts(daughterRels, 'Daughter');

    const daughterId = id(daughterResult.data?.person);
    const down = await terminology(token, treeId, fatherId, daughterId,
      'Father → Daughter', 'daughter');
    check(down.color === '#EF4444' || down.paternal?.color === '#EF4444', 'paternal child route is red');
    const up = await terminology(token, treeId, daughterId, fatherId, 'Daughter → Father', 'father');
    check(up.color === '#EF4444' || up.paternal?.color === '#EF4444', 'reverse parent route is red');

    // --- Siblings -----------------------------------------------------------
    const brotherResult = await addRelative(token, treeId, {
      relation: 'brother', subjectId: rootId, relationAge: 'elder',
      person: { newPerson: { originalName: unique('Elder Brother'), gender: 'male' } },
      anchors: [{ spec: { personId: fatherId } }, null],
    });
    const brotherId = id(brotherResult.data?.person);
    const brotherRels = relsOf(brotherResult.data);
    check(brotherRels.length === 1 && brotherRels[0].relationshipType === 'father'
      && String(brotherRels[0].personA) === fatherId,
    'Brother is linked through a shared father without duplicating the parent');
    noShortcuts(brotherRels, 'Brother');

    const sisterResult = await addRelative(token, treeId, {
      relation: 'sister', subjectId: rootId, relationAge: 'younger',
      person: { newPerson: { originalName: unique('Younger Sister'), gender: 'female' } },
      anchors: [null, { spec: { personId: motherId } }],
    });
    const sisterId = id(sisterResult.data?.person);
    const sisterRels = relsOf(sisterResult.data);
    check(sisterRels.length === 1 && sisterRels[0].relationshipType === 'mother'
      && String(sisterRels[0].personA) === motherId,
    'Sister is linked through a shared mother (half-sibling supported)');
    noShortcuts(sisterRels, 'Sister');

    const incompleteSibling = await addRelative(token, treeId, {
      relation: 'sister', subjectId: rootId,
      person: { newPerson: { originalName: unique('Incomplete Sibling'), gender: 'female' } },
      anchors: [null, null],
    });
    check(relsOf(incompleteSibling.data).some((rel) => rel.relationshipType === 'sibling'),
      'sibling with incomplete parent information uses a real sibling link');

    await terminology(token, treeId, rootId, brotherId, 'Proband → Elder Brother', 'elderBrother');
    await terminology(token, treeId, rootId, sisterId, 'Proband → Younger Sister', 'youngerSister');

    // --- Uncle and aunt -----------------------------------------------------
    const uncleCases = [
      { relation: 'fathersElderBrother', label: "Father's Elder Brother", key: 'fathersElderBrother', parentId: fatherId, gender: 'male' },
      { relation: 'fathersYoungerBrother', label: "Father's Younger Brother", key: 'fathersYoungerBrother', parentId: fatherId, gender: 'male' },
      { relation: 'mothersBrother', label: "Mother's Brother", key: 'mothersBrother', parentId: motherId, gender: 'male' },
      { relation: 'fathersSister', label: "Father's Sister", key: 'fathersSister', parentId: fatherId, gender: 'female' },
      { relation: 'mothersElderSister', label: "Mother's Elder Sister", key: 'mothersElderSister', parentId: motherId, gender: 'female' },
      { relation: 'mothersYoungerSister', label: "Mother's Younger Sister", key: 'mothersYoungerSister', parentId: motherId, gender: 'female' },
    ];
    for (const testCase of uncleCases) {
      const result = await addRelative(token, treeId, {
        relation: testCase.relation, subjectId: rootId,
        person: { newPerson: { originalName: unique(testCase.label), gender: testCase.gender } },
        anchors: [{ spec: { personId: testCase.parentId } }],
      });
      const resultRels = relsOf(result.data);
      const siblingLink = resultRels.find((rel) => ['brother', 'sister', 'sibling'].includes(rel.relationshipType));
      check(Boolean(siblingLink), `${testCase.label}: sibling link to the reference parent is saved`);
      noShortcuts(resultRels, testCase.label);
      await terminology(token, treeId, rootId, id(result.data?.person), testCase.label, testCase.key,
        testCase.relation.startsWith('father') ? 'paternal' : 'maternal');
    }

    // --- Nephew and niece ---------------------------------------------------
    const nephewCases = [
      { relation: 'brothersSon', label: "Brother's Son", key: 'brothersSon', siblingId: brotherId, gender: 'male' },
      { relation: 'brothersDaughter', label: "Brother's Daughter", key: 'brothersDaughter', siblingId: brotherId, gender: 'female' },
      { relation: 'sistersSon', label: "Sister's Son", key: 'sistersSon', siblingId: sisterId, gender: 'male' },
      { relation: 'sistersDaughter', label: "Sister's Daughter", key: 'sistersDaughter', siblingId: sisterId, gender: 'female' },
    ];
    for (const testCase of nephewCases) {
      const result = await addRelative(token, treeId, {
        relation: testCase.relation, subjectId: rootId,
        person: { newPerson: { originalName: unique(testCase.label), gender: testCase.gender } },
        anchors: [{ spec: { personId: testCase.siblingId } }],
      });
      const resultRels = relsOf(result.data);
      const parentLink = resultRels.find((rel) => String(rel.personA) === testCase.siblingId
        && String(rel.personB) === id(result.data?.person));
      check(Boolean(parentLink), `${testCase.label}: child link to the reference sibling is saved`);
      noShortcuts(resultRels, testCase.label);
      await terminology(token, treeId, rootId, id(result.data?.person), testCase.label, testCase.key,
        testCase.relation.startsWith('brother') ? 'paternal' : 'maternal');
    }

    // --- All eight cousin variants ------------------------------------------
    const cousinCases = [
      { relation: 'fathersBrothersSon', label: "Father's Brother's Son", key: 'fathersBrothersSon', parentId: fatherId, siblingGender: 'male', childGender: 'male' },
      { relation: 'fathersBrothersDaughter', label: "Father's Brother's Daughter", key: 'fathersBrothersDaughter', parentId: fatherId, siblingGender: 'male', childGender: 'female' },
      { relation: 'fathersSistersSon', label: "Father's Sister's Son", key: 'fathersSistersSon', parentId: fatherId, siblingGender: 'female', childGender: 'male' },
      { relation: 'fathersSistersDaughter', label: "Father's Sister's Daughter", key: 'fathersSistersDaughter', parentId: fatherId, siblingGender: 'female', childGender: 'female' },
      { relation: 'mothersBrothersSon', label: "Mother's Brother's Son", key: 'mothersBrothersSon', parentId: motherId, siblingGender: 'male', childGender: 'male' },
      { relation: 'mothersBrothersDaughter', label: "Mother's Brother's Daughter", key: 'mothersBrothersDaughter', parentId: motherId, siblingGender: 'male', childGender: 'female' },
      { relation: 'mothersSistersSon', label: "Mother's Sister's Son", key: 'mothersSistersSon', parentId: motherId, siblingGender: 'female', childGender: 'male' },
      { relation: 'mothersSistersDaughter', label: "Mother's Sister's Daughter", key: 'mothersSistersDaughter', parentId: motherId, siblingGender: 'female', childGender: 'female' },
    ];
    for (const testCase of cousinCases) {
      const result = await addRelative(token, treeId, {
        relation: testCase.relation, subjectId: rootId,
        person: { newPerson: { originalName: unique(testCase.label), gender: testCase.childGender } },
        anchors: [
          { spec: { personId: testCase.parentId } },
          { spec: { newPerson: { originalName: unique(`${testCase.label} Anchor`), gender: testCase.siblingGender } } },
        ],
      });
      const resultRels = relsOf(result.data);
      check((result.data?.createdPeople || []).length === 2 && resultRels.length === 2,
        `${testCase.label}: parent's sibling and cousin saved in one transaction`,
        `${(result.data?.createdPeople || []).length} people / ${resultRels.length} links`);
      noShortcuts(resultRels, testCase.label);
      await terminology(token, treeId, rootId, id(result.data?.person), testCase.label, testCase.key,
        testCase.relation.startsWith('father') ? 'paternal' : 'maternal');
    }

    // --- Integrity, rollback, cycle protection and direct Neon checks -------
    const peopleBeforeFailedAnchor = await request(`/trees/${treeId}/people`, { token });
    const beforeCount = peopleBeforeFailedAnchor.data?.people?.length || 0;
    const failedAnchor = await addRelative(token, treeId, {
      relation: 'fathersElderBrother', subjectId: rootId,
      person: { newPerson: { originalName: unique('Rolled Back Uncle'), gender: 'male' } },
      anchors: [null],
    }, 409);
    const peopleAfterFailedAnchor = await request(`/trees/${treeId}/people`, { token });
    check(/never invents/i.test(failedAnchor.data?.message || ''), 'missing required intermediate is reported honestly');
    check((peopleAfterFailedAnchor.data?.people?.length || 0) === beforeCount,
      'missing intermediate rolls back the candidate person');

    const cycle = await addRelative(token, treeId, {
      relation: 'father', subjectId: fatherId,
      person: { personId: sonId },
    }, 409);
    check(/cycle/i.test(cycle.data?.message || ''), 'parent-child cycles are rejected with 409');

    const refreshedPeople = await request(`/trees/${treeId}/people`, { token });
    const refreshedRels = await request(`/relationships?treeId=${encodeURIComponent(treeId)}`, { token });
    const people = refreshedPeople.data?.people || [];
    const relationships = refreshedRels.data?.relationships || [];
    check(people.length > 35 && relationships.length > 35, 'refresh returns all newly written people and links',
      `${people.length} people / ${relationships.length} links`);
    check(people.every((person) => !person.isUnknown), 'no new unknown placeholder exists in the refreshed tree');
    noShortcuts(relationships, 'Refreshed tree');

    const { rows: dbPeople } = await pg.query('SELECT id, is_unknown FROM people WHERE tree_id = $1', [treeId]);
    const { rows: dbRels } = await pg.query(
      'SELECT person_a, person_b, relationship_type, parent_role, lineage, kind FROM relationships WHERE tree_id = $1', [treeId]
    );
    check(dbPeople.length === people.length, 'Neon person rows match the API refresh', `${dbPeople.length} rows`);
    check(dbRels.length === relationships.length, 'Neon relationship rows match the API refresh', `${dbRels.length} rows`);
    check(dbPeople.every((row) => row.is_unknown === false), 'Neon contains zero unknown people for this tree');
    check(dbRels.every((row) => !SHORTCUT_TYPES.has(String(row.relationship_type).toLowerCase())),
      'Neon contains only real parent/sibling/marriage links for this flow');
    check(dbRels.some((row) => row.relationship_type === 'father' && row.lineage === 'paternal')
      && dbRels.some((row) => row.relationship_type === 'mother' && row.lineage === 'maternal'),
    'Neon preserves paternal red and maternal blue lineage metadata');

    const dictionary = await request('/public/dictionary', { token });
    const dictionaryKeys = new Set((dictionary.data?.terms || []).map((term) => term.key));
    check(cousinCases.every((testCase) => dictionaryKeys.has(testCase.key)),
      'all eight cousin terms are available from the configurable dictionary');
  } finally {
    await request(`/trees/${treeId}`, { method: 'DELETE', token }).catch(() => {});
    await pg.end().catch(() => {});
  }
}

main()
  .catch((error) => {
    failures += 1;
    console.error(`EXTENDED_FAMILY_VERIFY_FAILED ${error.stack || error.message}`);
  })
  .finally(() => {
    console.log(`\n${failures === 0 ? '✅ Extended family relationship checks passed.' : `❌ ${failures} extended family relationship check(s) failed.`}`);
    process.exitCode = failures ? 1 : 0;
  });
