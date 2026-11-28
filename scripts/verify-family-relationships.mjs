/**
 * Live verification for explicit family relationships.
 *
 * Exercises every supported relationship against the running API and Neon,
 * including typed spouse/parent links, all four grandparent sides, existing
 * person reuse, duplicate prevention, missing-parent honesty and refresh
 * persistence. No fixtures are simulated — all reads/writes hit real services.
 *
 * Usage: node scripts/verify-family-relationships.mjs [http://localhost:5000/api]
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

async function addRelative(token, treeId, payload, expect = 201) {
  return request('/relationships/add-family', {
    method: 'POST', token, body: { ...payload, treeId }, expect,
  });
}

async function main() {
  console.log(`KinMap explicit family relationship verification → ${BASE}\n`);

  const registered = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Family Verifier', email: `family-verify-${STAMP}@example.com`, password: 'FamilyVerify123!' },
    expect: 201,
  });
  const token = registered.data?.token;
  check(Boolean(token), 'real account registered through API');
  if (!token) return;

  const treeResult = await request('/trees', {
    method: 'POST', token, body: { title: unique('Family Verification Tree') }, expect: 201,
  });
  const treeId = id(treeResult.data?.tree);
  check(Boolean(treeId), 'real tree created through API');
  if (!treeId) return;

  try {
    // Root person: no parents, no unknown placeholders.
    const root = await addRelative(token, treeId, {
      relation: 'root',
      rootPerson: { originalName: unique('Proband'), gender: 'other' },
    });
    const rootId = id(root.data?.person);
    check(Boolean(rootId), 'first family member saved explicitly');
    check(relsOf(root.data).length === 0, 'root member has no invented parent relationships');
    check((root.data?.createdPeople || []).length === 0, 'root creation creates no extra people');

    const father = await addRelative(token, treeId, {
      relation: 'father', subjectId: rootId,
      person: { newPerson: { originalName: unique('Father'), gender: 'male' } },
    });
    const fatherId = id(father.data?.person);
    check(father.data?.relationships?.[0]?.relationshipType === 'father'
      && father.data?.relationships?.[0]?.parentRole === 'father'
      && father.data?.relationships?.[0]?.lineage === 'paternal', 'father is a typed paternal parent link');

    const mother = await addRelative(token, treeId, {
      relation: 'mother', subjectId: rootId,
      person: { newPerson: { originalName: unique('Mother'), gender: 'female' } },
    });
    const motherId = id(mother.data?.person);
    check(mother.data?.relationships?.[0]?.relationshipType === 'mother'
      && mother.data?.relationships?.[0]?.parentRole === 'mother'
      && mother.data?.relationships?.[0]?.lineage === 'maternal', 'mother is a typed maternal parent link');

    const husband = await addRelative(token, treeId, {
      relation: 'husband', subjectId: rootId,
      person: { newPerson: { originalName: unique('Husband'), gender: 'male' } },
    });
    check(husband.data?.relationships?.[0]?.relationshipType === 'husband'
      && husband.data?.relationships?.[0]?.kind === 'marriage'
      && husband.data?.relationships?.[0]?.parentRole === null, 'husband is a marriage edge, never a parent edge');

    const wife = await addRelative(token, treeId, {
      relation: 'wife', subjectId: fatherId,
      person: { personId: motherId },
    });
    check(wife.data?.relationships?.[0]?.relationshipType === 'wife'
      && wife.data?.relationships?.[0]?.kind === 'marriage'
      && wife.data?.relationships?.[0]?.parentRole === null, 'wife is a marriage edge, never a parent edge');
    check(id(wife.data?.person) === motherId, 'an existing person can be selected as a spouse');

    const beforeSecondSpouse = await request(`/trees/${treeId}/people`, { token });
    const secondSpouse = await addRelative(token, treeId, {
      relation: 'husband', subjectId: fatherId,
      person: { newPerson: { originalName: unique('Second Husband'), gender: 'male' } },
    }, 409);
    const afterSecondSpouse = await request(`/trees/${treeId}/people`, { token });
    check(/one spouse/i.test(secondSpouse.data?.message || ''), 'a second marriage is rejected by the explicit platform rule');
    check((afterSecondSpouse.data?.people?.length || 0) === (beforeSecondSpouse.data?.people?.length || 0),
      'the rejected second marriage rolls back its candidate person');

    const grandparentCases = [
      { label: 'paternal grandfather', relation: 'grandfather', side: 'father', parentId: fatherId, lineage: 'paternal' },
      { label: 'paternal grandmother', relation: 'grandmother', side: 'father', parentId: fatherId, lineage: 'paternal' },
      { label: 'maternal grandfather', relation: 'grandfather', side: 'mother', parentId: motherId, lineage: 'maternal' },
      { label: 'maternal grandmother', relation: 'grandmother', side: 'mother', parentId: motherId, lineage: 'maternal' },
    ];
    const grandparentIds = {};
    for (const testCase of grandparentCases) {
      const result = await addRelative(token, treeId, {
        relation: testCase.relation,
        relationSide: testCase.side,
        subjectId: rootId,
        intermediate: { recorded: true },
        person: { newPerson: { originalName: unique(testCase.label), gender: testCase.relation === 'grandfather' ? 'male' : 'female' } },
      });
      grandparentIds[testCase.label] = id(result.data?.person);
      const grandparentLink = relsOf(result.data).find((rel) => String(rel.personA) === grandparentIds[testCase.label]
        && String(rel.personB) === testCase.parentId);
      check(Boolean(grandparentLink) && grandparentLink.relationshipType === testCase.relation
        && grandparentLink.lineage === testCase.lineage
        && grandparentLink.parentRole === testCase.side, `${testCase.label} saved through the correct intermediate parent`);
    }

    // Grandparent with an explicitly created intermediate parent.
    const newLineage = await addRelative(token, treeId, {
      relation: 'grandfather', relationSide: 'father', subjectId: rootId,
      intermediate: { newPerson: { originalName: unique('New Father'), gender: 'male' } },
      person: { newPerson: { originalName: unique('New Paternal Grandfather'), gender: 'male' } },
    });
    check((newLineage.data?.createdPeople || []).length === 2 && relsOf(newLineage.data).length === 2,
      'explicit intermediate parent and grandparent are created together in one write');
    check((newLineage.data?.createdPeople || []).every((person) => person.isUnknown === false),
      'explicitly created lineage people are real people, not unknown placeholders');

    // Existing-person selection must reuse the row, not create a duplicate.
    const sibling = await request('/members', {
      method: 'POST', token, expect: 201,
      body: { treeId, originalName: unique('Sibling') },
    });
    const peopleBeforeReuse = await request(`/trees/${treeId}/people`, { token });
    const beforeCount = peopleBeforeReuse.data?.people?.length || 0;
    const reuse = await addRelative(token, treeId, {
      relation: 'father', subjectId: id(sibling.data?.person),
      person: { personId: fatherId },
    });
    const peopleAfterReuse = await request(`/trees/${treeId}/people`, { token });
    check(reuse.res.status === 201 && id(reuse.data?.person) === fatherId, 'existing person selected as father');
    check((peopleAfterReuse.data?.people?.length || 0) === beforeCount, 'selecting an existing person creates no duplicate person');

    const duplicate = await addRelative(token, treeId, {
      relation: 'mother', subjectId: rootId,
      person: { newPerson: { originalName: mother.data?.person?.originalName, gender: 'female' } },
    }, 409);
    check(duplicate.data?.message?.includes('already exists'), 'duplicate person creation is rejected with 409');

    const missingIntermediate = await addRelative(token, treeId, {
      relation: 'grandmother', relationSide: 'mother', subjectId: id(sibling.data?.person),
      person: { newPerson: { originalName: unique('Orphan Grandmother'), gender: 'female' } },
    }, 409);
    check(/Select or create the mother first/i.test(missingIntermediate.data?.message || ''),
      'missing intermediate parent is reported honestly instead of being invented');

    // Refresh from the API and from Neon directly.
    const refreshedPeople = await request(`/trees/${treeId}/people`, { token });
    const refreshedRels = await request(`/relationships?treeId=${encodeURIComponent(treeId)}`, { token });
    const people = refreshedPeople.data?.people || [];
    const relationships = refreshedRels.data?.relationships || [];
    check(people.length >= 11 && relationships.length >= 11, 'refreshed API data contains all explicit people and relationships');
    check(people.every((person) => !person.isUnknown), 'no unknown people exist in the refreshed tree');

    const { rows: dbPeople } = await pg.query('SELECT id, is_unknown FROM people WHERE tree_id = $1', [treeId]);
    const { rows: dbRels } = await pg.query(
      'SELECT person_a, person_b, relationship_type, parent_role, lineage, kind FROM relationships WHERE tree_id = $1', [treeId]
    );
    check(dbPeople.length === people.length, 'Neon person rows match the refreshed API response', `${dbPeople.length} rows`);
    check(dbRels.length === relationships.length, 'Neon relationship rows match the refreshed API response', `${dbRels.length} rows`);
    check(dbPeople.every((row) => row.is_unknown === false), 'Neon contains zero unknown people for this tree');
    check(dbRels.some((row) => row.relationship_type === 'husband' && row.kind === 'marriage' && row.parent_role === null),
      'Neon stores husband as a spouse record');
    check(dbRels.some((row) => row.relationship_type === 'wife' && row.kind === 'marriage' && row.parent_role === null),
      'Neon stores wife as a spouse record');
    const hasGrandparentSide = (relationshipType, parentRole, lineage) => dbRels.some((row) => (
      row.relationship_type === relationshipType && row.parent_role === parentRole && row.lineage === lineage
    ));
    check(
      hasGrandparentSide('grandfather', 'father', 'paternal')
      && hasGrandparentSide('grandmother', 'father', 'paternal')
      && hasGrandparentSide('grandfather', 'mother', 'maternal')
      && hasGrandparentSide('grandmother', 'mother', 'maternal'),
      'Neon stores all four explicit grandparent sides'
    );

    const paternal = await request(`/relationships/shortest-path?personA=${rootId}&personB=${grandparentIds['paternal grandfather']}&treeId=${treeId}`, { token });
    const maternal = await request(`/relationships/shortest-path?personA=${rootId}&personB=${grandparentIds['maternal grandmother']}&treeId=${treeId}`, { token });
    check(paternal.data?.result?.paternal?.lineage === 'paternal'
      && paternal.data?.result?.paternal?.color === '#EF4444', 'paternal route is recalculated and stays red');
    check(maternal.data?.result?.maternal?.lineage === 'maternal'
      && maternal.data?.result?.maternal?.color === '#3B82F6', 'maternal route is recalculated and stays blue');
  } finally {
    await request(`/trees/${treeId}`, { method: 'DELETE', token }).catch(() => {});
    await pg.end().catch(() => {});
  }
}

main()
  .catch((error) => {
    failures += 1;
    console.error(`FAMILY_VERIFY_FAILED ${error.stack || error.message}`);
  })
  .finally(() => {
    console.log(`\n${failures === 0 ? '✅ Explicit family relationship checks passed.' : `❌ ${failures} explicit family relationship check(s) failed.`}`);
    process.exitCode = failures ? 1 : 0;
  });
