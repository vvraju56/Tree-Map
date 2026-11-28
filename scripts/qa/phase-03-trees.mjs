#!/usr/bin/env node
/**
 * Phase 03 — live tree CRUD, sharing, isolation and cascade QA.
 * Every fixture account/tree is created through the shared helpers and removed
 * in the finally block. Authoritative state is read from Neon.
 */
import {
  addMember,
  api,
  check,
  close,
  createTree,
  deleteTree,
  finish,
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

async function main() {
  const suiteStarted = Date.now();

  const owner = await registerUser('tree-owner');
  createdUserIds.push(owner.user.id);
  const outsider = await registerUser('tree-outsider');
  createdUserIds.push(outsider.user.id);

  const tree = trackTree(owner.token, await createTree(owner.token, `QA isolation ${unique('tree')}`));
  const finalTitle = `QA renamed tree ${unique('title')}`;
  const finalDescription = `Updated description ${unique('desc')}`;

  // TREE-001 — explicit POST so the status is observed, plus authoritative row.
  const createStarted = Date.now();
  const createResponse = await api('/trees', {
    method: 'POST',
    token: owner.token,
    body: { title: `QA created tree ${unique('tree')}`, description: 'Created by tree QA' },
  });
  const createdTree = createResponse.data?.tree;
  if (createdTree?.id) trackTree(owner.token, createdTree);
  const createdRow = await waitForPg(
    'TREE-001-row',
    'SELECT id, title, owner_id, visibility FROM family_trees WHERE id = $1',
    [createdTree?.id || 'missing'],
    (row) => Boolean(row.id)
  );
  check(
    'TREE-001',
    'POST /trees creates a tree with a matching Neon row',
    createResponse.status === 201
      && Boolean(createdTree?.id)
      && createdRow?.id === createdTree.id
      && createdRow.owner_id === owner.user.id
      && createdRow.visibility === 'private',
    {
      expected: 'HTTP 201, private tree owned by QA user, Neon family_trees row',
      actual: `HTTP ${createResponse.status}, tree.id=${createdTree?.id || 'none'}, Neon id=${createdRow?.id || 'none'}, owner=${createdRow?.owner_id || 'none'}, visibility=${createdRow?.visibility || 'none'}`,
      detail: `${Date.now() - createStarted} ms`,
      evidence: `users.id=${owner.user.id}`,
      files: ['backend/controllers/treeController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // TREE-002 — owner's list includes the isolated tree.
  const listResponse = await api('/trees', { token: owner.token });
  const listedIds = (listResponse.data?.trees || []).map((item) => String(item.id));
  check(
    'TREE-002',
    'GET /trees lists the isolated tree for its owner',
    listResponse.status === 200
      && listedIds.includes(String(tree.id))
      && listedIds.includes(String(createdTree?.id)),
    {
      expected: `HTTP 200 and list contains ${tree.id} and ${createdTree?.id}`,
      actual: `HTTP ${listResponse.status}, listed ids=${listedIds.length}, contains isolated=${listedIds.includes(String(tree.id))}`,
      evidence: `listed ids=${listedIds.join(',')}`,
      files: ['backend/controllers/treeController.js'],
    }
  );

  // TREE-003 — detail read.
  const detail = await api(`/trees/${tree.id}`, { token: owner.token });
  check(
    'TREE-003',
    'GET /trees/:id returns the tree detail',
    detail.status === 200
      && detail.data?.tree?.id === tree.id
      && detail.data.tree.title === tree.title
      && String(detail.data.tree.owner) === String(owner.user.id),
    {
      expected: `HTTP 200 with id=${tree.id}, title=${tree.title}, owner=${owner.user.id}`,
      actual: `HTTP ${detail.status}, id=${detail.data?.tree?.id || 'none'}, title=${detail.data?.tree?.title || 'none'}, owner=${detail.data?.tree?.owner || 'none'}`,
      files: ['backend/controllers/treeController.js', 'backend/utils/access.js'],
    }
  );

  // TREE-004 — title and description update reflected in Neon.
  const updateStarted = Date.now();
  const updated = await api(`/trees/${tree.id}`, {
    method: 'PUT',
    token: owner.token,
    body: { title: finalTitle, description: finalDescription },
  });
  const updatedRow = await pgOne(
    'SELECT title, description FROM family_trees WHERE id = $1',
    [tree.id]
  );
  check(
    'TREE-004',
    'PUT /trees/:id updates title and description and Neon reflects it',
    updated.status === 200
      && updated.data?.tree?.title === finalTitle
      && updated.data.tree.description === finalDescription
      && updatedRow?.title === finalTitle
      && updatedRow.description === finalDescription,
    {
      expected: `HTTP 200; response and Neon title=${finalTitle}, description=${finalDescription}`,
      actual: `HTTP ${updated.status}, response title=${updated.data?.tree?.title || 'none'}, Neon title=${updatedRow?.title || 'none'}, Neon description=${updatedRow?.description || 'none'}`,
      detail: `${Date.now() - updateStarted} ms`,
      files: ['backend/controllers/treeController.js'],
    }
  );

  // TREE-005 — settings persistence. routes/trees.js has no dedicated
  // /trees/:id/settings route; settings are persisted by PUT /trees/:id.
  const settings = { showContact: true, allowDownload: false, theme: 'light' };
  const settingsResponse = await api(`/trees/${tree.id}`, {
    method: 'PUT',
    token: owner.token,
    body: { settings },
  });
  const settingsRow = await pgOne('SELECT settings FROM family_trees WHERE id = $1', [tree.id]);
  const storedTreeSettings = settingsRow?.settings || {};
  check(
    'TREE-005',
    'tree settings persist through PUT /trees/:id and in Neon',
    settingsResponse.status === 200
      && settingsResponse.data?.tree?.settings?.showContact === true
      && storedTreeSettings.showContact === true
      && storedTreeSettings.allowDownload === false
      && storedTreeSettings.theme === 'light',
    {
      expected: 'HTTP 200; response and family_trees.settings showContact=true, allowDownload=false, theme=light',
      actual: `HTTP ${settingsResponse.status}, response=${JSON.stringify(settingsResponse.data?.tree?.settings || {})}, Neon=${JSON.stringify(storedTreeSettings)}`,
      detail: 'routes/trees.js implements settings via PUT /trees/:id (no separate settings route)',
      files: ['backend/routes/trees.js', 'backend/controllers/treeController.js'],
    }
  );

  // TREE-006 — shareTree visibility transitions and generated slug.
  const published = await api(`/trees/share/${tree.id}`, {
    method: 'POST',
    token: owner.token,
    body: { visibility: 'public' },
  });
  const publicSlug = published.data?.tree?.publicSlug;
  const unlisted = await api(`/trees/share/${tree.id}`, {
    method: 'POST',
    token: owner.token,
    body: { visibility: 'unlisted' },
  });
  const privatized = await api(`/trees/share/${tree.id}`, {
    method: 'POST',
    token: owner.token,
    body: { visibility: 'private' },
  });
  const shareRow = await pgOne(
    'SELECT visibility, public_slug FROM family_trees WHERE id = $1',
    [tree.id]
  );
  check(
    'TREE-006',
    'shareTree generates a public slug and handles unlisted/private transitions',
    published.status === 200
      && typeof publicSlug === 'string'
      && publicSlug.length > 0
      && typeof published.data?.url === 'string'
      && unlisted.status === 200
      && unlisted.data?.tree?.visibility === 'unlisted'
      && privatized.status === 200
      && privatized.data?.tree?.visibility === 'private'
      && privatized.data?.url === null
      && shareRow?.visibility === 'private',
    {
      expected: 'HTTP 200 for public/unlisted/private; generated publicSlug; private url=null; Neon visibility=private',
      actual: `public HTTP ${published.status} slug=${publicSlug || 'none'}; unlisted HTTP ${unlisted.status} visibility=${unlisted.data?.tree?.visibility || 'none'}; private HTTP ${privatized.status} visibility=${privatized.data?.tree?.visibility || 'none'} url=${String(privatized.data?.url)}; Neon visibility=${shareRow?.visibility || 'none'}`,
      detail: 'shareTree keeps an existing publicSlug when switching to private; no new share URL is returned',
      evidence: `public_slug in Neon after private=${shareRow?.public_slug || 'none'}`,
      files: ['backend/controllers/treeController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // TREE-007 — generated slugs differ; explicit reuse conflicts.
  const secondTree = trackTree(owner.token, await createTree(owner.token, `QA slug ${unique('tree')}`));
  const secondShared = await api(`/trees/share/${secondTree.id}`, {
    method: 'POST',
    token: owner.token,
    body: { visibility: 'public' },
  });
  const secondSlug = secondShared.data?.tree?.publicSlug;
  const collision = await api(`/trees/share/${secondTree.id}`, {
    method: 'POST',
    token: owner.token,
    body: { visibility: 'public', publicSlug: publicSlug },
  });
  const slugOwners = await pgCount(
    'SELECT COUNT(*)::int AS n FROM family_trees WHERE public_slug = $1',
    [publicSlug]
  );
  const secondTreeRow = await pgOne(
    'SELECT public_slug FROM family_trees WHERE id = $1',
    [secondTree.id]
  );
  check(
    'TREE-007',
    'generated public slugs are unique and explicit reuse returns 409',
    secondShared.status === 200
      && typeof secondSlug === 'string'
      && secondSlug !== publicSlug
      && collision.status === 409
      && slugOwners === 1
      && secondTreeRow?.public_slug === secondSlug,
    {
      expected: 'second generated slug differs; reusing the first slug returns HTTP 409 and leaves each Neon slug on one tree',
      actual: `second slug=${secondSlug || 'none'}, first slug=${publicSlug || 'none'}, reuse HTTP ${collision.status} (${collision.data?.message || 'no message'}), Neon rows with first slug=${slugOwners}, second tree slug after conflict=${secondTreeRow?.public_slug || 'none'}`,
      evidence: 'family_trees.public_slug is UNIQUE; public_shares.slug is UNIQUE',
      files: ['backend/controllers/treeController.js', 'backend/repositories/NeonRepository.js', 'backend/middleware/security.js'],
    }
  );

  // TREE-008 — unrelated user cannot read, update or delete a private tree.
  const foreignRead = await api(`/trees/${tree.id}`, { token: outsider.token });
  const foreignUpdate = await api(`/trees/${tree.id}`, {
    method: 'PUT',
    token: outsider.token,
    body: { title: 'Unauthorized overwrite' },
  });
  const foreignDelete = await api(`/trees/${tree.id}`, { method: 'DELETE', token: outsider.token });
  const stillPrivateRow = await pgOne('SELECT title FROM family_trees WHERE id = $1', [tree.id]);
  check(
    'TREE-008',
    'a second isolated user cannot read, update or delete the private tree',
    foreignRead.status === 403
      && foreignUpdate.status === 403
      && foreignDelete.status === 403
      && stillPrivateRow?.title === finalTitle,
    {
      expected: 'HTTP 403 for GET/PUT/DELETE and unchanged Neon title',
      actual: `GET=${foreignRead.status}, PUT=${foreignUpdate.status}, DELETE=${foreignDelete.status}, Neon title=${stillPrivateRow?.title || 'none'}`,
      evidence: `outsider user.id=${outsider.user.id}; tree owner=${owner.user.id}`,
      files: ['backend/utils/access.js', 'backend/controllers/treeController.js'],
    }
  );

  // TREE-009 — a brand-new tree has no people or relationships.
  const emptyTree = trackTree(owner.token, await createTree(owner.token, `QA empty ${unique('tree')}`));
  const emptyPeople = await api(`/trees/${emptyTree.id}/people`, { token: owner.token });
  const emptyRelationships = await api(`/trees/${emptyTree.id}/relationships`, { token: owner.token });
  const emptyPeopleCount = await pgCount('SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1', [emptyTree.id]);
  const emptyRelCount = await pgCount('SELECT COUNT(*)::int AS n FROM relationships WHERE tree_id = $1', [emptyTree.id]);
  check(
    'TREE-009',
    'new tree people and relationship lists are empty in API and Neon',
    emptyPeople.status === 200
      && Array.isArray(emptyPeople.data?.people)
      && emptyPeople.data.people.length === 0
      && emptyRelationships.status === 200
      && Array.isArray(emptyRelationships.data?.relationships)
      && emptyRelationships.data.relationships.length === 0
      && emptyPeopleCount === 0
      && emptyRelCount === 0,
    {
      expected: 'HTTP 200 with [] for both lists and 0 rows in Neon',
      actual: `people HTTP ${emptyPeople.status} count=${emptyPeople.data?.people?.length ?? 'n/a'} Neon=${emptyPeopleCount}; relationships HTTP ${emptyRelationships.status} count=${emptyRelationships.data?.relationships?.length ?? 'n/a'} Neon=${emptyRelCount}`,
      files: ['backend/controllers/memberController.js', 'backend/controllers/relationshipController.js'],
    }
  );

  // TREE-010 — deleting a tree cascades people and relationships in Neon.
  const cascadeTree = trackTree(owner.token, await createTree(owner.token, `QA cascade ${unique('tree')}`));
  const parent = await addMember(owner.token, cascadeTree.id, {
    originalName: `Cascade parent ${unique('p')}`,
    gender: 'male',
  });
  const child = await addMember(owner.token, cascadeTree.id, {
    originalName: `Cascade child ${unique('c')}`,
    gender: 'female',
  });
  const link = await api('/relationships', {
    method: 'POST',
    token: owner.token,
    body: {
      treeId: cascadeTree.id,
      source: parent.id,
      target: child.id,
      relationType: 'father',
      parentRole: 'father',
      lineage: 'paternal',
    },
  });
  const beforeCounts = {
    people: await pgCount('SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1', [cascadeTree.id]),
    relationships: await pgCount('SELECT COUNT(*)::int AS n FROM relationships WHERE tree_id = $1', [cascadeTree.id]),
  };
  const deleted = await deleteTree(owner.token, cascadeTree.id);
  const afterCounts = {
    trees: await pgCount('SELECT COUNT(*)::int AS n FROM family_trees WHERE id = $1', [cascadeTree.id]),
    people: await pgCount('SELECT COUNT(*)::int AS n FROM people WHERE tree_id = $1', [cascadeTree.id]),
    relationships: await pgCount('SELECT COUNT(*)::int AS n FROM relationships WHERE tree_id = $1', [cascadeTree.id]),
  };
  check(
    'TREE-010',
    'DELETE /trees/:id removes the tree and cascades people and relationships',
    link.status === 201
      && beforeCounts.people === 2
      && beforeCounts.relationships === 1
      && deleted.status === 200
      && afterCounts.trees === 0
      && afterCounts.people === 0
      && afterCounts.relationships === 0,
    {
      expected: 'HTTP 200; before=2 people/1 relationship; after=0 trees/0 people/0 relationships in Neon',
      actual: `relationship HTTP ${link.status}, delete HTTP ${deleted.status}, before=${JSON.stringify(beforeCounts)}, after=${JSON.stringify(afterCounts)}`,
      evidence: `deleted tree.id=${cascadeTree.id}`,
      files: ['backend/controllers/treeController.js', 'backend/db/migrations/001_initial.sql'],
    }
  );

  // TREE-011 — deleted tree is absent from the owner's tree list.
  const finalList = await api('/trees', { token: owner.token });
  const finalIds = (finalList.data?.trees || []).map((item) => String(item.id));
  check(
    'TREE-011',
    'tree list excludes the deleted tree',
    finalList.status === 200
      && !finalIds.includes(String(cascadeTree.id))
      && finalIds.includes(String(tree.id)),
    {
      expected: `HTTP 200, list excludes ${cascadeTree.id} and still includes ${tree.id}`,
      actual: `HTTP ${finalList.status}, deleted present=${finalIds.includes(String(cascadeTree.id))}, isolated present=${finalIds.includes(String(tree.id))}, count=${finalIds.length}`,
      files: ['backend/controllers/treeController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  check('TREE-TIMING', 'tree suite completed against live API and Neon', true, {
    expected: 'all tree checks executed',
    actual: 'suite completed',
    detail: `total ${Date.now() - suiteStarted} ms`,
    evidence: `main tree=${tree.id}; owner=${owner.user.id}`,
  });
}

try {
  await main();
} catch (error) {
  check('TREE-FATAL', 'tree suite ran without an uncaught error', false, {
    expected: 'no uncaught error',
    actual: error?.stack || String(error),
    files: ['scripts/qa/phase-03-trees.mjs'],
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
  check('CLEANUP', 'fresh tree accounts and trees removed', cleaned, {
    expected: 'all created trees and users removed',
    actual: cleaned ? 'cleanup completed' : cleanupNotes.join('; '),
  });
  try {
    await close();
  } catch (error) {
    console.log(`WARN close() failed: ${error.message}`);
  }
  finish('phase-03-trees');
}
