/**
 * KinMap API smoke test.
 * Usage: node scripts/smoke-test.mjs [http://localhost:5000/api]
 * Assumes a clean database seeded with `npm run seed` (or creates its own data).
 */

const BASE = process.argv[2] || 'http://localhost:5000/api';
let token = '';
let failures = 0;

async function call(method, path, body, expect = 200, options = {}) {
  const authToken = options.token === undefined ? token : options.token;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  const expectedSuccess = options.expectSuccess !== false;
  const ok = res.status === expect && (!expectedSuccess || data.success !== false);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${method} ${path} → ${res.status}${data.message ? ` (${data.message})` : ''}`);
  return { res, data };
}

const assert = (cond, label) => {
  if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}`);
};

async function main() {
  console.log(`KinMap smoke test → ${BASE}\n`);

  const health = await call('GET', '/health');
  assert(health.data.databases?.neon === 'connected', 'Neon is the authoritative connected database');
  assert(['connected', 'disconnected'].includes(health.data.databases?.mongo), 'MongoDB status is reported');
  assert(['connected', 'disconnected'].includes(health.data.databases?.turso), 'Turso status is reported');
  assert(health.data.databases?.realtime === 'connected', 'Socket.io realtime is enabled');

  const stamp = Date.now().toString(36);
  const email = `smoke-${stamp}@kinmap.test`;
  const reg = await call('POST', '/auth/register', { name: 'Smoke Tester', email, password: 'SmokeTest123!' }, 201);
  token = reg.data.token || '';
  assert(Boolean(token), 'registration returns a JWT');
  await call('GET', '/auth/me');

  const treeRes = await call('POST', '/trees', { title: `Smoke Family ${stamp}` }, 201);
  const treeId = treeRes.data.tree?.id || treeRes.data.tree?._id;
  assert(Boolean(treeId), 'tree created');
  await call('GET', `/trees/${treeId}`);

  const raju = await call('POST', '/relationships/add-family', {
    treeId, relation: 'root', rootPerson: { originalName: 'Smoke Raju', nickname: 'Raju', gender: 'male' },
  }, 201);
  const rajuId = raju.data.person?.id || raju.data.person?._id;
  assert(Boolean(rajuId), 'first real person created without unknown placeholders');
  assert((raju.data.createdParents || []).length === 0, 'root creation adds no unknown parents');
  assert((raju.data.relationships || []).length === 0, 'root creation adds no relationships');

  const father = await call('POST', '/relationships/add-family', {
    treeId, relation: 'father', subjectId: rajuId,
    person: { newPerson: { originalName: `Smoke Father ${stamp}`, gender: 'male' } },
  }, 201);
  const fatherId = father.data.person?.id || father.data.person?._id;
  assert(Boolean(fatherId), 'father created through explicit relationship');
  assert(father.data.relationships?.[0]?.relationshipType === 'father', 'father link is typed father');

  const mother = await call('POST', '/relationships/add-family', {
    treeId, relation: 'mother', subjectId: rajuId,
    person: { newPerson: { originalName: `Smoke Mother ${stamp}`, gender: 'female' } },
  }, 201);
  const motherId = mother.data.person?.id || mother.data.person?._id;
  assert(Boolean(motherId), 'mother created through explicit relationship');
  assert(mother.data.relationships?.[0]?.relationshipType === 'mother', 'mother link is typed mother');

  const arunCreated = await call('POST', '/members', {
    treeId, originalName: `Smoke Arun ${stamp}`, gender: 'male', fatherId, motherId,
  }, 201);
  assert((arunCreated.data.createdParents || []).length === 0, 'member creation does not auto-create parents');
  assert((arunCreated.data.relationships || []).length === 2, 'explicit parent links are saved');
  const peopleRes = await call('GET', `/trees/${treeId}/people`);
  assert((peopleRes.data.people || []).length === 4, 'exactly four real people exist (no unknown placeholders)');
  assert((peopleRes.data.people || []).every((p) => !p.isUnknown), 'no unknown people were generated');

  await call('GET', `/people/search?q=${encodeURIComponent('@raju')}&treeId=${treeId}`);
  const find = await call('GET', `/relationships/find?personA=${rajuId}&personB=${rajuId}`);
  assert(find.data.result?.found === true || find.data.result?.message === 'Same person', 'same-person analysis handled');

  const arun = (peopleRes.data.people || []).find((p) => (p.displayName || '').includes('Arun'));
  if (arun && rajuId) {
    const path = await call('GET', `/relationships/shortest-path?personA=${rajuId}&personB=${arun.id || arun._id}`);
    assert(path.data.result?.found === true, 'shortest path between siblings found');
    assert(Boolean(path.data.result?.primary?.terminology?.english), 'terminology returned');
    await call('GET', `/relationships/alternatives?personA=${rajuId}&personB=${arun.id || arun._id}`);
  }

  const share = await call('POST', `/trees/share/${treeId}`, { visibility: 'unlisted', settings: { allowDownload: true } });
  const slug = share.data.tree?.publicSlug;
  assert(Boolean(slug), 'public slug generated');
  if (slug) {
    const savedToken = token;
    token = '';
    await call('GET', `/public/trees/${slug}`);
    await call('GET', `/public/trees/${slug}/people`);
    token = savedToken;
  }

  // --- Shared collaboration + invites --------------------------------------
  const ownerToken = token;
  const collaboratorEmail = `collab-${stamp}@kinmap.test`;
  const invitation = await call('POST', `/invites/tree/${treeId}`, {
    email: collaboratorEmail, role: 'viewer', message: 'Please help map our family.',
  }, 201);
  const inviteToken = String(invitation.data.inviteUrl || '').split('/invite/')[1];
  assert(Boolean(inviteToken), 'invite returns a copyable invitation link');
  if (inviteToken) await call('GET', `/invites/preview/${inviteToken}`);

  const collaborator = await call('POST', '/auth/register', {
    name: 'Smoke Collaborator', email: collaboratorEmail, password: 'SmokeTest123!',
  }, 201);
  const collaboratorToken = collaborator.data.token || '';
  const collaboratorId = collaborator.data.user?.id || collaborator.data.user?._id;
  assert(Boolean(collaboratorToken && collaboratorId), 'collaborator account created');

  if (inviteToken && collaboratorToken) {
    await call('POST', `/invites/accept/${inviteToken}`, undefined, 200, { token: collaboratorToken });
    await call('GET', `/trees/${treeId}`, undefined, 200, { token: collaboratorToken });
    await call('POST', '/members', { treeId, originalName: 'Should Be Blocked' }, 403, {
      token: collaboratorToken, expectSuccess: false,
    });
    await call('GET', `/trees/${treeId}/export?format=json`, undefined, 403, {
      token: collaboratorToken, expectSuccess: false,
    });

    await call('PATCH', `/invites/collaborators/${treeId}/${collaboratorId}`, {
      role: 'editor',
    }, 200, { token: ownerToken });
    const editorMember = await call('POST', '/members', {
      treeId, originalName: 'Collaborator Added',
    }, 201, { token: collaboratorToken });
    assert(Boolean(editorMember.data.person), 'promoted editor can add a person in real time');
  }
  await call('GET', `/invites/collaborators/${treeId}`, undefined, 200, { token: ownerToken });
  await call('GET', `/invites/tree/${treeId}`, undefined, 200, { token: ownerToken });

  const secondInvite = await call('POST', `/invites/tree/${treeId}`, {
    email: `revoke-${stamp}@kinmap.test`, role: 'viewer',
  }, 201, { token: ownerToken });
  if (secondInvite.data.invite?.id) {
    await call('DELETE', `/invites/${secondInvite.data.invite.id}`, undefined, 200, { token: ownerToken });
  }
  token = ownerToken;

  await call('GET', `/trees/${treeId}/export?format=kinmap`);
  await call('POST', '/trees/import/preview', {
    payload: { format: 'kinmap', schemaVersion: 1, tree: { title: 'Imported Smoke' }, people: [], relationships: [] },
  });
  await call('DELETE', `/trees/${treeId}`);

  console.log(`\n${failures === 0 ? '✅ All smoke checks passed.' : `❌ ${failures} check(s) failed.`}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exitCode = 1;
});
