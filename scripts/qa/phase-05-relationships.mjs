/**
 * Phase 05 QA — explicit relationship write path.
 *
 * Every check talks to the running API and to Neon. Each relation key is exercised
 * with a fresh subject in one isolated tree; the tree is deleted in `finally`.
 */
import { createRequire } from 'node:module';
import {
  api, registerUser, createTree, deleteTree, addMember, addFamily,
  listPeople, listRelationships, pgOne, pgAll, pgCount, check, info, finish, close,
  unique, STAMP,
} from './lib.mjs';

const require = createRequire(import.meta.url);
const { DEFINITIONS, RELATION_KEYS } = require('../../backend/utils/explicitRelationshipPlan.js');

const SHORTCUT_TYPES = new Set(['uncle', 'aunt', 'nephew', 'niece', 'cousin']);
const CANONICAL_TYPES = new Set([
  'father', 'mother', 'parent', 'husband', 'wife',
  'grandfather', 'grandmother', 'brother', 'sister', 'sibling',
]);

const idOf = (value) => String(value?.id || value?._id || value?.personId || '');
const typeOf = (rel) => String(rel?.relationshipType || '').toLowerCase();
const unknownCount = (treeId) => pgCount(
  'SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1 AND (is_unknown OR display_name ILIKE $2)',
  [treeId, 'Unknown%']
);

const newSpec = (label, gender) => ({
  newPerson: { originalName: unique(`QA05 ${label}`), gender },
});

async function subjectFor(token, treeId, label, gender = 'other', birthOrder) {
  const person = await addMember(token, treeId, {
    originalName: unique(`QA05 Subject ${label}`),
    gender,
    ...(birthOrder === undefined ? {} : { birthOrder }),
  });
  return person;
}

async function personIdByName(treeId, name) {
  const row = await pgOne(
    'SELECT id FROM people WHERE tree_id = $1 AND display_name = $2 ORDER BY created_at DESC LIMIT 1',
    [treeId, name]
  );
  return row?.id ? String(row.id) : null;
}

/** Build a real, typed add-family payload for one documented relation key. */
function payloadFor(key, treeId, subjectId) {
  const definition = DEFINITIONS[key];
  const base = { treeId, relation: key, subjectId };
  const person = () => newSpec(key, definition.personGender);

  switch (key) {
    case 'root':
      return {
        treeId,
        relation: 'root',
        rootPerson: { originalName: unique('QA05 Root Member'), gender: 'other' },
      };
    case 'father':
    case 'mother':
    case 'husband':
    case 'wife':
      return { ...base, person: person() };
    case 'grandfather':
    case 'grandmother': {
      const side = key === 'grandmother' ? 'mother' : 'father';
      return {
        ...base,
        relationSide: side,
        anchors: [{ role: 'parent', side, spec: newSpec(`${key} parent`, definition.personGender) }],
        person: person(),
      };
    }
    case 'son':
    case 'daughter':
      return {
        ...base,
        anchors: [
          { role: 'parent', side: 'father', spec: newSpec(`${key} father`, 'male') },
          { role: 'parent', side: 'mother', spec: newSpec(`${key} mother`, 'female') },
        ],
        person: person(),
      };
    case 'brother':
    case 'sister':
      return {
        ...base,
        anchors: [{ role: 'parent', side: 'father', spec: newSpec(`${key} father`, 'male') }, null],
        person: person(),
      };
    default:
      break;
  }

  if (definition.group === 'Uncle' || definition.group === 'Aunt') {
    return {
      ...base,
      relationSide: definition.side,
      ...(definition.age ? { relationAge: definition.age } : {}),
      anchors: [{
        role: 'parent', side: definition.side,
        spec: newSpec(`${key} parent`, definition.anchors[0].gender),
      }],
      person: person(),
    };
  }
  if (definition.group === 'Nephew & Niece') {
    return {
      ...base,
      anchors: [{
        role: 'sibling',
        spec: newSpec(`${key} sibling`, definition.anchors[0].gender),
      }],
      person: person(),
    };
  }
  if (definition.group === 'Cousins') {
    return {
      ...base,
      relationSide: definition.side,
      anchors: [
        {
          role: 'parent', side: definition.side,
          spec: newSpec(`${key} parent`, definition.side === 'father' ? 'male' : 'female'),
        },
        { role: 'sibling', spec: newSpec(`${key} parent sibling`, definition.anchors[1].gender) },
      ],
      person: person(),
    };
  }
  throw new Error(`No QA payload builder for relation key ${key}`);
}

async function main() {
  const account = await registerUser('qa05-relationships');
  const token = account.token;
  const tree = await createTree(token, `QA05 Relationships ${STAMP}`);
  const treeId = idOf(tree);
  const userId = idOf(account.user);
  let relationChecks = 0;
  const coveredKeys = [];

  info('QA05 scope', `account=${account.email} tree=${treeId}`);
  info('Relation keys', RELATION_KEYS.join(','));

  try {
    // --- REL-001 … REL-029: one live add-family call per documented key -----
    for (const key of RELATION_KEYS) {
      relationChecks += 1;
      const checkId = `REL-${String(relationChecks).padStart(3, '0')}`;
      coveredKeys.push(key);

      const subject = key === 'root' ? null : await subjectFor(
        token, treeId, key, key === 'son' || key === 'daughter' ? 'male' : 'other'
      );
      const payload = payloadFor(key, treeId, subject ? idOf(subject) : null);
      const before = await listRelationships(token, treeId);
      const beforeIds = new Set(before.map(idOf));
      const unknownBefore = await unknownCount(treeId);

      const response = await addFamily(token,payload);
      const after = await listRelationships(token, treeId);
      const fresh = after.filter((rel) => !beforeIds.has(idOf(rel)));
      const types = fresh.map(typeOf);
      const neonRows = await Promise.all(fresh.map((rel) => pgOne(
        'SELECT id, relationship_type FROM relationships WHERE id = $1 AND tree_id = $2',
        [idOf(rel), treeId]
      )));
      const unknownAfter = await unknownCount(treeId);

      const created = response.status === 201;
      const canonicalLinks = key === 'root'
        ? fresh.length === 0
        : fresh.length > 0 && neonRows.every(Boolean);
      const onlyCanonical = types.every((type) => CANONICAL_TYPES.has(type) && !SHORTCUT_TYPES.has(type));
      const passed = created && canonicalLinks && onlyCanonical && unknownAfter === 0 && unknownAfter === unknownBefore;

      check(checkId, `add-family key ${key}`, passed, {
        expected: `HTTP 201, canonical links only (${key === 'root' ? 'none' : '>=1 in Neon'}), zero Unknown% rows`,
        actual: `HTTP ${response.status}; fresh types=[${types.join(',')}]; Neon rows=${neonRows.filter(Boolean).length}; Unknown% rows=${unknownAfter}`,
        evidence: JSON.stringify({
          key,
          subjectId: subject ? idOf(subject) : null,
          personId: idOf(response.data?.person),
          createdPeople: (response.data?.createdPeople || []).map(idOf),
          freshRelationshipIds: fresh.map(idOf),
          types,
          apiMessage: response.data?.message || null,
          dbVerifiedIds: neonRows.filter(Boolean).map((row) => String(row.id)),
          unknownBefore,
          unknownAfter,
        }),
      });
    }

    // --- REL-030: ordered anchors stay in their declared slots --------------
    {
      const firstSubject = await subjectFor(token, treeId, 'stable anchors A', 'female');
      const secondSubject = await subjectFor(token, treeId, 'stable anchors B', 'male');
      const fatherSpec = newSpec('Anchor0 Father', 'male');
      const motherSpec = newSpec('Anchor1 Mother', 'female');
      const sentinelSpec = newSpec('Anchor2 Sentinel', 'male');

      const first = await addFamily(token,{
        treeId,
        relation: 'son',
        subjectId: idOf(firstSubject),
        person: newSpec('Anchor Son', 'male'),
        anchors: [
          { role: 'parent', side: 'father', spec: fatherSpec },
          { role: 'parent', side: 'mother', spec: motherSpec },
        ],
      });
      const fatherId = await personIdByName(treeId, fatherSpec.newPerson.originalName);
      const motherId = await personIdByName(treeId, motherSpec.newPerson.originalName);

      const beforeIds = new Set((await listRelationships(token, treeId)).map(idOf));
      const second = await addFamily(token,{
        treeId,
        relation: 'daughter',
        subjectId: idOf(secondSubject),
        person: newSpec('Anchor Daughter', 'female'),
        anchors: [
          null,
          { role: 'parent', side: 'mother', spec: { personId: motherId } },
          { role: 'parent', side: 'father', spec: sentinelSpec },
        ],
      });
      const fresh = (await listRelationships(token, treeId)).filter((rel) => !beforeIds.has(idOf(rel)));
      const usedMotherAsMother = fresh.some((rel) => (
        String(rel.personA) === String(motherId) && typeOf(rel) === 'mother'
      ));
      const fatherWasShifted = fresh.some((rel) => (
        String(rel.personA) === String(fatherId) && idOf(second.data?.person) &&
        String(rel.personB) === idOf(second.data?.person)
      ));
      const sentinelId = await personIdByName(treeId, sentinelSpec.newPerson.originalName);
      const passed = first.status === 201 && second.status === 201
        && Boolean(fatherId && motherId) && usedMotherAsMother && !fatherWasShifted && !sentinelId;

      check('REL-030', 'Stable anchor indexes (0,1,2 with gap)', passed, {
        expected: 'anchor:1 stays index 1 when anchor:0 is null; anchor:2 is not compacted into an earlier slot',
        actual: `HTTP first=${first.status} second=${second.status}; motherAsMother=${usedMotherAsMother}; shiftedFather=${fatherWasShifted}; anchor2Person=${sentinelId || 'not created'}`,
        evidence: JSON.stringify({
          fatherId, motherId, sentinelId,
          daughterId: idOf(second.data?.person),
          freshTypes: fresh.map(typeOf),
          freshIds: fresh.map(idOf),
        }),
      });
    }

    // --- REL-031: elder/younger is explicit, not inferred from names --------
    {
      const proband = await addFamily(token,{
        treeId,
        relation: 'root',
        rootPerson: { originalName: unique('QA05 Middle Sibling'), gender: 'other', birthOrder: 1 },
      });
      const probandId = idOf(proband.data?.person);
      const elderBrotherSpec = newSpec('Zeta Younger Sounding Brother', 'male');
      const fatherSpec = newSpec('Shared Father', 'male');
      const elder = await addFamily(token,{
        treeId,
        relation: 'brother',
        subjectId: probandId,
        relationAge: 'elder',
        person: elderBrotherSpec,
        anchors: [{ role: 'parent', side: 'father', spec: fatherSpec }],
      });
      const fatherId = await personIdByName(treeId, fatherSpec.newPerson.originalName);
      const elderSisterSpec = newSpec('Alpha Younger Sounding Sister', 'female');
      const elderSister = await addFamily(token,{
        treeId,
        relation: 'sister',
        subjectId: probandId,
        relationAge: 'elder',
        person: elderSisterSpec,
        anchors: fatherId ? [{ role: 'parent', side: 'father', spec: { personId: fatherId } }] : [null],
      });
      const ids = [probandId, idOf(elder.data?.person), idOf(elderSister.data?.person)].filter(Boolean);
      const rows = await pgAll(
        'SELECT id, display_name, birth_order FROM people WHERE id = ANY($1::text[])',
        [ids]
      );
      const byId = new Map(rows.map((row) => [String(row.id), row]));
      const brotherOrder = Number(byId.get(idOf(elder.data?.person))?.birth_order);
      const sisterOrder = Number(byId.get(idOf(elderSister.data?.person))?.birth_order);
      const passed = elder.status === 201 && elderSister.status === 201
        && brotherOrder === 0 && sisterOrder === 0
        && !String(byId.get(idOf(elder.data?.person))?.display_name || '').toLowerCase().includes('elder')
        && !String(byId.get(idOf(elderSister.data?.person))?.display_name || '').toLowerCase().includes('elder');

      check('REL-031', 'Explicit elder/younger birth_order', passed, {
        expected: 'elder siblings stored birth_order=0 with proband birth_order=1, names do not imply age',
        actual: `brother.birth_order=${brotherOrder}, sister.birth_order=${sisterOrder}, proband.birth_order=${byId.get(probandId)?.birth_order}`,
        evidence: JSON.stringify(rows.map((row) => ({ id: String(row.id), name: row.display_name, birthOrder: row.birth_order }))),
      });
    }

    // --- REL-032: cycles are rejected inside the transaction ---------------
    {
      const proband = await subjectFor(token, treeId, 'cycle root', 'male');
      const father = await addFamily(token,{
        treeId,
        relation: 'father',
        subjectId: idOf(proband),
        person: newSpec('Cycle Father', 'male'),
      });
      const child = await addFamily(token,{
        treeId,
        relation: 'son',
        subjectId: idOf(proband),
        person: newSpec('Cycle Child', 'male'),
        anchors: [null, null],
      });
      const beforePeople = (await listPeople(token, treeId)).length;
      const beforeRels = (await listRelationships(token, treeId)).length;
      const attempt = await addFamily(token,{
        treeId,
        relation: 'father',
        subjectId: idOf(proband),
        person: { personId: idOf(child.data?.person) },
      });
      const afterPeople = (await listPeople(token, treeId)).length;
      const afterRels = (await listRelationships(token, treeId)).length;
      const passed = attempt.status === 409 && /cycle/i.test(attempt.data?.message || '')
        && afterPeople === beforePeople && afterRels === beforeRels;

      check('REL-032', 'Parent-child cycle detection with rollback', passed, {
        expected: 'HTTP 409 cycle error, zero new people and zero new relationship rows',
        actual: `HTTP ${attempt.status} (${attempt.data?.message || 'no message'}); people ${beforePeople}->${afterPeople}; rels ${beforeRels}->${afterRels}`,
        evidence: JSON.stringify({
          probandId: idOf(proband), fatherId: idOf(father.data?.person), childId: idOf(child.data?.person),
        }),
      });
    }

    // --- REL-033: duplicate prevention -------------------------------------
    {
      const proband = await subjectFor(token, treeId, 'duplicate root');
      const duplicateSpec = newSpec('Duplicate Mother', 'female');
      const first = await addFamily(token,{
        treeId,
        relation: 'mother',
        subjectId: idOf(proband),
        person: duplicateSpec,
      });
      const beforeRels = (await listRelationships(token, treeId)).length;
      const repeatName = await addFamily(token,{
        treeId,
        relation: 'mother',
        subjectId: idOf(proband),
        person: duplicateSpec,
      });
      const repeatId = await addFamily(token,{
        treeId,
        relation: 'mother',
        subjectId: idOf(proband),
        person: { personId: idOf(first.data?.person) },
      });
      const afterRels = (await listRelationships(token, treeId)).length;
      const passed = first.status === 201 && repeatName.status === 409 && repeatId.status === 409
        && afterRels === beforeRels;

      check('REL-033', 'Duplicate add-family call prevention', passed, {
        expected: 'HTTP 409 for repeated payload and for the same existing person; no extra relationship row',
        actual: `HTTP first=${first.status} repeatName=${repeatName.status} repeatId=${repeatId.status}; rels ${beforeRels}->${afterRels}`,
        evidence: JSON.stringify({
          personId: idOf(first.data?.person),
          messages: [ repeatName.data?.message || null, repeatId.data?.message || null ],
        }),
      });
    }

    // --- REL-034: one spouse per person ------------------------------------
    {
      const proband = await subjectFor(token, treeId, 'spouse root', 'male');
      const first = await addFamily(token,{
        treeId,
        relation: 'wife',
        subjectId: idOf(proband),
        person: newSpec('Recorded Wife', 'female'),
      });
      const beforePeople = (await listPeople(token, treeId)).length;
      const second = await addFamily(token,{
        treeId,
        relation: 'wife',
        subjectId: idOf(proband),
        person: newSpec('Second Wife Candidate', 'female'),
      });
      const afterPeople = (await listPeople(token, treeId)).length;
      const secondNameExists = Boolean(await personIdByName(treeId, (newSpec('Second Wife Candidate', 'female')).newPerson.originalName));
      const passed = first.status === 201 && second.status === 409
        && /one spouse/i.test(second.data?.message || '')
        && afterPeople === beforePeople && !secondNameExists;

      check('REL-034', 'Second spouse conflict rolls back candidate', passed, {
        expected: 'HTTP 409 one-spouse rule; candidate person absent from Neon and API',
        actual: `HTTP first=${first.status} second=${second.status} (${second.data?.message || 'no message'}); people ${beforePeople}->${afterPeople}; candidateExists=${secondNameExists}`,
        evidence: JSON.stringify({ subjectId: idOf(proband), spouseId: idOf(first.data?.person) }),
      });
    }

    // --- REL-035: grandparent reconciliation reuses the recorded parent ----
    {
      const proband = await subjectFor(token, treeId, 'reconcile root');
      const father = await addFamily(token,{
        treeId,
        relation: 'father',
        subjectId: idOf(proband),
        person: newSpec('Reconciled Father', 'male'),
      });
      const fatherId = idOf(father.data?.person);
      const fatherEdgeCountBefore = await pgCount(
        'SELECT COUNT(*)::int AS n FROM relationships WHERE tree_id = $1 AND person_a = $2 AND person_b = $3 AND relationship_type = $4',
        [treeId, fatherId, idOf(proband), 'father']
      );
      const grandparent = await addFamily(token,{
        treeId,
        relation: 'grandfather',
        relationSide: 'father',
        subjectId: idOf(proband),
        intermediate: { recorded: true },
        person: newSpec('Reconciled Grandfather', 'male'),
      });
      const fatherEdgeCountAfter = await pgCount(
        'SELECT COUNT(*)::int AS n FROM relationships WHERE tree_id = $1 AND person_a = $2 AND person_b = $3 AND relationship_type = $4',
        [treeId, fatherId, idOf(proband), 'father']
      );
      const grandparentEdge = await pgOne(
        `SELECT id, relationship_type, parent_role, lineage FROM relationships
          WHERE tree_id = $1 AND person_a = $2 AND person_b = $3`,
        [treeId, idOf(grandparent.data?.person), fatherId]
      );
      const passed = father.status === 201 && grandparent.status === 201
        && fatherEdgeCountBefore === 1 && fatherEdgeCountAfter === 1
        && grandparentEdge?.relationship_type === 'grandfather'
        && grandparentEdge?.parent_role === 'father' && grandparentEdge?.lineage === 'paternal';

      check('REL-035', 'Grandparent reconciliation regression', passed, {
        expected: 'HTTP 201 (no cycle error); father edge count stays 1; grandfather->father edge typed paternal',
        actual: `HTTP ${grandparent.status} (${grandparent.data?.message || 'no message'}); fatherEdges ${fatherEdgeCountBefore}->${fatherEdgeCountAfter}; grandfatherEdge=${grandparentEdge?.relationship_type || 'none'}`,
        evidence: JSON.stringify({
          subjectId: idOf(proband), fatherId,
          grandfatherId: idOf(grandparent.data?.person),
          grandparentEdgeId: grandparentEdge?.id ? String(grandparentEdge.id) : null,
        }),
      });
    }

    // --- REL-036: legacy Unknown rows survive; new flows add none ----------
    {
      const proband = await subjectFor(token, treeId, 'legacy unknown root');
      const legacyId = `legacy-unknown-${STAMP}`;
      await pgOne(
        `INSERT INTO people
          (id, tree_id, original_name, nickname, display_name, gender, is_unknown, unknown_kind,
           contact, position, notes, created_by)
         VALUES ($1, $2, 'Unknown Father', '', 'Unknown Father', 'male', true, 'father',
                 '{}'::jsonb, '{}'::jsonb, '', $3)
         RETURNING id`,
        [legacyId, treeId, userId]
      );
      const people = await listPeople(token, treeId);
      const apiPreserved = people.some((person) => idOf(person) === legacyId && person.isUnknown === true);
      const unknownBefore = await unknownCount(treeId);
      const fresh = await addFamily(token,{
        treeId,
        relation: 'mother',
        subjectId: idOf(proband),
        person: newSpec('Explicit Non-Unknown Mother', 'female'),
      });
      const unknownAfter = await unknownCount(treeId);
      const passed = apiPreserved && unknownBefore === 1 && fresh.status === 201
        && unknownAfter === 1;

      check('REL-036', 'Legacy Unknown preserved, no new unknowns', passed, {
        expected: 'legacy Unknown Father visible via API; exactly 1 Unknown% row before and after Add Family',
        actual: `apiPreserved=${apiPreserved}; Unknown% rows ${unknownBefore}->${unknownAfter}; addFamily HTTP ${fresh.status}`,
        evidence: JSON.stringify({ legacyId, treeId, addedPersonId: idOf(fresh.data?.person) }),
      });
    }

    // --- REL-037: whitelist covers every key, unsupported key is 400 --------
    {
      const proband = await subjectFor(token, treeId, 'whitelist root');
      const unsupported = await api('/relationships/add-family', {
        method: 'POST',
        token,
        body: {
          treeId,
          relation: `unsupported_relation_${STAMP}`,
          subjectId: idOf(proband),
          person: newSpec('Unsupported Candidate', 'male'),
        },
      });
      const whitelistOk = RELATION_KEYS.length === 29
        && RELATION_KEYS.every((key) => coveredKeys.includes(key))
        && coveredKeys.length === 29;
      const passed = whitelistOk && unsupported.status === 400;

      check('REL-037', 'All keys accepted; unsupported key rejected', passed, {
        expected: '29 documented keys covered by REL-001..REL-029; unknown relation returns HTTP 400',
        actual: `covered=${coveredKeys.length}/${RELATION_KEYS.length}; HTTP ${unsupported.status} (${unsupported.data?.message || 'no message'})`,
        evidence: JSON.stringify({
          keys: RELATION_KEYS,
          unsupportedKey: `unsupported_relation_${STAMP}`,
          apiMessage: unsupported.data?.message || null,
        }),
      });
    }
  } finally {
    try {
      const deleted = await deleteTree(token, treeId);
      info('QA05 cleanup', `tree delete HTTP ${deleted.status}`);
    } catch (error) {
      info('QA05 cleanup', `tree delete failed: ${error.message}`);
    } finally {
      await close();
    }
  }
}

main()
  .catch((error) => {
    console.error(`PHASE05_FAILED ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    finish('phase-05-relationships');
  });
