#!/usr/bin/env node
/**
 * Phase 04 — live person/member QA against the running API and authoritative
 * Neon database. Uses fresh isolated accounts/trees and cleans them up.
 */
import {
  addMember,
  api,
  check,
  close,
  createTree,
  deleteTree,
  finish,
  listPeople,
  listRelationships,
  pgAll,
  pgCount,
  pgOne,
  registerUser,
  unique,
  waitForPg,
} from './lib.mjs';

const createdTreeIds = [];
const createdUserIds = [];

function trackTree(token, tree) {
  createdTreeIds.push({ token, id: tree.id });
  return tree;
}

async function countPeople(treeId) {
  return pgCount('SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1', [treeId]);
}

async function countUnknown(treeId) {
  return pgCount(
    "SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1 AND (is_unknown = true OR display_name ILIKE 'Unknown%')",
    [treeId]
  );
}

async function relatedCount(treeId, personIds) {
  return pgCount(
    `SELECT COUNT(*)::int AS n FROM relationships
      WHERE tree_id = $1 AND (person_a = ANY($2::text[]) OR person_b = ANY($2::text[]))`,
    [treeId, personIds]
  );
}

async function main() {
  const suiteStarted = Date.now();

  const owner = await registerUser('person-owner');
  createdUserIds.push(owner.user.id);
  const outsider = await registerUser('person-outsider');
  createdUserIds.push(outsider.user.id);
  const tree = trackTree(owner.token, await createTree(owner.token, `QA people ${unique('tree')}`));

  // PERSON-001 — explicit person with originalName and gender.
  const rootName = `Root person ${unique('name')}`;
  const createStarted = Date.now();
  const created = await api('/members', {
    method: 'POST',
    token: owner.token,
    body: { treeId: tree.id, originalName: rootName, gender: 'female', birthDate: '1980-05-06' },
  });
  const rootId = created.data?.person?.id;
  const rootRow = await waitForPg(
    'PERSON-001-row',
    'SELECT id, tree_id, original_name, gender, birth_date, is_unknown FROM people WHERE id = $1',
    [rootId || 'missing'],
    (row) => Boolean(row.id)
  );
  check(
    'PERSON-001',
    'POST /members creates an explicit person with a Neon row',
    created.status === 201
      && Boolean(rootId)
      && rootRow?.id === rootId
      && rootRow.tree_id === tree.id
      && rootRow.original_name === rootName
      && rootRow.gender === 'female'
      && rootRow.is_unknown === false,
    {
      expected: 'HTTP 201; Neon people row with matching tree_id, original_name, gender and is_unknown=false',
      actual: `HTTP ${created.status}, person.id=${rootId || 'none'}, Neon id=${rootRow?.id || 'none'}, name=${rootRow?.original_name || 'none'}, gender=${rootRow?.gender || 'none'}, unknown=${rootRow?.is_unknown ?? 'n/a'}`,
      detail: `${Date.now() - createStarted} ms`,
      evidence: `tree.id=${tree.id}`,
      files: ['backend/controllers/memberController.js', 'backend/utils/personInput.js'],
    }
  );

  // PERSON-002 — explicit parent ids link real people and create no placeholders.
  const fatherName = `Father ${unique('father')}`;
  const motherName = `Mother ${unique('mother')}`;
  const father = await addMember(owner.token, tree.id, {
    originalName: fatherName,
    gender: 'male',
  });
  const mother = await addMember(owner.token, tree.id, {
    originalName: motherName,
    gender: 'female',
  });
  const child = await api('/members', {
    method: 'POST',
    token: owner.token,
    body: {
      treeId: tree.id,
      originalName: `Child ${unique('child')}`,
      gender: 'male',
      fatherId: father.id,
      motherId: mother.id,
    },
  });
  const unknownCount = await countUnknown(tree.id);
  const afterParentRels = await listRelationships(owner.token, tree.id);
  check(
    'PERSON-002',
    'explicit fatherId/motherId creates links but no Unknown Father/Mother rows',
    child.status === 201
      && unknownCount === 0
      && afterParentRels.length === 2
      && Array.isArray(child.data?.createdParents)
      && child.data.createdParents.length === 0,
    {
      expected: 'HTTP 201, 2 real parent links, 0 persons with is_unknown or display_name LIKE Unknown%',
      actual: `HTTP ${child.status}, relationships=${afterParentRels.length}, unknown rows=${unknownCount}, createdParents=${child.data?.createdParents?.length ?? 'n/a'}`,
      evidence: `father.id=${father.id} mother.id=${mother.id} child.id=${child.data?.person?.id || 'none'}`,
      files: ['backend/controllers/memberController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // PERSON-003 — tree people list returns the created person's stored fields.
  const people = await listPeople(owner.token, tree.id);
  const listedRoot = people.find((person) => String(person.id) === String(rootId));
  check(
    'PERSON-003',
    'GET /trees/:id/people returns the created person with expected fields',
    Boolean(listedRoot)
      && listedRoot.originalName === rootName
      && listedRoot.displayName === rootName
      && listedRoot.gender === 'female'
      && listedRoot.birthDate === '1980-05-06'
      && listedRoot.isUnknown === false,
    {
      expected: `person ${rootId} with originalName=${rootName}, gender=female, birthDate=1980-05-06, isUnknown=false`,
      actual: listedRoot
        ? `originalName=${listedRoot.originalName}, displayName=${listedRoot.displayName}, gender=${listedRoot.gender}, birthDate=${listedRoot.birthDate}, isUnknown=${listedRoot.isUnknown}`
        : 'person missing from list',
      evidence: `list size=${people.length}`,
      files: ['backend/controllers/memberController.js', 'backend/utils/access.js'],
    }
  );

  // PERSON-004 — nickname and Instagram updates reflected in Neon.
  const nickname = `QA Nick ${unique('nick')}`;
  const instagramInput = `@${unique('Insta_QA')}`;
  const expectedInstagram = instagramInput.replace(/^@+/, '').toLowerCase();
  const updateStarted = Date.now();
  const updatedPerson = await api(`/members/${rootId}`, {
    method: 'PUT',
    token: owner.token,
    body: { nickname, instagramUsername: instagramInput },
  });
  const updatedRow = await pgOne(
    'SELECT nickname, instagram_username FROM people WHERE id = $1',
    [rootId]
  );
  check(
    'PERSON-004',
    'PUT /members/:id updates nickname and Instagram and Neon reflects it',
    updatedPerson.status === 200
      && updatedPerson.data?.person?.nickname === nickname
      && updatedPerson.data.person.instagramUsername === expectedInstagram
      && updatedRow?.nickname === nickname
      && updatedRow.instagram_username === expectedInstagram,
    {
      expected: `HTTP 200; nickname=${nickname}; stored Instagram=${expectedInstagram} (normalization per utils/personInput.js)`,
      actual: `HTTP ${updatedPerson.status}, response nickname=${updatedPerson.data?.person?.nickname || 'none'}, response Instagram=${updatedPerson.data?.person?.instagramUsername || 'none'}, Neon nickname=${updatedRow?.nickname || 'none'}, Neon Instagram=${updatedRow?.instagram_username || 'none'}`,
      detail: `${Date.now() - updateStarted} ms`,
      files: ['backend/controllers/memberController.js', 'backend/utils/personInput.js'],
    }
  );

  // PERSON-005 — removing a disposable person removes the Neon row and API entry.
  const disposable = await addMember(owner.token, tree.id, {
    originalName: `Disposable ${unique('person')}`,
    gender: 'other',
  });
  const deletedPerson = await api(`/members/${disposable.id}`, {
    method: 'DELETE',
    token: owner.token,
  });
  const deletedRow = await pgOne('SELECT id FROM people WHERE id = $1', [disposable.id]);
  const peopleAfterDelete = await listPeople(owner.token, tree.id);
  check(
    'PERSON-005',
    'DELETE /members/:id removes the person from Neon and the API list',
    deletedPerson.status === 200
      && !deletedRow
      && !peopleAfterDelete.some((person) => String(person.id) === String(disposable.id)),
    {
      expected: 'HTTP 200, no Neon people row, id absent from GET /trees/:id/people',
      actual: `HTTP ${deletedPerson.status}, Neon row=${Boolean(deletedRow)}, still listed=${peopleAfterDelete.some((person) => String(person.id) === String(disposable.id))}`,
      evidence: `person.id=${disposable.id}`,
      files: ['backend/controllers/memberController.js'],
    }
  );

  // PERSON-006 — owner search finds the person and excludes unknown placeholders.
  const searchTree = trackTree(owner.token, await createTree(owner.token, `QA search ${unique('tree')}`));
  const searchable = await addMember(owner.token, searchTree.id, {
    originalName: `Searchable ${unique('person')}`,
    gender: 'other',
  });
  const unknownId = unique('unknown-placeholder');
  const bulkWithUnknown = await api(`/trees/${searchTree.id}`, {
    method: 'PUT',
    token: owner.token,
    body: {
      people: [
        {
          id: searchable.id,
          originalName: searchable.originalName,
          gender: searchable.gender,
          position: searchable.position || {},
        },
        { id: unknownId, isUnknown: true, unknownKind: 'Father' },
      ],
      relationships: [],
    },
  });
  const found = await api(
    `/people/search?q=${encodeURIComponent(searchable.originalName)}&treeId=${searchTree.id}`,
    { token: owner.token }
  );
  const unknownSearch = await api(
    `/people/search?q=${encodeURIComponent('Unknown Father')}&treeId=${searchTree.id}`,
    { token: owner.token }
  );
  const searchTreeUnknownRows = await countUnknown(searchTree.id);
  check(
    'PERSON-006',
    'owner search finds the real person and excludes unknown placeholders',
    bulkWithUnknown.status === 200
      && found.status === 200
      && found.data?.results?.some((result) => result.id === searchable.id && !result.isUnknown)
      && unknownSearch.status === 200
      && !unknownSearch.data?.results?.some((result) => result.isUnknown)
      && searchTreeUnknownRows === 1,
    {
      expected: 'HTTP 200 for both searches; real person id returned; unknown placeholder never returned; 1 unknown row in Neon',
      actual: `bulk HTTP ${bulkWithUnknown.status}, found HTTP ${found.status} matches=${found.data?.results?.length ?? 'n/a'}, unknown search HTTP ${unknownSearch.status} matches=${unknownSearch.data?.results?.length ?? 'n/a'}, Neon unknown rows=${searchTreeUnknownRows}`,
      evidence: `searchable.id=${searchable.id} unknown.id=${unknownId}`,
      files: ['backend/controllers/relationshipController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // PERSON-007 — an unrelated user cannot discover the person through search.
  const foreignScoped = await api(
    `/people/search?q=${encodeURIComponent(searchable.originalName)}&treeId=${searchTree.id}`,
    { token: outsider.token }
  );
  const foreignGlobal = await api(
    `/people/search?q=${encodeURIComponent(searchable.originalName)}`,
    { token: outsider.token }
  );
  const foreignResults = [
    ...(foreignScoped.data?.results || []),
    ...(foreignGlobal.data?.results || []),
  ];
  check(
    'PERSON-007',
    'search from an unrelated user does not leak the person',
    foreignScoped.status === 403
      && foreignGlobal.status === 200
      && !foreignResults.some((result) => String(result.id) === String(searchable.id)),
    {
      expected: 'HTTP 403 for explicit foreign treeId; HTTP 200 with no matching person for global search',
      actual: `scoped HTTP ${foreignScoped.status} (${foreignScoped.data?.message || 'no message'}), global HTTP ${foreignGlobal.status}, leaked=${foreignResults.some((result) => String(result.id) === String(searchable.id))}`,
      evidence: `outsider user.id=${outsider.user.id}; person.id=${searchable.id}`,
      files: ['backend/controllers/relationshipController.js', 'backend/utils/access.js'],
    }
  );

  // PERSON-008 — duplicate prevention is implemented in memberController.
  const duplicateName = `Duplicate ${unique('person')}`;
  const firstDuplicate = await addMember(owner.token, tree.id, {
    originalName: duplicateName,
    gender: 'female',
    birthDate: '1991-02-03',
  });
  const duplicateAttempt = await api('/members', {
    method: 'POST',
    token: owner.token,
    body: {
      treeId: tree.id,
      originalName: duplicateName,
      gender: 'female',
      birthDate: '1991-02-03',
    },
  });
  const duplicateCount = await pgCount(
    'SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1 AND display_name = $2',
    [tree.id, duplicateName]
  );
  check(
    'PERSON-008',
    'an identical second person is rejected with 409',
    Boolean(firstDuplicate.id)
      && duplicateAttempt.status === 409
      && duplicateCount === 1,
    {
      expected: 'HTTP 409 on the second create and exactly 1 Neon row with that display_name',
      actual: `HTTP ${duplicateAttempt.status} (${duplicateAttempt.data?.message || 'no message'}), Neon rows=${duplicateCount}`,
      evidence: `first person.id=${firstDuplicate.id} display_name=${duplicateName}`,
      files: ['backend/controllers/memberController.js', 'backend/utils/personInput.js'],
    }
  );

  // PERSON-009 — only HTTP(S) photo references are stored.
  const badPhoto = await api('/members', {
    method: 'POST',
    token: owner.token,
    body: {
      treeId: tree.id,
      originalName: `Inline photo ${unique('person')}`,
      photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    },
  });
  const photoUrl = `https://example.com/qa/${unique('photo')}.png`;
  const goodPhoto = await api('/members', {
    method: 'POST',
    token: owner.token,
    body: {
      treeId: tree.id,
      originalName: `URL photo ${unique('person')}`,
      photo: photoUrl,
    },
  });
  const photoRow = await pgOne('SELECT photo_url FROM people WHERE id = $1', [goodPhoto.data?.person?.id]);
  check(
    'PERSON-009',
    'inline base64 photo is rejected with 400 and an HTTP(S) URL is stored',
    badPhoto.status === 400
      && goodPhoto.status === 201
      && photoRow?.photo_url === photoUrl,
    {
      expected: 'HTTP 400 for data:image/png;base64,..., HTTP 201 for https URL with photo_url stored verbatim',
      actual: `inline HTTP ${badPhoto.status} (${badPhoto.data?.message || 'no message'}), URL HTTP ${goodPhoto.status}, Neon photo_url=${photoRow?.photo_url || 'none'}`,
      evidence: `expected photo_url=${photoUrl}`,
      files: ['backend/routes/members.js', 'backend/utils/imageUpload.js'],
    }
  );

  // PERSON-010 — explicit birthOrder values are stored, no inferred age.
  const siblingA = await addMember(owner.token, tree.id, {
    originalName: `Sibling A ${unique('a')}`,
    gender: 'male',
    birthOrder: 1,
  });
  const siblingB = await addMember(owner.token, tree.id, {
    originalName: `Sibling B ${unique('b')}`,
    gender: 'female',
    birthOrder: 2,
  });
  const siblingRows = await pgAll(
    'SELECT id, birth_order, birth_date FROM people WHERE id = ANY($1::text[]) ORDER BY birth_order ASC',
    [[siblingA.id, siblingB.id]]
  );
  const siblingRelCount = await relatedCount(tree.id, [siblingA.id, siblingB.id]);
  const orders = siblingRows.map((row) => Number(row.birth_order));
  check(
    'PERSON-010',
    'explicit birth_order 1 and 2 are stored and returned without inferred age',
    Number(siblingA.birthOrder) === 1
      && Number(siblingB.birthOrder) === 2
      && orders.length === 2
      && orders[0] === 1
      && orders[1] === 2
      && siblingRows.every((row) => row.birth_date === null)
      && siblingRelCount === 0,
    {
      expected: 'API and Neon birth_order = 1 and 2, birth_date null, 0 auto-created relationships',
      actual: `API=[${siblingA.birthOrder},${siblingB.birthOrder}], Neon=[${orders.join(',')}], birth dates=[${siblingRows.map((row) => row.birth_date).join(',')}], relationships=${siblingRelCount}`,
      evidence: `person ids=${siblingA.id},${siblingB.id}; no age field is serialized by mapPerson`,
      files: ['backend/controllers/memberController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // PERSON-011 — bulk replacement and import create exact sets with no unknowns.
  const bulkTree = trackTree(owner.token, await createTree(owner.token, `QA bulk ${unique('tree')}`));
  const bulkNames = [`Bulk One ${unique('one')}`, `Bulk Two ${unique('two')}`];
  const bulkPeople = bulkNames.map((name, index) => ({
    id: unique(`bulk-person-${index}`),
    originalName: name,
    gender: index === 0 ? 'male' : 'female',
    birthOrder: index + 1,
  }));
  const bulkStarted = Date.now();
  const bulkReplace = await api(`/trees/${bulkTree.id}`, {
    method: 'PUT',
    token: owner.token,
    body: { people: bulkPeople, relationships: [] },
  });
  const importPayload = {
    format: 'kinmap',
    schemaVersion: 1,
    tree: { title: 'Imported QA fixture', description: '', settings: {} },
    people: bulkPeople.map((person) => ({
      id: unique(`import-person-${person.birthOrder}`),
      originalName: `Imported ${person.originalName}`,
      gender: person.gender,
      birthOrder: person.birthOrder,
    })),
    relationships: [],
  };
  const bulkImport = await api('/trees/import', {
    method: 'POST',
    token: owner.token,
    body: { payload: importPayload, title: `QA import ${unique('tree')}` },
  });
  const importedTree = bulkImport.data?.tree;
  if (importedTree?.id) trackTree(owner.token, importedTree);
  const bulkList = await api(`/trees/${bulkTree.id}/people`, { token: owner.token });
  const importList = importedTree?.id
    ? await api(`/trees/${importedTree.id}/people`, { token: owner.token })
    : { status: 0, data: null };
  const bulkIds = (bulkList.data?.people || []).map((person) => String(person.id)).sort();
  const importIds = (importList.data?.people || []).map((person) => String(person.id)).sort();
  const expectedBulkIds = bulkPeople.map((person) => String(person.id)).sort();
  const importedNames = importPayload.people.map((person) => person.originalName);
  const importNames = (importList.data?.people || []).map((person) => person.originalName).sort();
  const bulkCount = await countPeople(bulkTree.id);
  const importCount = importedTree?.id ? await countPeople(importedTree.id) : -1;
  const bulkUnknown = await countUnknown(bulkTree.id);
  const importUnknown = importedTree?.id ? await countUnknown(importedTree.id) : -1;
  check(
    'PERSON-011',
    'bulk replace and import create the exact people set with no unknown rows',
    bulkReplace.status === 200
      && bulkImport.status === 201
      && bulkList.status === 200
      && importList.status === 200
      && JSON.stringify(bulkIds) === JSON.stringify(expectedBulkIds)
      && importIds.length === importedNames.length
      && JSON.stringify(importNames) === JSON.stringify([...importedNames].sort())
      && bulkCount === bulkPeople.length
      && importCount === importedNames.length
      && bulkUnknown === 0
      && importUnknown === 0,
    {
      expected: 'PUT /trees/:id people[] and POST /trees/import each create exactly their 2 people with 0 unknown rows',
      actual: `bulk HTTP ${bulkReplace.status}/${bulkList.status} ids=${bulkIds.join(',')} count=${bulkCount} unknown=${bulkUnknown}; import HTTP ${bulkImport.status}/${importList.status} names=${importNames.join(',')} count=${importCount} unknown=${importUnknown}`,
      detail: `${Date.now() - bulkStarted} ms; routes/trees.js bulk replace is PUT /trees/:id, import is POST /trees/import`,
      files: ['backend/routes/trees.js', 'backend/controllers/treeController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // PERSON-012 — Instagram is a manual field only, never a relationship source.
  const instaA = `@${unique('IG_One')}`;
  const instaB = `@${unique('IG_Two')}`;
  const instaPersonA = await addMember(owner.token, tree.id, {
    originalName: `Instagram A ${unique('a')}`,
    instagramUsername: instaA,
  });
  const instaPersonB = await addMember(owner.token, tree.id, {
    originalName: `Instagram B ${unique('b')}`,
    instagramUsername: instaB,
  });
  const instaRow = await pgOne(
    'SELECT instagram_username FROM people WHERE id = $1',
    [instaPersonA.id]
  );
  const instaRelCount = await relatedCount(tree.id, [instaPersonA.id, instaPersonB.id]);
  const instaSearch = await api(
    `/people/search?q=${encodeURIComponent(instaA.replace(/^@+/, '').toLowerCase())}&treeId=${tree.id}`,
    { token: owner.token }
  );
  check(
    'PERSON-012',
    'Instagram identifier is stored as a manual field and creates no relationship',
    instaPersonA.instagramUsername === instaA.replace(/^@+/, '').toLowerCase()
      && instaPersonB.instagramUsername === instaB.replace(/^@+/, '').toLowerCase()
      && instaRow?.instagram_username === instaA.replace(/^@+/, '').toLowerCase()
      && instaRelCount === 0
      && instaSearch.status === 200
      && instaSearch.data?.results?.some((result) => String(result.id) === String(instaPersonA.id)),
    {
      expected: 'manual handles stored (lowercased, @ stripped by normalizeInstagram), 0 inferred relationships, searchable by handle',
      actual: `A=${instaPersonA.instagramUsername || 'none'} B=${instaPersonB.instagramUsername || 'none'} Neon=${instaRow?.instagram_username || 'none'} relationships=${instaRelCount} search HTTP ${instaSearch.status}`,
      evidence: `manual inputs=${instaA},${instaB}`,
      files: ['backend/utils/personInput.js', 'backend/controllers/memberController.js', 'backend/controllers/relationshipController.js'],
    }
  );

  // PERSON-013 — blank optional form controls must not become invalid DB values.
  const blankName = `Blank optional ${unique('person')}`;
  const blankCreate = await api('/members', {
    method: 'POST',
    token: owner.token,
    body: {
      treeId: tree.id,
      originalName: blankName,
      gender: 'other',
      birthDate: '',
      birthOrder: '',
      instagramUsername: '',
    },
  });
  const blankId = blankCreate.data?.person?.id;
  const blankRow = await pgOne(
    'SELECT birth_date, birth_order, instagram_username FROM people WHERE id = $1',
    [blankId || 'missing']
  );
  const setOptional = await api(`/members/${blankId}`, {
    method: 'PUT',
    token: owner.token,
    body: { birthDate: '1999-09-09', birthOrder: 7 },
  });
  const setRow = await pgOne(
    'SELECT birth_date, birth_order FROM people WHERE id = $1',
    [blankId || 'missing']
  );
  const clearOptional = await api(`/members/${blankId}`, {
    method: 'PUT',
    token: owner.token,
    body: { birthDate: '', birthOrder: '' },
  });
  const clearedRow = await pgOne(
    'SELECT birth_date, birth_order FROM people WHERE id = $1',
    [blankId || 'missing']
  );
  check(
    'PERSON-013',
    'blank optional person fields are stored as NULL on create and update',
    blankCreate.status === 201
      && blankRow?.birth_date === null
      && blankRow?.birth_order === null
      && blankRow?.instagram_username === null
      && setOptional.status === 200
      && Number(setRow?.birth_order) === 7
      && clearOptional.status === 200
      && clearedRow?.birth_date === null
      && clearedRow?.birth_order === null,
    {
      expected: 'HTTP 201/200; blank birthDate, birthOrder and Instagram become NULL; explicit values round-trip; clearing restores NULL',
      actual: `create=${blankCreate.status} (${blankCreate.data?.message || 'ok'}), initial=[${blankRow?.birth_date ?? 'n/a'},${blankRow?.birth_order ?? 'n/a'},${blankRow?.instagram_username ?? 'n/a'}], set=${setOptional.status}/${setRow?.birth_order ?? 'n/a'}, clear=${clearOptional.status}/${clearedRow?.birth_order ?? 'n/a'}`,
      evidence: `person.id=${blankId || 'none'}; browser failure was POST /relationships/add-family with birthOrder=""`,
      files: ['backend/repositories/NeonRepository.js', 'frontend/src/components/AddRelationshipModal.jsx'],
      fix: 'NeonRepository maps blank birthOrder to NULL on insert and update; AddRelationshipModal normalizes blank optional form values before posting.',
      retest: 'node scripts/qa/phase-04-people.mjs',
    }
  );

  check('PERSON-TIMING', 'people suite completed against live API and Neon', true, {
    expected: 'all person checks executed',
    actual: 'suite completed',
    detail: `total ${Date.now() - suiteStarted} ms`,
    evidence: `main tree=${tree.id}; owner=${owner.user.id}`,
  });
}

try {
  await main();
} catch (error) {
  check('PERSON-FATAL', 'people suite ran without an uncaught error', false, {
    expected: 'no uncaught error',
    actual: error?.stack || String(error),
    files: ['scripts/qa/phase-04-people.mjs'],
  });
} finally {
  let cleaned = true;
  const cleanupNotes = [];
  for (const { token, id } of createdTreeIds) {
    try {
      const result = await deleteTree(token, id);
      if (![200, 404, 403].includes(result.status)) {
        cleaned = false;
        cleanupNotes.push(`tree ${id}: HTTP ${result.status}`);
      }
    } catch (error) {
      cleaned = false;
      cleanupNotes.push(`tree ${id}: ${error.message}`);
    }
  }
  for (const id of createdUserIds) {
    try {
      await pgOne('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
    } catch (error) {
      cleaned = false;
      cleanupNotes.push(`user ${id}: ${error.message}`);
    }
  }
  check('CLEANUP', 'fresh people accounts and trees removed', cleaned, {
    expected: 'all created trees and users removed',
    actual: cleaned ? 'cleanup completed' : cleanupNotes.join('; '),
  });
  try {
    await close();
  } catch (error) {
    console.log(`WARN close() failed: ${error.message}`);
  }
  finish('phase-04-people');
}
