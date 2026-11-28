/**
 * QA phase 11 — invite capabilities, tree-scoped grants and public sharing.
 *
 * Uses only live API/Neon state. Invite tokens stay out of evidence: only their
 * SHA-256 hashes (and ids) are recorded. All fixtures are removed in `finally`.
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import {
  api, check, info, finish, close, wait, unique, STAMP,
  registerUser, createTree, deleteTree, addMember,
  pg, pgOne, pgAll, pgCount,
} from './lib.mjs';

const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const { permissionsForRole } = requireBackend('./utils/access');

const state = {
  trees: [], // { id, token }
  userIds: [],
};

const hashOf = (value) => createHash('sha256').update(String(value)).digest('hex');
const short = (value, length = 160) => String(value ?? '').slice(0, length);
const idOf = (value) => String((value && typeof value === 'object') ? (value.id || value._id || '') : (value || ''));

async function waitForAuditCount(sql, params, minimum = 1, timeout = 3000) {
  const deadline = Date.now() + timeout;
  let count = await pgCount(sql, params);
  while (count < minimum && Date.now() < deadline) {
    await wait(100);
    count = await pgCount(sql, params);
  }
  return count;
}

async function grantsFor(treeId, userId) {
  const rows = await pgAll(
    'SELECT permission, granted_by FROM tree_permissions WHERE tree_id = $1 AND user_id = $2 ORDER BY permission',
    [treeId, userId]
  );
  return rows.map((row) => row.permission);
}

async function inviteRole({ owner, treeId, email, role }) {
  const result = await api(`/invites/tree/${treeId}`, {
    method: 'POST', token: owner.token, body: { email, role },
  });
  const token = String(result.data?.inviteUrl || '').split('/invite/')[1];
  return { result, token, inviteId: result.data?.invite?.id };
}

async function acceptInvite(account, token) {
  return api(`/invites/accept/${token}`, { method: 'POST', token: account.token });
}

async function cleanup() {
  for (const { id, token } of state.trees) {
    try { await deleteTree(token, id); } catch { /* tree may already be gone */ }
  }
  for (const userId of [...new Set(state.userIds)]) {
    try { await pg.query('DELETE FROM users WHERE id = $1', [userId]); } catch { /* already removed */ }
  }
}

async function main() {
  console.log(`QA phase 11 → ${process.env.API_BASE || 'http://localhost:5000/api'}\n`);

  const owner = await registerUser('qa11-owner');
  state.userIds.push(owner.user.id);
  const tree = await createTree(owner.token, `QA11 Shared ${unique('tree')}`);
  state.trees.push({ id: tree.id, token: owner.token });

  const viewer = await registerUser('qa11-viewer');
  const editor = await registerUser('qa11-editor');
  const coOwner = await registerUser('qa11-coowner');
  for (const account of [viewer, editor, coOwner]) state.userIds.push(account.user.id);

  const viewerInvite = await inviteRole({ owner, treeId: tree.id, email: viewer.email, role: 'viewer' });
  const viewerHash = hashOf(viewerInvite.token || '');
  const viewerStoredHash = viewerInvite.inviteId
    ? await pgOne('SELECT token_hash FROM tree_invitations WHERE id = $1', [viewerInvite.inviteId])
    : null;
  const inviteJson = JSON.stringify(viewerInvite.result.data?.invite || {});
  check('SHARE-001', 'invite returns 201 with inviteUrl; only its hash is stored in Neon',
    viewerInvite.result.status === 201 && Boolean(viewerInvite.token)
      && typeof viewerInvite.result.data?.inviteUrl === 'string'
      && viewerInvite.result.data.inviteUrl.endsWith(`/invite/${viewerInvite.token}`)
      && !inviteJson.includes(viewerInvite.token || '\u0000')
      && viewerStoredHash?.token_hash === viewerHash,
    {
      expected: 'HTTP 201, copyable inviteUrl containing the token, token absent from invite body, SHA-256 hash in tree_invitations',
      actual: JSON.stringify({
        http: viewerInvite.result.status,
        inviteUrlPresent: typeof viewerInvite.result.data?.inviteUrl === 'string',
        tokenAbsentFromInviteBody: !inviteJson.includes(viewerInvite.token || '\u0000'),
        hashMatches: viewerStoredHash?.token_hash === viewerHash,
      }),
      evidence: `inviteId=${viewerInvite.inviteId}; tokenHash=${short(viewerHash, 16)}`,
    });

  const preview = await api(`/invites/preview/${viewerInvite.token}`);
  check('SHARE-002', 'invite preview works with the token and no authentication',
    preview.status === 200 && String(preview.data?.invite?.treeId) === String(tree.id)
      && preview.data?.invite?.email === viewer.email && preview.data?.invite?.role === 'viewer'
      && typeof preview.data?.invite?.treeTitle === 'string',
    {
      expected: 'HTTP 200 with treeId, invited email, role and tree title; no Bearer header sent',
      actual: JSON.stringify({
        http: preview.status,
        treeMatches: String(preview.data?.invite?.treeId) === String(tree.id),
        emailMatches: preview.data?.invite?.email === viewer.email,
        role: preview.data?.invite?.role,
      }),
    });

  const acceptedViewer = await acceptInvite(viewer, viewerInvite.token);
  const viewerGrants = await grantsFor(tree.id, viewer.user.id);
  const expectedViewerGrants = permissionsForRole('viewer');
  const inviteRow = await pgOne(
    'SELECT status, invited_user_id FROM tree_invitations WHERE id = $1', [viewerInvite.inviteId]
  );
  check('SHARE-003', 'accepting an invite marks it accepted and writes matching grants atomically',
    acceptedViewer.status === 200 && acceptedViewer.data?.treeId === tree.id
      && inviteRow?.status === 'accepted'
      && String(inviteRow?.invited_user_id) === String(viewer.user.id)
      && viewerGrants.length === expectedViewerGrants.length
      && expectedViewerGrants.every((permission) => viewerGrants.includes(permission)),
    {
      expected: `HTTP 200, invite accepted, tree_permissions exactly ${JSON.stringify(expectedViewerGrants)}`,
      actual: JSON.stringify({
        http: acceptedViewer.status,
        inviteStatus: inviteRow?.status,
        inviteUserIdMatches: String(inviteRow?.invited_user_id) === String(viewer.user.id),
        grants: viewerGrants,
      }),
      evidence: `inviteId=${viewerInvite.inviteId}; treeId=${tree.id}`,
    });

  const viewerMemberWrite = await api('/members', {
    method: 'POST', token: viewer.token,
    body: { treeId: tree.id, originalName: `QA11 Viewer Forged ${STAMP}` },
  });
  const viewerExport = await api(`/trees/${tree.id}/export?format=json`, { token: viewer.token });
  const viewerRead = await api(`/trees/${tree.id}/people`, { token: viewer.token });
  check('SHARE-004', 'viewer can read the tree but cannot add people or download an export',
    viewerRead.status === 200 && viewerMemberWrite.status === 403 && viewerExport.status === 403
      && !viewerGrants.includes('person.create') && !viewerGrants.includes('tree.download'),
    {
      expected: '200 read, 403 member create, 403 export; no person.create/tree.download grant',
      actual: JSON.stringify({
        read: viewerRead.status,
        memberCreate: viewerMemberWrite.status,
        export: viewerExport.status,
      }),
      evidence: `viewerGrants=${viewerGrants.join(',')}`,
    });

  const editorInvite = await inviteRole({ owner, treeId: tree.id, email: editor.email, role: 'editor' });
  const acceptedEditor = await acceptInvite(editor, editorInvite.token);
  const editorGrants = await grantsFor(tree.id, editor.user.id);
  const expectedEditorGrants = permissionsForRole('editor');
  const editorMemberWrite = await api('/members', {
    method: 'POST', token: editor.token,
    body: { treeId: tree.id, originalName: `QA11 Editor Person ${STAMP}` },
  });
  const editorExport = await api(`/trees/${tree.id}/export?format=json`, { token: editor.token });
  const editorPublish = await api(`/trees/share/${tree.id}`, {
    method: 'POST', token: editor.token, body: { visibility: 'public' },
  });
  const editorInviteAnother = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: editor.token,
    body: { email: `qa11-editor-blocked-${STAMP}@example.com`, role: 'viewer' },
  });
  check('SHARE-005', 'editor can add people but cannot publish or invite on someone else’s tree',
    acceptedEditor.status === 200 && editorMemberWrite.status === 201 && editorExport.status === 200
      && editorPublish.status === 403 && editorInviteAnother.status === 403
      && expectedEditorGrants.every((permission) => editorGrants.includes(permission))
      && !editorGrants.includes('tree.publish') && !editorGrants.includes('invite.manage'),
    {
      expected: '201 member, 200 export, 403 publish, 403 invite; editor grants include edit/download but not publish/invite.manage',
      actual: JSON.stringify({
        accepted: acceptedEditor.status,
        memberCreate: editorMemberWrite.status,
        export: editorExport.status,
        publish: editorPublish.status,
        invite: editorInviteAnother.status,
        missingRestrictedGrants: ['tree.publish', 'invite.manage'].filter((key) => !editorGrants.includes(key)),
      }),
      evidence: `editorGrants=${editorGrants.join(',')}`,
    });

  const coOwnerInvite = await inviteRole({ owner, treeId: tree.id, email: coOwner.email, role: 'co-owner' });
  const acceptedCoOwner = await acceptInvite(coOwner, coOwnerInvite.token);
  const coOwnerGrants = await grantsFor(tree.id, coOwner.user.id);
  const expectedCoOwnerGrants = permissionsForRole('co-owner');
  const extraUser = await registerUser('qa11-extra');
  state.userIds.push(extraUser.user.id);
  const coOwnerMemberWrite = await api('/members', {
    method: 'POST', token: coOwner.token,
    body: { treeId: tree.id, originalName: `QA11 CoOwner Person ${STAMP}` },
  });
  const coOwnerInvites = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: coOwner.token, body: { email: extraUser.email, role: 'viewer' },
  });
  const coOwnerPublish = await api(`/trees/share/${tree.id}`, {
    method: 'POST', token: coOwner.token, body: { visibility: 'unlisted' },
  });
  check('SHARE-006', 'co-owner can add people, invite collaborators and publish',
    acceptedCoOwner.status === 200 && coOwnerMemberWrite.status === 201
      && coOwnerInvites.status === 201 && Boolean(coOwnerInvites.data?.invite?.id)
      && coOwnerPublish.status === 200
      && expectedCoOwnerGrants.every((permission) => coOwnerGrants.includes(permission)),
    {
      expected: '201 member, 201 invite, 200 publish; all co-owner grants present in Neon',
      actual: JSON.stringify({
        accepted: acceptedCoOwner.status,
        memberCreate: coOwnerMemberWrite.status,
        invite: coOwnerInvites.status,
        publish: coOwnerPublish.status,
        missingGrants: expectedCoOwnerGrants.filter((permission) => !coOwnerGrants.includes(permission)),
      }),
      evidence: `coOwnerGrants=${coOwnerGrants.join(',')}`,
    });

  check('SHARE-014', 'tree-scoped grants (tree.download, tree.publish, invite.manage) are enforced',
    viewerExport.status === 403 && editorExport.status === 200
      && editorPublish.status === 403 && coOwnerPublish.status === 200
      && editorInviteAnother.status === 403 && coOwnerInvites.status === 201,
    {
      expected: 'viewer denied tree.download, editor allowed; editor denied publish+invite.manage, co-owner allowed',
      actual: JSON.stringify({
        download: { viewer: viewerExport.status, editor: editorExport.status },
        publish: { editor: editorPublish.status, coOwner: coOwnerPublish.status },
        inviteManage: { editor: editorInviteAnother.status, coOwner: coOwnerInvites.status },
      }),
      evidence: 'tree.upload has no treeId on POST /trees/import (account-wide route); assertions cover the other three tree-scoped grants',
      fix: 'If tree-scoped upload must be asserted, expose a treeId-bearing upload endpoint.',
    });

  const revokeUser = await registerUser('qa11-revoke');
  state.userIds.push(revokeUser.user.id);
  const revokeInvite = await inviteRole({ owner, treeId: tree.id, email: revokeUser.email, role: 'viewer' });
  const revoked = await api(`/invites/${revokeInvite.inviteId}`, { method: 'DELETE', token: owner.token });
  const revokedPreview = await api(`/invites/preview/${revokeInvite.token}`);
  const revokedAccept = await acceptInvite(revokeUser, revokeInvite.token);
  const revokedRow = await pgOne('SELECT status FROM tree_invitations WHERE id = $1', [revokeInvite.inviteId]);
  check('SHARE-007', 'revoked invite token fails preview and acceptance',
    revoked.status === 200 && revokedRow?.status === 'revoked'
      && revokedPreview.status === 409 && revokedAccept.status === 409
      && /revoked/i.test(String(revokedPreview.data?.message || ''))
      && /revoked/i.test(String(revokedAccept.data?.message || '')),
    {
      expected: '200 revoke, row status=revoked, 409 preview + 409 accept with revoked message',
      actual: JSON.stringify({
        revoke: revoked.status,
        storedStatus: revokedRow?.status,
        preview: { http: revokedPreview.status, message: revokedPreview.data?.message },
        accept: { http: revokedAccept.status, message: revokedAccept.data?.message },
      }),
      evidence: `inviteId=${revokeInvite.inviteId}; tokenHash=${short(hashOf(revokeInvite.token || ''), 16)}`,
    });

  // A second revoke must be a real conflict, not a fake success with another
  // audit/realtime side effect.
  const inviteAuditSql = `SELECT count(*)::int AS n FROM activity_logs
     WHERE action = 'collaborator.invite_revoked' AND details->>'inviteId' = $1`;
  const revokeAuditBeforeRepeat = await waitForAuditCount(inviteAuditSql, [revokeInvite.inviteId]);
  const repeatedRevoke = await api(`/invites/${revokeInvite.inviteId}`, {
    method: 'DELETE', token: owner.token,
  });
  const revokeAuditAfterRepeat = await pgCount(inviteAuditSql, [revokeInvite.inviteId]);
  const inviteAfterRepeat = await pgOne('SELECT status FROM tree_invitations WHERE id = $1', [revokeInvite.inviteId]);
  check('SHARE-016', 'repeated invite revocation returns conflict without a second audit write',
    repeatedRevoke.status === 409 && /already been revoked/i.test(String(repeatedRevoke.data?.message || ''))
      && inviteAfterRepeat?.status === 'revoked'
      && revokeAuditBeforeRepeat === 1 && revokeAuditAfterRepeat === revokeAuditBeforeRepeat,
    {
      expected: 'HTTP 409 "already been revoked", status still revoked, exactly one invite_revoked audit row',
      actual: JSON.stringify({
        http: repeatedRevoke.status,
        message: repeatedRevoke.data?.message,
        storedStatus: inviteAfterRepeat?.status,
        auditBefore: revokeAuditBeforeRepeat,
        auditAfter: revokeAuditAfterRepeat,
      }),
      evidence: `inviteId=${revokeInvite.inviteId}; tokenHash=${short(hashOf(revokeInvite.token || ''), 16)}`,
      files: ['backend/controllers/invitationController.js'],
      fix: 'Use the affected-row result and reject non-pending invites before auditing or emitting.',
      retest: 'node scripts/qa/phase-11-sharing.mjs',
    });

  const roleUpdate = await api(`/invites/collaborators/${tree.id}/${viewer.user.id}`, {
    method: 'PATCH', token: owner.token, body: { role: 'editor' },
  });
  const viewerGrantsAfter = await grantsFor(tree.id, viewer.user.id);
  const editorPermissions = permissionsForRole('editor');
  const upgradedWrite = await api('/members', {
    method: 'POST', token: viewer.token,
    body: { treeId: tree.id, originalName: `QA11 Upgraded Viewer ${STAMP}` },
  });
  check('SHARE-008', 'collaborator role update changes stored permissions and effective access',
    roleUpdate.status === 200 && upgradedWrite.status === 201
      && editorPermissions.every((permission) => viewerGrantsAfter.includes(permission))
      && viewerGrantsAfter.includes('tree.view'),
    {
      expected: '200 PATCH, new editor grants in Neon, former viewer can now add a person',
      actual: JSON.stringify({
        patch: roleUpdate.status,
        memberCreate: upgradedWrite.status,
        missingGrants: editorPermissions.filter((permission) => !viewerGrantsAfter.includes(permission)),
      }),
      evidence: `userId=${viewer.user.id}; grants=${viewerGrantsAfter.join(',')}`,
    });

  const removed = await api(`/invites/collaborators/${tree.id}/${editor.user.id}`, {
    method: 'DELETE', token: owner.token,
  });
  const editorGrantsAfter = await grantsFor(tree.id, editor.user.id);
  const removedRead = await api(`/trees/${tree.id}/people`, { token: editor.token });
  const removedWrite = await api('/members', {
    method: 'POST', token: editor.token,
    body: { treeId: tree.id, originalName: `QA11 Removed Editor ${STAMP}` },
  });
  check('SHARE-009', 'removing a collaborator revokes all tree access',
    removed.status === 200 && editorGrantsAfter.length === 0
      && removedRead.status === 403 && removedWrite.status === 403,
    {
      expected: '200 removal, zero tree_permissions rows, 403 read and 403 write with the old token',
      actual: JSON.stringify({
        removal: removed.status,
        remainingGrants: editorGrantsAfter,
        read: removedRead.status,
        write: removedWrite.status,
      }),
      evidence: `userId=${editor.user.id}`,
    });

  // Removing the same collaborator twice must not return a fake success or
  // emit a second removal audit/notification.
  const removalAuditSql = `SELECT count(*)::int AS n FROM activity_logs
     WHERE action = 'collaborator.removed' AND tree_id = $1 AND details->>'userId' = $2`;
  const removalAuditBeforeRepeat = await waitForAuditCount(
    removalAuditSql, [tree.id, editor.user.id]
  );
  const repeatedRemoval = await api(`/invites/collaborators/${tree.id}/${editor.user.id}`, {
    method: 'DELETE', token: owner.token,
  });
  const removalAuditAfterRepeat = await pgCount(removalAuditSql, [tree.id, editor.user.id]);
  const editorGrantsAfterRepeat = await grantsFor(tree.id, editor.user.id);
  check('SHARE-017', 'repeated collaborator removal returns 404 without a second audit write',
    repeatedRemoval.status === 404 && repeatedRemoval.data?.message === 'Collaborator not found'
      && editorGrantsAfterRepeat.length === 0
      && removalAuditBeforeRepeat === 1 && removalAuditAfterRepeat === removalAuditBeforeRepeat,
    {
      expected: 'HTTP 404 "Collaborator not found", zero grants, exactly one collaborator.removed audit row',
      actual: JSON.stringify({
        http: repeatedRemoval.status,
        message: repeatedRemoval.data?.message,
        grants: editorGrantsAfterRepeat,
        auditBefore: removalAuditBeforeRepeat,
        auditAfter: removalAuditAfterRepeat,
      }),
      evidence: `treeId=${tree.id}; userId=${editor.user.id}`,
      files: ['backend/controllers/invitationController.js', 'backend/repositories/NeonRepository.js'],
      fix: 'Verify the grant exists and require a real affected-row result before auditing or notifying.',
      retest: 'node scripts/qa/phase-11-sharing.mjs',
    });

  // --- Public sharing --------------------------------------------------------
  const publicTree = await createTree(owner.token, `QA11 Public ${unique('tree')}`);
  state.trees.push({ id: publicTree.id, token: owner.token });
  const publicA = await addMember(owner.token, publicTree.id, { originalName: `QA11 Public A ${STAMP}` });
  const publicB = await addMember(owner.token, publicTree.id, { originalName: `QA11 Public B ${STAMP}` });
  const publicRelationship = await api('/relationships', {
    method: 'POST', token: owner.token,
    body: { treeId: publicTree.id, source: publicA.id, target: publicB.id, relationType: 'father', parentRole: 'father' },
  });
  const published = await api(`/trees/share/${publicTree.id}`, {
    method: 'POST', token: owner.token,
    body: { visibility: 'public', settings: { allowDownload: true, allowPublicRelationshipSearch: true } },
  });
  const slug = published.data?.tree?.publicSlug;
  const shareRow = await pgOne('SELECT slug, visibility FROM public_shares WHERE tree_id = $1', [publicTree.id]);
  const [publicTreeRes, publicPeople, publicRelationships, publicAnalyze] = slug ? await Promise.all([
    api(`/public/trees/${slug}`),
    api(`/public/trees/${slug}/people`),
    api(`/public/trees/${slug}/relationships`),
    api(`/public/trees/${slug}/analyze?personA=${publicA.id}&personB=${publicB.id}`),
  ]) : [{ status: 0 }, { status: 0 }, { status: 0 }, { status: 0 }];
  check('SHARE-010', 'public share generates a slug and tree/people/relationships/analyze work anonymously',
    published.status === 200 && Boolean(slug) && shareRow?.slug === slug && shareRow?.visibility === 'public'
      && publicTreeRes.status === 200 && publicTreeRes.data?.tree?.id === publicTree.id
      && publicPeople.status === 200 && (publicPeople.data?.people || []).some((person) => person.id === publicA.id)
      && publicRelationships.status === 200
      && (publicRelationships.data?.relationships || []).some((rel) => rel.id === publicRelationship.data?.relationship?.id)
      && publicAnalyze.status === 200 && Boolean(publicAnalyze.data?.result),
    {
      expected: 'slug in public_shares and four anonymous 200 responses with the isolated rows',
      actual: JSON.stringify({
        publish: published.status,
        slugPresent: Boolean(slug),
        tree: publicTreeRes.status,
        people: publicPeople.status,
        relationships: publicRelationships.status,
        analyze: publicAnalyze.status,
      }),
      evidence: `treeId=${publicTree.id}; slug=${slug || 'missing'}`,
    });

  const peopleCountBeforePublicWrites = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [publicTree.id]);
  const publicPostTree = await api(`/public/trees/${slug}`, {
    method: 'POST', body: { title: `QA11 Public Forged ${STAMP}` },
  });
  const publicPostPeople = await api(`/public/trees/${slug}/people`, {
    method: 'POST', body: { originalName: `QA11 Public Forged ${STAMP}` },
  });
  const peopleCountAfterPublicWrites = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [publicTree.id]);
  check('SHARE-011', 'public share routes are read-only',
    [publicPostTree, publicPostPeople].every((result) => [404, 405].includes(result.status))
      && peopleCountAfterPublicWrites === peopleCountBeforePublicWrites,
    {
      expected: 'POST to public tree/people paths returns 404 or 405 and inserts no people',
      actual: JSON.stringify({
        postTree: publicPostTree.status,
        postPeople: publicPostPeople.status,
        peopleBefore: peopleCountBeforePublicWrites,
        peopleAfter: peopleCountAfterPublicWrites,
      }),
    });

  // --- Cross-tree links ------------------------------------------------------
  const secondTree = await createTree(owner.token, `QA11 Second ${unique('tree')}`);
  state.trees.push({ id: secondTree.id, token: owner.token });
  const secondPerson = await addMember(owner.token, secondTree.id, { originalName: `QA11 Second Person ${STAMP}` });
  const unlinked = await api(
    `/relationships/find?personA=${publicA.id}&personB=${secondPerson.id}`, { token: owner.token }
  );
  const linked = await api(`/trees/${publicTree.id}/links`, {
    method: 'POST', token: owner.token, body: { treeId: secondTree.id },
  });
  const linkedRows = await pgAll(
    'SELECT tree_a, tree_b, pair_key FROM tree_links WHERE tree_a = $1 AND tree_b = $2',
    [publicTree.id, secondTree.id]
  );
  const linkedSearch = await api(
    `/relationships/find?personA=${publicA.id}&personB=${secondPerson.id}`, { token: owner.token }
  );
  check('SHARE-012', 'cross-tree search without a stored tree link is denied with the exact message',
    unlinked.status === 403
      && unlinked.data?.message === 'These family trees are not linked. Link them before searching across trees.',
    {
      expected: 'HTTP 403 with "These family trees are not linked. Link them before searching across trees."',
      actual: JSON.stringify({ http: unlinked.status, message: unlinked.data?.message }),
      evidence: `treeA=${publicTree.id}; treeB=${secondTree.id}`,
    });
  check('SHARE-013', 'creating a tree link enables cross-tree search',
    linked.status === 201 && linkedRows.length === 1 && linkedSearch.status === 200
      && Boolean(linkedSearch.data?.result),
    {
      expected: '201 link, one tree_links row, 200 cross-tree analysis result',
      actual: JSON.stringify({
        link: linked.status,
        rows: linkedRows.length,
        search: linkedSearch.status,
        hasResult: Boolean(linkedSearch.data?.result),
      }),
      evidence: `treeA=${publicTree.id}; treeB=${secondTree.id}`,
    });

  // Removing a tree link twice must not fabricate a second success/audit row.
  const unlinkAuditSql = `SELECT count(*)::int AS n FROM activity_logs
     WHERE action = 'tree.unlinked' AND tree_id = $1 AND details->>'linkedTreeId' = $2`;
  const linkRowsSql = `SELECT count(*)::int AS n FROM tree_links
     WHERE (tree_a = $1 AND tree_b = $2) OR (tree_a = $2 AND tree_b = $1)`;
  const unlink = await api(`/trees/${publicTree.id}/links/${secondTree.id}`, {
    method: 'DELETE', token: owner.token,
  });
  const unlinkAuditAfterFirst = await waitForAuditCount(unlinkAuditSql, [publicTree.id, secondTree.id]);
  const repeatedUnlink = await api(`/trees/${publicTree.id}/links/${secondTree.id}`, {
    method: 'DELETE', token: owner.token,
  });
  const unlinkAuditAfterRepeat = await pgCount(unlinkAuditSql, [publicTree.id, secondTree.id]);
  const remainingLinks = await pgCount(linkRowsSql, [publicTree.id, secondTree.id]);
  check('SHARE-018', 'repeated tree-link deletion returns 404 without a second audit write',
    unlink.status === 200 && repeatedUnlink.status === 404
      && repeatedUnlink.data?.message === 'Tree link not found'
      && remainingLinks === 0 && unlinkAuditAfterFirst === 1
      && unlinkAuditAfterRepeat === unlinkAuditAfterFirst,
    {
      expected: 'first DELETE 200, second DELETE 404 "Tree link not found", zero links, one tree.unlinked audit row',
      actual: JSON.stringify({
        firstStatus: unlink.status,
        repeatStatus: repeatedUnlink.status,
        repeatMessage: repeatedUnlink.data?.message,
        remainingLinks,
        auditBeforeRepeat: unlinkAuditAfterFirst,
        auditAfterRepeat: unlinkAuditAfterRepeat,
      }),
      evidence: `treeA=${publicTree.id}; treeB=${secondTree.id}`,
      files: ['backend/controllers/treeLinkController.js', 'backend/repositories/NeonRepository.js'],
      fix: 'Require a real affected-row result before auditing or emitting tree.unlinked.',
      retest: 'node scripts/qa/phase-11-sharing.mjs',
    });

  // --- Expiry ----------------------------------------------------------------
  const expiryUser = await registerUser('qa11-expired');
  state.userIds.push(expiryUser.user.id);
  const expiryInvite = await inviteRole({ owner, treeId: tree.id, email: expiryUser.email, role: 'viewer' });
  await pg.query(
    "UPDATE tree_invitations SET expires_at = now() - interval '1 hour' WHERE id = $1",
    [expiryInvite.inviteId]
  );
  const expiredPreview = await api(`/invites/preview/${expiryInvite.token}`);
  const expiredAccept = await acceptInvite(expiryUser, expiryInvite.token);
  check('SHARE-015', 'invite expiry is enforced after directly moving expires_at into the past',
    expiryInvite.result.status === 201 && expiredPreview.status === 409 && expiredAccept.status === 409
      && expiredPreview.data?.message === 'This invitation has expired'
      && expiredAccept.data?.message === 'This invitation has expired',
    {
      expected: '409 preview + 409 accept, both with "This invitation has expired"',
      actual: JSON.stringify({
        preview: { http: expiredPreview.status, message: expiredPreview.data?.message },
        accept: { http: expiredAccept.status, message: expiredAccept.data?.message },
      }),
      evidence: `inviteId=${expiryInvite.inviteId}; tokenHash=${short(hashOf(expiryInvite.token || ''), 16)}`,
    });

  info('phase 11 isolated trees', state.trees.map((entry) => entry.id).join(', '));
}

main()
  .catch((error) => {
    check('PHASE-11-RUNTIME', 'phase 11 script completes without crashing', false, {
      expected: 'no uncaught exception',
      actual: short(error.stack || error.message, 500),
    });
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      check('PHASE-11-CLEANUP', 'phase 11 fixtures removed', false, {
        expected: 'isolated trees and accounts removed',
        actual: short(error.message, 300),
      });
    }
    try {
      await close();
    } finally {
      finish('phase-11-sharing');
    }
  });
