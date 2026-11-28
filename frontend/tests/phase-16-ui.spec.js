/**
 * Phase 16 QA — real live-browser checks for UI-001..UI-023.
 *
 * Every check is emitted through scripts/qa/lib.mjs with the report-generator
 * schema. No responses are mocked: the browser talks to the running Vite app
 * and the running Express/Neon stack. API calls are limited to isolated
 * fixture setup, cleanup, and authoritative assertions.
 */
import { test, expect } from '@playwright/test';

import {
  api, check, createTree, deleteTree, addFamily, listPeople, close,
  loginUser, STAMP,
} from '../../scripts/qa/lib.mjs';
import { UI_LABELS } from './helpers/qa-results.mjs';

const PASSWORD = 'QaPassw0rd!';
const UI_EMAIL = `ui-${STAMP}@example.com`;
const ADMIN_EMAIL_FIXTURE = `ui-admin-${STAMP}@example.com`;
const ADMIN_PASSWORD_FIXTURE = 'QaAdm1n!Pass';
const SPEC_FILE = 'frontend/tests/phase-16-ui.spec.js';

const createdTrees = [];
const createdAdmins = [];
let session = null;
let mainAdminToken = null;

const brief = (value) => {
  try { return String(JSON.stringify(value)).slice(0, 800); } catch { return String(value).slice(0, 800); }
};

function trackTree(treeId) {
  if (treeId && !createdTrees.includes(treeId)) createdTrees.push(treeId);
  return treeId;
}

async function emit(id, fn) {
  let outcome;
  try {
    outcome = await fn();
  } catch (error) {
    check(id, UI_LABELS[id], false, {
      expected: 'live browser assertions complete successfully',
      actual: error?.message || String(error),
      detail: 'The browser check threw before it could complete; recorded as FAIL.',
      evidence: '',
      files: [SPEC_FILE],
      fix: 'Inspect the browser failure and repair the flow under test.',
      retest: `node frontend/node_modules/@playwright/test/cli.js test --grep ${id}`,
    });
    throw error;
  }
  const { ok, ...meta } = outcome;
  check(id, UI_LABELS[id], ok === true, {
    expected: meta.expected || 'condition is true',
    actual: meta.actual ?? String(ok),
    detail: meta.detail || '',
    evidence: meta.evidence || '',
    files: meta.files || [SPEC_FILE],
    fix: meta.fix || '',
    retest: meta.retest || `node frontend/node_modules/@playwright/test/cli.js test --grep ${id}`,
  });
  expect(ok, UI_LABELS[id]).toBe(true);
}

async function registerViaUi(browser, {
  email, password = PASSWORD, name = `UI QA ${STAMP}`, validate = false,
} = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message || error)));
  await page.goto('/register');

  let validationText = '';
  if (validate) {
    await page.fill('#reg-name', name);
    await page.fill('#reg-email', email);
    await page.fill('#reg-password', 'short');
    await page.fill('#reg-confirm', 'mismatch');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('alert').first().waitFor();
    validationText = await page.getByRole('alert').first().innerText();
    expect(page.url()).toContain('/register');
  }

  await page.fill('#reg-name', name);
  await page.fill('#reg-email', email);
  await page.fill('#reg-password', password);
  await page.fill('#reg-confirm', password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/dashboard');

  const authJson = await page.evaluate(() => localStorage.getItem('kinmap-auth'));
  const auth = JSON.parse(authJson || '{}');
  const token = auth?.state?.token || '';
  const user = auth?.state?.user || null;
  await context.close();
  return { email, password, authJson, token, user, errors, validationText };
}

async function ensureSession(browser) {
  if (session) return session;
  session = await registerViaUi(browser, { email: UI_EMAIL });
  return session;
}

async function authContext(browser, { authJson, viewport = { width: 1440, height: 900 }, allowConsoleErrors = [] } = {}) {
  const current = authJson ? JSON.parse(authJson) : await ensureSession(browser);
  const value = authJson || current.authJson;
  const context = await browser.newContext({ viewport });
  await context.addInitScript(({ key, raw }) => {
    if (raw) window.localStorage.setItem(key, raw);
  }, { key: 'kinmap-auth', raw: value });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message || error)));
  // Console errors are real UI failures (duplicate React keys, NaN SVG
  // geometry, etc.), so they count in the same error budget as page errors.
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    // Some checks deliberately trigger a 4xx response and assert the rendered
    // error. Those browser network logs are not JavaScript/runtime errors.
    if (allowConsoleErrors.some((pattern) => pattern.test(text))) return;
    errors.push(`console: ${text}`);
  });
  return { context, page, errors };
}

async function setupTree(label, { root = true, family = false } = {}) {
  await ensureSessionGlobal();
  const tree = await createTree(session.token, `${label} ${STAMP}`);
  trackTree(tree.id);
  const ids = {};
  if (root) {
    const created = await addFamily(session.token, {
      treeId: tree.id,
      relation: 'root',
      rootPerson: { originalName: `${label} Root ${STAMP}`, gender: 'male' },
    });
    ids.root = created.data?.person?.id || created.data?.subject?.id;
  }
  if (family && ids.root) {
    const father = await addFamily(session.token, {
      treeId: tree.id, relation: 'father', subjectId: ids.root,
      person: { newPerson: { originalName: `${label} Father ${STAMP}`, gender: 'male' } },
    });
    const mother = await addFamily(session.token, {
      treeId: tree.id, relation: 'mother', subjectId: ids.root,
      person: { newPerson: { originalName: `${label} Mother ${STAMP}`, gender: 'female' } },
    });
    const child = await addFamily(session.token, {
      treeId: tree.id, relation: 'son', subjectId: ids.root,
      person: { newPerson: { originalName: `${label} Child ${STAMP}`, gender: 'male' } },
    });
    ids.father = father.data?.person?.id;
    ids.mother = mother.data?.person?.id;
    ids.child = child.data?.person?.id;
  }
  return { tree, ids };
}

// setupTree is shared by tests and has no browser handle; ensureSessionGlobal
// is assigned inside the suite's beforeEach.
let ensureSessionGlobal = async () => {
  throw new Error('UI session bootstrap is not ready');
};

async function pickConnectionPerson(page, label, name) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(name);
  const listbox = page.getByRole('listbox', { name: `${label} suggestions` });
  await listbox.waitFor();
  const option = listbox.getByRole('option').filter({ hasText: name }).first();
  await option.waitFor();
  await option.click();
}

/** Wait until the editor has hydrated the authoritative tree from Neon. */
async function waitForEditorTree(page, expectedPersonName) {
  await page.locator('.react-flow').waitFor();
  if (expectedPersonName) {
    await page.getByText(expectedPersonName, { exact: true }).first().waitFor();
  }
}

/** Add a real person through the editor's canonical "Add Family Member" flow. */
async function addPersonViaUi(page, name) {
  await page.getByRole('button', { name: 'Add Family Member', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add family member relationship' });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Add Son', exact: true }).click();
  await dialog.getByRole('button', { name: 'Create new family member' }).click();
  await dialog.getByLabel('New Son original name', { exact: true }).fill(name);
  await dialog.getByRole('checkbox', { name: /I confirm this relationship/ }).check();
  await dialog.getByRole('button', { name: 'Save relationship' }).click();
}

async function pageOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
}

test.describe.serial('Phase 16 — live UI suite', () => {
  test.beforeEach(async ({ browser }) => {
    // UI-002 creates the shared account itself; pre-registering here would
    // make its fresh-registration check hit a duplicate-email error.
    ensureSessionGlobal = () => ensureSession(browser);
  });

  test.afterAll(async () => {
    if (session) {
      for (const treeId of createdTrees.splice(0)) {
        try { await deleteTree(session.token, treeId); } catch { /* best effort */ }
      }
    }
    if (mainAdminToken) {
      for (const adminId of createdAdmins.splice(0)) {
        try { await api(`/admin/admins/${adminId}`, { method: 'DELETE', token: mainAdminToken }); } catch { /* best effort */ }
      }
    }
    await close();
  });

  test('UI-001 landing page', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error.message || error)));
    await emit('UI-001', async () => {
      await page.goto('/');
      const text = await page.locator('body').innerText();
      const ok = text.includes('Your family')
        && text.includes('beautifully connected.')
        && /Create your tree|Start yours today/.test(text)
        && !/demo@kinmap\.app|admin123456/i.test(text)
        && errors.length === 0;
      return {
        ok,
        expected: 'real headline and CTA visible, no demo credentials or page errors',
        actual: `headline=${text.includes('Your family')}, cta=${/Create your tree/.test(text)}, fakeCredentials=${/demo@kinmap\.app|admin123456/i.test(text)}, pageErrors=${errors.length}`,
        evidence: `url=${page.url()}`,
      };
    });
  });

  test('UI-002 registration validation and real account creation', async ({ browser }) => {
    await emit('UI-002', async () => {
      const registered = await registerViaUi(browser, {
        email: UI_EMAIL, password: PASSWORD, validate: true,
      });
      session = registered;
      const me = await api('/auth/me', { token: registered.token });
      const ok = Boolean(registered.validationText)
        && Boolean(registered.token)
        && me.status === 200
        && me.data?.user?.email === UI_EMAIL
        && registered.errors.length === 0;
      return {
        ok,
        expected: 'client-side validation alert plus real register + authenticated /auth/me',
        actual: `validation=${Boolean(registered.validationText)}, registerToken=${Boolean(registered.token)}, me=${me.status}, pageErrors=${registered.errors.length}`,
        detail: 'Fresh isolated account registered through the real UI; retained because no self-delete endpoint is exposed.',
        evidence: `account=ui-${STAMP}@example.com`,
      };
    });
  });

  test('UI-003 login rejects wrong password then accepts correct password', async ({ browser }) => {
    await ensureSession(browser);
    await emit('UI-003', async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error.message || error)));
      await page.goto('/login');
      await page.fill('#login-email', session.email);
      await page.fill('#login-password', 'DefinitelyWrong!');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByRole('alert').first().waitFor();
      const wrongAlert = await page.getByRole('alert').first().innerText();
      const stayedOnLogin = page.url().includes('/login');

      await page.fill('#login-password', session.password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL('**/dashboard');
      const authJson = await page.evaluate(() => localStorage.getItem('kinmap-auth'));
      const token = JSON.parse(authJson || '{}')?.state?.token || '';
      const me = await api('/auth/me', { token });
      await context.close();
      const ok = Boolean(wrongAlert) && stayedOnLogin && me.status === 200 && errors.length === 0;
      return {
        ok,
        expected: 'wrong password shows an error; correct password reaches /dashboard with a live token',
        actual: `wrongAlert=${Boolean(wrongAlert)}, stayed=${stayedOnLogin}, me=${me.status}, pageErrors=${errors.length}`,
        evidence: 'password values intentionally omitted',
      };
    });
  });

  test('UI-004 dashboard renders real tree list or empty state', async ({ browser }) => {
    await emit('UI-004', async () => {
      const { context, page, errors } = await authContext(browser);
      await page.goto('/dashboard');
      await page.getByText('Your trees').waitFor();
      await expect(page.locator('.skeleton').first()).toHaveCount(0, { timeout: 15_000 }).catch(() => {});
      const listings = await api('/trees', { token: session.token });
      const titles = (listings.data?.trees || []).map((tree) => tree.title);
      const emptyVisible = await page.getByText('Your first tree starts here').isVisible().catch(() => false);
      const allVisible = await Promise.all(titles.map((title) => page.getByText(title, { exact: true }).first().isVisible().catch(() => false)));
      await context.close();
      const ok = listings.status === 200
        && (titles.length === 0 ? emptyVisible : allVisible.every(Boolean))
        && errors.length === 0;
      return {
        ok,
        expected: 'dashboard trees match the live API list, or show the empty state when there are none',
        actual: `apiTrees=${titles.length}, emptyState=${emptyVisible}, allTitlesVisible=${allVisible.every(Boolean)}, pageErrors=${errors.length}`,
        evidence: `titles=${brief(titles.slice(0, 5))}`,
      };
    });
  });

  test('UI-005 trees page create, rename and delete', async ({ browser }) => {
    await emit('UI-005', async () => {
      const { context, page, errors } = await authContext(browser);
      const title = `UI005 Tree ${STAMP}`;
      const renamed = `UI005 Renamed ${STAMP}`;
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'New tree' }).click();
      const dialog = page.getByRole('dialog', { name: /New family tree|new tree/i });
      await dialog.waitFor();
      await dialog.locator('input').first().fill(title);
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await page.waitForURL(/\/trees\/[^/]+$/);
      const treeId = page.url().split('/').pop();
      trackTree(treeId);

      await page.goto('/trees');
      await page.getByRole('button', { name: `Rename ${title}` }).click();
      const renameDialog = page.getByRole('dialog', { name: /Rename tree/i });
      await renameDialog.locator('input').first().fill(renamed);
      await renameDialog.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText(renamed, { exact: true }).first().waitFor();
      const afterRename = await api(`/trees/${treeId}`, { token: session.token });

      page.once('dialog', (dialogBox) => dialogBox.accept());
      await page.getByRole('button', { name: `Delete ${renamed}` }).click();
      await page.getByText(renamed, { exact: true }).first().waitFor({ state: 'detached' });
      const afterDelete = await api(`/trees/${treeId}`, { token: session.token });
      await context.close();
      createdTrees.splice(createdTrees.indexOf(treeId), 1);
      const ok = afterRename.status === 200
        && afterRename.data?.tree?.title === renamed
        && afterDelete.status === 404
        && errors.length === 0;
      return {
        ok,
        expected: 'tree created in UI is renamed and deleted through the real API',
        actual: `create=${Boolean(treeId)}, rename=${afterRename.status}/${afterRename.data?.tree?.title}, delete=${afterDelete.status}, pageErrors=${errors.length}`,
        evidence: `tree=${treeId}`,
      };
    });
  });

  test('UI-006 tree editor renders canvas, toolbar and nodes', async ({ browser }) => {
    await emit('UI-006', async () => {
      const { tree, ids } = await setupTree('UI006');
      const { context, page, errors } = await authContext(browser);
      await page.goto(`/trees/${tree.id}`);
      await page.locator('.react-flow').waitFor();
      const toolbarLabels = ['Add Family Member', 'Add Relationship', 'Auto Arrange', 'Fit View', 'Find Relationship'];
      const visible = await Promise.all(toolbarLabels.map((label) => page.getByRole('button', { name: label, exact: true }).first().isVisible()));
      const nodeText = await page.locator('.react-flow__node').first().innerText().catch(() => '');
      await context.close();
      const ok = visible.every(Boolean) && nodeText.includes(`${'UI006'} Root`) && errors.length === 0;
      return {
        ok,
        expected: 'React Flow canvas, primary toolbar buttons and a real node render without page errors',
        actual: `toolbar=${brief(visible)}, node=${nodeText.slice(0, 80)}, rootId=${Boolean(ids.root)}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
      };
    });
  });

  test('UI-007 added person survives a browser refresh', async ({ browser }) => {
    await emit('UI-007', async () => {
      const { tree } = await setupTree('UI007');
      const { context, page, errors } = await authContext(browser);
      const name = `UI007 Person ${STAMP}`;
      await page.goto(`/trees/${tree.id}`);
      await waitForEditorTree(page, `UI007 Root ${STAMP}`);
      await addPersonViaUi(page, name);
      await page.getByText(name, { exact: true }).first().waitFor();
      await page.reload();
      await page.locator('.react-flow').waitFor();
      await page.getByText(name, { exact: true }).first().waitFor();
      const people = await listPeople(session.token, tree.id);
      await context.close();
      const ok = people.some((person) => person.originalName === name) && errors.length === 0;
      return {
        ok,
        expected: 'person added in the UI is present after reload and in the live API',
        actual: `apiPeople=${people.length}, found=${people.some((p) => p.originalName === name)}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
        files: ['frontend/tests/phase-16-ui.spec.js', 'frontend/src/components/AddRelationshipModal.jsx', 'backend/repositories/NeonRepository.js'],
        fix: 'The canonical Add Family Member dialog posted birthOrder="" and the API returned 400 Invalid input value; blank optional fields now become NULL and the dialog sends normalized values.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test --grep UI-007',
      };
    });
  });

  test('UI-008 relationship catalog groups and search filtering', async ({ browser }) => {
    await emit('UI-008', async () => {
      const { tree } = await setupTree('UI008');
      const { context, page, errors } = await authContext(browser);
      await page.goto(`/trees/${tree.id}`);
      await waitForEditorTree(page, `UI008 Root ${STAMP}`);
      // The grouped relationship catalog is opened by Add Family Member.
      // Add Relationship opens the separate existing-person connector modal.
      await page.getByRole('button', { name: 'Add Family Member', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add family member relationship' });
      await dialog.waitFor();
      const choices = dialog.locator('button[aria-label^="Add "]');
      const count = await choices.count();
      const groups = ['Direct & grandparents', 'Children', 'Siblings', 'Uncle', 'Aunt', 'Nephew & niece', 'Cousins'];
      const groupVisible = await Promise.all(groups.map((group) => dialog.getByText(group, { exact: true }).isVisible()));

      await dialog.getByRole('button', { name: 'Add Father', exact: true }).click();
      const subjectInput = dialog.getByLabel('Whose family member is this?');
      await subjectInput.fill(`UI008 Root ${STAMP}`);
      const suggestion = dialog.getByRole('button', { name: `Select UI008 Root ${STAMP}`, exact: true });
      await suggestion.waitFor();
      const suggestionText = await suggestion.innerText();
      await suggestion.click();
      await context.close();
      const ok = count === 28
        && groupVisible.every(Boolean)
        && suggestionText.includes(`UI008 Root ${STAMP}`)
        && errors.length === 0;
      return {
        ok,
        expected: '28 grouped relation choices (29 catalog keys minus root) and working name filtering',
        actual: `choiceButtons=${count}, groups=${groupVisible.filter(Boolean).length}/${groups.length}, filtered=${suggestionText.includes(`UI008 Root ${STAMP}`)}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
        files: ['frontend/tests/phase-16-ui.spec.js', 'frontend/src/pages/TreeEditor.jsx'],
        fix: 'UI-008 clicked Add Relationship, which opens the existing-person connector modal, not the grouped catalog. It now waits for the real root node and opens Add Family Member, the canonical AddRelationshipModal entry point.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-008',
      };
    });
  });

  test('UI-009 explicit elder and younger birth order through the UI', async ({ browser }) => {
    await emit('UI-009', async () => {
      const { tree } = await setupTree('UI009');
      const { context, page, errors } = await authContext(browser);
      await page.goto(`/trees/${tree.id}`);
      await waitForEditorTree(page, `UI009 Root ${STAMP}`);
      const addSibling = async (kind, label, age) => {
        await page.getByRole('button', { name: 'Add Family Member', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Add family member relationship' });
        await dialog.waitFor();
        await dialog.getByRole('button', { name: `Add ${kind}`, exact: true }).click();
        await dialog.getByRole('button', { name: 'Create new family member' }).click();
        await dialog.getByLabel(`New ${kind} original name`).fill(label);
        await dialog.getByRole('button', { name: age, exact: true }).click();
        await dialog.locator('input[type="checkbox"]').check();
        await dialog.getByRole('button', { name: 'Save relationship' }).click();
        await page.getByText(label, { exact: true }).first().waitFor();
      };
      const elderName = `UI009 Elder ${STAMP}`;
      const youngerName = `UI009 Younger ${STAMP}`;
      await addSibling('Brother', elderName, 'Elder');
      await addSibling('Brother', youngerName, 'Younger');
      const people = await listPeople(session.token, tree.id);
      const byName = (name) => people.find((person) => person.originalName === name);
      const root = byName(`UI009 Root ${STAMP}`);
      const elder = byName(elderName);
      const younger = byName(youngerName);
      await context.close();
      const ok = Boolean(root && elder && younger)
        && Number(elder.birthOrder) < Number(root.birthOrder)
        && Number(younger.birthOrder) > Number(root.birthOrder)
        && errors.length === 0;
      return {
        ok,
        expected: 'UI elder/younger choice writes authoritative birth_order values around the subject',
        actual: `root=${root?.birthOrder}, elder=${elder?.birthOrder}, younger=${younger?.birthOrder}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
        fix: 'The sibling birth-order flow now opens the canonical Add Family Member dialog after root hydration instead of the existing-person connector modal.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-009',
      };
    });
  });

  test('UI-010 route legend colours', async ({ browser }) => {
    await emit('UI-010', async () => {
      const { tree, ids } = await setupTree('UI010', { family: true });
      const { context, page, errors } = await authContext(browser);
      await page.goto('/connect');
      await page.getByLabel('Choose a tree to search').selectOption(tree.id);
      await pickConnectionPerson(page, 'Person A', `UI010 Root ${STAMP}`);
      await pickConnectionPerson(page, 'Person B', `UI010 Child ${STAMP}`);
      await page.getByRole('button', { name: 'Find Connection' }).click();
      const legend = page.getByLabel('Route colour legend');
      await legend.waitFor();
      const paternal = legend.getByLabel("#EF4444 indicates Father's side").locator('span').first();
      const maternal = legend.getByLabel('#3B82F6 indicates Mother\'s side').locator('span').first();
      const paternalColor = await paternal.evaluate((node) => getComputedStyle(node).backgroundColor);
      const maternalColor = await maternal.evaluate((node) => getComputedStyle(node).backgroundColor);
      const resultVisible = await page.getByLabel('Relationship result').isVisible();
      await context.close();
      const ok = resultVisible
        && paternalColor === 'rgb(239, 68, 68)'
        && maternalColor === 'rgb(59, 130, 246)'
        && errors.length === 0;
      return {
        ok,
        expected: 'paternal red #EF4444 and maternal blue #3B82F6 legend swatches render with an analysis',
        actual: `paternal=${paternalColor}, maternal=${maternalColor}, result=${resultVisible}, rootId=${Boolean(ids.root)}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
      };
    });
  });

  test('UI-011 analysis result in English, Tamil and Tanglish', async ({ browser }) => {
    await emit('UI-011', async () => {
      const { tree } = await setupTree('UI011', { family: true });
      const { context, page, errors } = await authContext(browser);
      await page.goto('/connect');
      await page.getByLabel('Choose a tree to search').selectOption(tree.id);
      await pickConnectionPerson(page, 'Person A', `UI011 Root ${STAMP}`);
      await pickConnectionPerson(page, 'Person B', `UI011 Child ${STAMP}`);
      await page.getByRole('button', { name: 'Find Connection' }).click();
      const card = page.getByLabel('Relationship result');
      await card.waitFor();
      const cardText = await card.innerText();
      // Labels are rendered with CSS uppercase, so innerText yields
      // ENGLISH/TANGLISH; Tamil script is unaffected by the transform.
      const hasLabel = (text, label) => new RegExp(label, 'i').test(text);
      const languages = ['English', 'தமிழ்', 'Tanglish'].filter((label) => hasLabel(cardText, label));
      await card.getByRole('tab', { name: 'Relationship Explanation' }).click();
      const explanationText = await card.innerText();
      const explanationLabels = ['English', 'தமிழ்', 'Tanglish'].filter((label) => hasLabel(explanationText, label));
      await context.close();
      const ok = languages.length === 3 && explanationLabels.length === 3 && !/No explanation provided/.test(explanationText) && errors.length === 0;
      return {
        ok,
        expected: 'analysis result shows terminology and explanations in all three language rows',
        actual: `terms=${languages.join(',')}, explanations=${explanationLabels.join(',')}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}, resultLabels=${brief(languages)}`,
        fix: 'Language tabs are rendered with CSS uppercase; the assertion now matches labels case-insensitively instead of treating ENGLISH/TANGLISH as missing.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-011',
      };
    });
  });

  test('UI-012 cross-tree search shows the not-linked error', async ({ browser }) => {
    await emit('UI-012', async () => {
      const { tree: treeA } = await setupTree('UI012A');
      const { tree: treeB } = await setupTree('UI012B');
      const { context, page, errors } = await authContext(browser, {
        allowConsoleErrors: [/Failed to load resource: the server responded with a status of 403/],
      });
      await page.goto('/connect');
      await pickConnectionPerson(page, 'Person A', `UI012A Root ${STAMP}`);
      await pickConnectionPerson(page, 'Person B', `UI012B Root ${STAMP}`);
      await page.getByRole('button', { name: 'Find Connection' }).click();
      const alert = page.getByRole('alert').first();
      await alert.waitFor();
      const message = await alert.innerText();
      await context.close();
      const ok = /not linked/i.test(message) && errors.length === 0;
      return {
        ok,
        expected: 'live API rejects an unlinked cross-tree search and the UI surfaces the exact error',
        actual: `alert=${brief(message)}, errors=${brief(errors)}`,
        evidence: `treeA=${treeA.id}, treeB=${treeB.id}`,
      };
    });
  });

  test('UI-013 settings language and theme persist after reload', async ({ browser }) => {
    await emit('UI-013', async () => {
      // Use an isolated account: this test deliberately changes the saved
      // language, which would otherwise translate labels for later cases.
      const langEmail = `ui-lang-${STAMP}@example.com`;
      const langAccount = await registerViaUi(browser, { email: langEmail });
      const { context, page, errors } = await authContext(browser, { authJson: langAccount.authJson });
      // ThemeBridge restores the account preference on hydration, so wait for
      // the real PUT /auth/settings response before reloading.
      const waitForSettingsSave = () => page.waitForResponse(
        (response) => response.url().includes('/api/auth/settings') && response.request().method() === 'PUT',
        { timeout: 15000 }
      );
      await page.goto('/settings?tab=appearance');
      const themeSave = waitForSettingsSave();
      await page.getByRole('button', { name: /Light/ }).click();
      const themeResponse = await themeSave;
      const themeAfterClick = await page.evaluate(() => document.documentElement.dataset.theme);
      await page.reload();
      await page.getByText('Appearance', { exact: true }).first().waitFor().catch(() => {});
      const themeAfterReload = await page.evaluate(() => document.documentElement.dataset.theme);

      await page.goto('/settings?tab=language');
      // The header and the settings form both expose this accessible label;
      // the settings form is the second/last control in document order.
      const selector = page.getByLabel('Choose relationship language').last();
      const languageSave = waitForSettingsSave();
      await selector.selectOption('tamil');
      const languageResponse = await languageSave;
      await page.reload();
      // The label itself is translated after the change, so use document order.
      const languageAfterReload = await page.locator('select').last().inputValue();
      await context.close();
      const themeSynced = themeResponse.ok();
      const languageSynced = languageResponse.ok();
      const ok = themeAfterClick === 'light'
        && themeAfterReload === 'light'
        && themeSynced
        && languageAfterReload === 'tamil'
        && languageSynced
        && errors.length === 0
        && langAccount.errors.length === 0;
      return {
        ok,
        expected: 'theme and relationship language survive a full page reload',
        actual: `theme=${themeAfterClick}/${themeAfterReload}, themeSynced=${themeSynced}, language=${languageAfterReload}, languageSynced=${languageSynced}, pageErrors=${errors.length + langAccount.errors.length}`,
        evidence: `isolated account=${langEmail}`,
        files: ['frontend/tests/phase-16-ui.spec.js', 'frontend/src/main.jsx', 'frontend/src/store/uiStore.js'],
        fix: 'Removed an unsolicited ThemeBridge mirror PUT that could race and overwrite an explicit theme selection; the test also waits for the real PUT /auth/settings response and uses an isolated account so Tamil does not leak into later UI cases.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-013',
      };
    });
  });

  test('UI-014 share and collaboration dialogs display real links', async ({ browser }) => {
    await emit('UI-014', async () => {
      const { tree } = await setupTree('UI014');
      const { context, page, errors } = await authContext(browser);
      await page.goto(`/trees/${tree.id}`);
      await waitForEditorTree(page, `UI014 Root ${STAMP}`);
      // The header and toolbar both expose Share; either opens the same dialog.
      await page.getByRole('button', { name: 'Share', exact: true }).first().click();
      const shareDialog = page.getByRole('dialog', { name: 'Share tree' });
      await shareDialog.waitFor();
      await shareDialog.getByRole('button', { name: /Public/ }).click();
      await shareDialog.getByRole('button', { name: 'Save sharing settings' }).click();
      const publicInput = shareDialog.getByLabel('Public link', { exact: true });
      await expect(publicInput).toHaveValue(/\/public\/[A-Za-z0-9_-]+$/, { timeout: 15000 });
      const publicLink = await publicInput.inputValue();
      await shareDialog.getByRole('button', { name: 'Close', exact: true }).first().click();

      await page.getByRole('button', { name: 'Invite collaborators' }).click();
      const inviteDialog = page.getByRole('dialog', { name: 'Collaborators' });
      await inviteDialog.waitFor();
      await inviteDialog.getByPlaceholder('family@example.com').fill(`ui-invite-${STAMP}@example.com`);
      await inviteDialog.getByRole('button', { name: /Create invitation link/ }).click();
      const inviteInput = inviteDialog.getByLabel('Invite link', { exact: true });
      await inviteInput.waitFor();
      const inviteUrl = await inviteInput.inputValue();
      await context.close();
      const afterShare = await api(`/trees/${tree.id}`, { token: session.token });
      const pathOf = (value) => String(value || '').replace(/^https?:\/\/[^/]+/, '');
      const publicPath = pathOf(publicLink);
      const invitePath = pathOf(inviteUrl);
      const publicOk = /^\/public\/[A-Za-z0-9_-]+\/?$/.test(publicPath);
      const inviteOk = /^\/invite\/[A-Za-z0-9_-]+\/?$/.test(invitePath);
      const slugOk = Boolean(afterShare.data?.tree?.publicSlug);
      const ok = publicOk && inviteOk && slugOk && errors.length === 0;
      return {
        ok,
        expected: 'public share URL and invite URL are generated by the live API and displayed',
        actual: `public=${publicPath.replace(/[A-Za-z0-9_-]{6,}$/, '<token>')}, invite=${invitePath.replace(/[A-Za-z0-9_-]{6,}$/, '<token>')}, checks=${publicOk}/${inviteOk}/${slugOk}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}; token values intentionally omitted`,
        fix: 'Scoped duplicate Share/Invite link controls and waited for the real /public/<slug> value after saving instead of reading a stale placeholder.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-014',
      };
    });
  });

  test('UI-015 import dialog rejects bad files and imports a live export', async ({ browser }) => {
    await emit('UI-015', async () => {
      const { tree } = await setupTree('UI015', { family: true });
      const exported = await api(`/trees/${tree.id}/export?format=kinmap`, { token: session.token });
      const { context, page, errors } = await authContext(browser);
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Import tree' });
      await dialog.waitFor();
      const fileInput = dialog.getByLabel('Choose KinMap backup file');
      await fileInput.setInputFiles({
        name: 'bad.kinmap', mimeType: 'application/json', buffer: Buffer.from('{}'),
      });
      await dialog.getByRole('alert').first().waitFor();
      const badError = await dialog.getByRole('alert').first().innerText();
      await fileInput.setInputFiles({
        name: 'valid.kinmap',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(exported.data)),
      });
      await dialog.getByText('Backup ready').waitFor();
      const importedTitle = `UI015 Imported ${STAMP}`;
      await dialog.getByLabel('New tree name').fill(importedTitle);
      // The dialog starts and ends on /dashboard, so wait for the real import
      // response instead of a no-op waitForURL.
      const importResponseWait = page.waitForResponse(
        (response) => response.url().includes('/api/trees/import')
          && !response.url().includes('/preview')
          && response.request().method() === 'POST',
        { timeout: 30000 }
      );
      await dialog.getByRole('button', { name: 'Import as new independent copy' }).click();
      const importResponse = await importResponseWait;
      const importBody = await importResponse.json().catch(() => ({}));
      await page.waitForURL('**/dashboard');
      const treesResult = await api('/trees', { token: session.token });
      const imported = (treesResult.data?.trees || []).find((item) => item.title === importedTitle);
      if (imported) trackTree(imported.id);
      await context.close();
      const ok = /KinMap backup|valid JSON/i.test(badError)
        && importResponse.ok()
        && importBody.success !== false
        && Boolean(imported)
        && errors.length === 0;
      return {
        ok,
        expected: 'bad file produces a real error; a live export imports as a new independent tree',
        actual: `badError=${brief(badError)}, importHttp=${importResponse.status()}, imported=${Boolean(imported)}, pageErrors=${errors.length}`,
        evidence: `sourceTree=${tree.id}, importedTree=${imported?.id || 'none'}`,
        fix: 'The dialog starts and ends on /dashboard, so the test now awaits the real POST /api/trees/import response instead of a no-op URL wait.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-015',
      };
    });
  });

  test('UI-016 export menu triggers real download events', async ({ browser }) => {
    await emit('UI-016', async () => {
      const { tree } = await setupTree('UI016', { family: true });
      const { context, page, errors } = await authContext(browser);
      await page.goto(`/trees/${tree.id}`);
      await page.getByRole('button', { name: 'Export tree' }).click();
      const menu = page.getByRole('menu');
      await menu.waitFor();
      const options = ['KinMap Backup', 'JSON', 'PDF', 'PNG image'];
      const visible = await Promise.all(options.map((label) => menu.getByRole('menuitem', { name: new RegExp(label) }).isVisible()));

      const [backupDownload] = await Promise.all([
        page.waitForEvent('download', { timeout: 20_000 }),
        menu.getByRole('menuitem', { name: /KinMap Backup/ }).click(),
      ]);
      await page.getByRole('button', { name: 'Export tree' }).click();
      const [jsonDownload] = await Promise.all([
        page.waitForEvent('download', { timeout: 20_000 }),
        page.getByRole('menu').getByRole('menuitem', { name: /^JSON/ }).click(),
      ]);
      await context.close();
      const names = [backupDownload.suggestedFilename(), jsonDownload.suggestedFilename()];
      const ok = visible.every(Boolean)
        && /\.kinmap$/.test(names[0])
        && /\.json$/.test(names[1])
        && errors.length === 0;
      return {
        ok,
        expected: 'backup and JSON downloads are produced by real browser export actions',
        actual: `menuOptions=${visible.filter(Boolean).length}/${options.length}, downloads=${brief(names)}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
      };
    });
  });

  test('UI-017 admin area hidden for users and visible for an isolated admin', async ({ browser }) => {
    await emit('UI-017', async () => {
      if (!mainAdminToken) mainAdminToken = (await loginUser(process.env.MAIN_ADMIN_EMAIL || 'admin@kinmap.app', process.env.MAIN_ADMIN_PASSWORD || 'admin123456')).token;
      const created = await api('/admin/admins', {
        method: 'POST', token: mainAdminToken,
        body: {
          name: `UI Admin ${STAMP}`,
          email: ADMIN_EMAIL_FIXTURE,
          password: ADMIN_PASSWORD_FIXTURE,
          permissions: ['audit.view', 'user.manage'],
        },
      });
      const adminId = created.data?.admin?.id;
      if (adminId) createdAdmins.push(adminId);

      const { context, page, errors } = await authContext(browser);
      await page.goto('/dashboard');
      const userAdminLink = await page.getByRole('link', { name: 'Admin', exact: true }).count();
      await page.goto('/admin');
      const denied = await page.getByText('Admin access required').isVisible();
      await context.close();

      // Sign in to the isolated admin account through the real login page.
      const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const adminPage = await adminContext.newPage();
      adminPage.on('pageerror', (error) => errors.push(String(error.message || error)));
      await adminPage.goto('/login');
      await adminPage.fill('#login-email', ADMIN_EMAIL_FIXTURE);
      await adminPage.fill('#login-password', ADMIN_PASSWORD_FIXTURE);
      await adminPage.getByRole('button', { name: 'Sign in' }).click();
      await adminPage.waitForURL('**/dashboard');
      await adminPage.getByLabel('Main navigation').waitFor();
      const adminRole = await adminPage.evaluate(() => JSON.parse(localStorage.getItem('kinmap-auth') || '{}')?.state?.user?.role || '');
      const navLabels = await adminPage.getByLabel('Main navigation').getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
      const adminNav = await adminPage.getByRole('link', { name: 'Admin', exact: true }).count();
      await adminPage.getByRole('link', { name: 'Admin', exact: true }).click();
      await adminPage.waitForURL('**/admin');
      // waitForURL can resolve before React swaps the lazy route; wait for the
      // admin heading so the assertion reads the rendered console.
      await adminPage.getByText('Admin Console', { exact: true }).waitFor({ timeout: 15000 });
      const adminOverview = await adminPage.getByText('Overview', { exact: true }).isVisible();
      await adminContext.close();

      const ok = userAdminLink === 0
        && denied
        && adminNav === 1
        && adminOverview
        && created.status === 201
        && Boolean(adminId)
        && errors.length === 0;
      return {
        ok,
        expected: 'normal user is denied and has no Admin link; isolated admin can open the admin area',
        actual: `userLink=${userAdminLink}, denied=${denied}, adminLink=${adminNav}, adminRole=${adminRole}, nav=${brief(navLabels)}, adminOverview=${adminOverview}, fixture=${created.status}, pageErrors=${errors.length}`,
        evidence: `adminFixture=ui-admin-${STAMP}@example.com; password intentionally omitted`,
        fix: 'waitForURL resolved before the lazy /admin route rendered; the test now waits for the Admin Console heading and reads the isolated admin role from browser storage for evidence.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-017',
      };
    });
  });

  test('UI-018 mobile navigation works without horizontal overflow', async ({ browser }) => {
    await emit('UI-018', async () => {
      const { context, page, errors } = await authContext(browser, { viewport: { width: 390, height: 844 } });
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
      const sidebar = page.getByLabel('Main navigation');
      await sidebar.waitFor();
      const sidebarVisible = await sidebar.isVisible();
      await sidebar.getByRole('link', { name: 'My Trees', exact: true }).click();
      await page.waitForURL('**/trees');
      const overflow = await pageOverflow(page);
      await context.close();
      const ok = sidebarVisible && page.url().endsWith('/trees')
        && overflow.scrollWidth <= overflow.innerWidth + 2
        && errors.length === 0;
      return {
        ok,
        expected: 'mobile menu opens, navigates and leaves no horizontal overflow',
        actual: `sidebar=${sidebarVisible}, url=${page.url()}, overflow=${brief(overflow)}, pageErrors=${errors.length}`,
        fix: 'The navigation label is "My Trees", not "Trees"; UI-013 now uses an isolated account so the shared fixture stays in English for this check.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-018',
      };
    });
  });

  test('UI-019 primary controls expose accessible names', async ({ browser }) => {
    await emit('UI-019', async () => {
      const { context, page, errors } = await authContext(browser);
      await page.goto('/dashboard');
      // `load` fires before React hydrates; wait for the shell controls so the
      // accessibility audit cannot inspect an empty document.
      await page.locator('button:visible').first().waitFor({ state: 'visible', timeout: 15000 });
      const audit = await page.evaluate(() => {
        const unnamed = [...document.querySelectorAll('button')].filter((button) => {
          const label = button.getAttribute('aria-label') || button.getAttribute('title') || button.innerText.trim();
          return !label;
        }).map((button) => button.outerHTML.slice(0, 120));
        const unlabeledInputs = [...document.querySelectorAll('input')].filter((input) => {
          if (input.type === 'hidden') return false;
          return !(input.getAttribute('aria-label') || input.labels?.length || input.placeholder || input.getAttribute('title'));
        }).map((input) => input.outerHTML.slice(0, 120));
        return { buttons: document.querySelectorAll('button').length, unnamed, inputs: document.querySelectorAll('input').length, unlabeledInputs };
      });
      await context.close();
      const ok = audit.buttons > 0 && audit.unnamed.length === 0 && audit.unlabeledInputs.length === 0 && errors.length === 0;
      return {
        ok,
        expected: 'every visible button and input has an accessible name',
        actual: `buttons=${audit.buttons}, unnamed=${audit.unnamed.length}, inputs=${audit.inputs}, unlabeledInputs=${audit.unlabeledInputs.length}, pageErrors=${errors.length}`,
        evidence: brief(audit),
      };
    });
  });

  test('UI-020 empty, loading and error states render safely', async ({ browser }) => {
    await emit('UI-020', async () => {
      const fresh = await registerViaUi(browser, { email: `ui-empty-${STAMP}@example.com` });
      const authCtx = await authContext(browser, {
        authJson: fresh.authJson,
        // This check deliberately requests a non-existent tree and asserts the
        // redirect; the resulting 404 network log is not a runtime error.
        allowConsoleErrors: [/Failed to load resource: the server responded with a status of 404/],
      });
      const page = authCtx.page;
      await page.route('**/api/trees', async (route) => {
        // Delay the real response only; the request still reaches the API.
        await new Promise((resolve) => { setTimeout(resolve, 1500); });
        await route.continue();
      });
      await page.goto('/dashboard');
      const loadingSeen = await page.locator('.skeleton').first()
        .waitFor({ state: 'visible', timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      await page.getByText('Your first tree starts here').waitFor();
      const emptySeen = await page.getByText('Your first tree starts here').isVisible();
      // Keep the delayed real route installed until context close; unrouting
      // while a delayed request is still pending makes Playwright report a
      // duplicate "Route is already handled" error.
      await page.goto('/trees/not-a-real-tree-id');
      await page.waitForURL('**/dashboard', { timeout: 15_000 });
      const recovered = page.url().endsWith('/dashboard');
      await authCtx.context.close();
      const ok = loadingSeen && emptySeen && recovered && fresh.errors.length === 0 && authCtx.errors.length === 0;
      return {
        ok,
        expected: 'loading skeleton, real empty state and invalid-tree error redirect all render without page errors',
        actual: `loading=${loadingSeen}, empty=${emptySeen}, errorRedirect=${recovered}, errors=${brief([...fresh.errors, ...authCtx.errors])}`,
        evidence: `isolated account=ui-empty-${STAMP}@example.com`,
        fix: 'The skeleton assertion now waits for the real loading state while the genuine /api/trees response is delayed by 1.5 s. The route stays installed until context close to avoid a duplicate-handler race, and the deliberately requested invalid tree 404 is excluded from the runtime-error budget.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-020',
      };
    });
  });

  test('UI-021 representative buttons all perform real actions', async ({ browser }) => {
    await emit('UI-021', async () => {
      const { tree } = await setupTree('UI021', { family: true });
      const { context, page, errors } = await authContext(browser);
      await page.goto('/dashboard');
      await page.getByRole('button', { name: 'New tree' }).click();
      const createDialog = await page.getByRole('dialog', { name: /New family tree|new tree/i }).isVisible();
      if (createDialog) await page.getByRole('button', { name: 'Cancel', exact: true }).first().click().catch(() => {});
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      const importDialog = await page.getByRole('dialog', { name: 'Import tree' }).isVisible();
      await page.getByRole('dialog', { name: 'Import tree' }).getByRole('button', { name: 'Close', exact: true }).first().click();
      await page.getByRole('link', { name: 'My Trees', exact: true }).click();
      const navigated = page.url().endsWith('/trees');

      await page.goto(`/trees/${tree.id}`);
      await page.getByRole('button', { name: 'Auto Arrange', exact: true }).click();
      await page.getByText('Tree arranged by generation').waitFor({ timeout: 10_000 });
      const arranged = await page.getByText('Tree arranged by generation').isVisible();
      // The canvas overlay and the editor toolbar both expose Zoom In.
      await page.getByRole('button', { name: 'Zoom In', exact: true }).first().click();
      await context.close();
      const ok = createDialog && importDialog && navigated && arranged && errors.length === 0;
      return {
        ok,
        expected: 'create dialog, import dialog, sidebar navigation and editor tools all respond',
        actual: `createDialog=${createDialog}, importDialog=${importDialog}, navigated=${navigated}, arranged=${arranged}, pageErrors=${errors.length}`,
        evidence: `tree=${tree.id}`,
        fix: 'Both the canvas overlay and the toolbar expose Zoom In; the test now scopes to the first control instead of failing strict-mode locator resolution.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test tests/phase-16-ui.spec.js --grep UI-021',
      };
    });
  });

  test('UI-022 two browser sessions observe presence and a live edit', async ({ browser }) => {
    await emit('UI-022', async () => {
      const { tree, ids } = await setupTree('UI022');
      const secondAccount = await registerViaUi(browser, { email: `ui-second-${STAMP}@example.com` });
      const invite = await api(`/invites/tree/${tree.id}`, {
        method: 'POST', token: session.token,
        body: { email: secondAccount.email, role: 'editor' },
      });
      const inviteToken = String(invite.data?.inviteUrl || '').split('/invite/')[1];

      const first = await authContext(browser);
      const second = await authContext(browser, { authJson: secondAccount.authJson });
      const emptyTreeSaves = [];
      for (const [sessionPage, label] of [[first.page, 'owner'], [second.page, 'editor']]) {
        sessionPage.on('request', (request) => {
          if (request.method() !== 'PUT' || !request.url().includes(`/api/trees/${tree.id}`)) return;
          try {
            const body = JSON.parse(request.postData() || '{}');
            if (Array.isArray(body.people) && body.people.length === 0) emptyTreeSaves.push(label);
          } catch { /* non-JSON PUTs are not tree autosaves */ }
        });
      }

      await second.page.goto(`/invite/${inviteToken}`);
      await second.page.getByRole('button', { name: /Accept invitation/ }).click();
      await second.page.waitForURL(`**/trees/${tree.id}`);
      await waitForEditorTree(second.page, `UI022 Root ${STAMP}`);

      await first.page.goto(`/trees/${tree.id}`);
      await waitForEditorTree(first.page, `UI022 Root ${STAMP}`);
      await first.page.getByText('2 online', { exact: false }).first().waitFor({ timeout: 20_000 });
      await second.page.getByText('2 online', { exact: false }).first().waitFor({ timeout: 20_000 });

      // A collaborative refresh must never persist an unhydrated empty state.
      const peopleBeforeEdit = await listPeople(session.token, tree.id);
      const rootStillPresent = peopleBeforeEdit.some((person) => String(person.id) === String(ids.root));

      const personName = `UI022 Live Person ${STAMP}`;
      await addPersonViaUi(first.page, personName);
      await first.page.getByText(personName, { exact: true }).first().waitFor();
      await second.page.getByText(personName, { exact: true }).first().waitFor({ timeout: 25_000 });
      const toastSeen = await second.page.getByText('Tree updated by a collaborator').isVisible().catch(() => false);
      const people = await listPeople(secondAccount.token, tree.id);

      await first.context.close();
      await second.context.close();
      const ok = invite.status === 201
        && rootStillPresent
        && emptyTreeSaves.length === 0
        && people.some((person) => person.originalName === personName)
        && first.errors.length === 0
        && second.errors.length === 0;
      return {
        ok,
        expected: 'two contexts show presence, neither autosaves an empty tree, and the second session observes the first session’s REST commit',
        actual: `invite=${invite.status}, rootStillPresent=${rootStillPresent}, emptyTreeSaves=${brief(emptyTreeSaves)}, secondSawPerson=${people.some((p) => p.originalName === personName)}, collaboratorToast=${toastSeen}, pageErrors=${first.errors.length + second.errors.length}`,
        evidence: `tree=${tree.id}; invite token intentionally omitted`,
        files: ['frontend/tests/phase-16-ui.spec.js', 'frontend/src/hooks/useAutoSave.js', 'frontend/src/pages/TreeEditor.jsx'],
        fix: 'useAutoSave no longer treats the enabled-after-hydration transition as an edit; a collaborative load cannot PUT an empty people array.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test --grep UI-022',
      };
    });
  });

  test('UI-023 password-change form calls the real API', async ({ browser }) => {
    await emit('UI-023', async () => {
      const email = `ui-password-${STAMP}@example.com`;
      const nextPassword = `QaChanged${STAMP}!`;
      const account = await registerViaUi(browser, { email });
      const { context, page, errors } = await authContext(browser, { authJson: account.authJson });
      await page.goto('/settings?tab=security');
      const fields = page.locator('form input[type="password"]');
      await fields.nth(0).fill(PASSWORD);
      await fields.nth(1).fill(nextPassword);
      await fields.nth(2).fill(nextPassword);
      await page.getByRole('button', { name: 'Update password' }).click();
      const changedToast = await page.getByText('Password changed', { exact: true })
        .waitFor({ timeout: 15_000 }).then(() => true).catch(() => false);
      const cleared = await fields.nth(0).inputValue() === '';
      await context.close();

      const oldLogin = await api('/auth/login', {
        method: 'POST', body: { email, password: PASSWORD },
      });
      const newLogin = await api('/auth/login', {
        method: 'POST', body: { email, password: nextPassword },
      });
      const currentSession = await api('/auth/me', { token: account.token });
      const ok = changedToast && cleared && oldLogin.status === 401
        && newLogin.status === 200 && currentSession.status === 200
        && errors.length === 0;
      return {
        ok,
        expected: 'UI form calls POST /auth/password, shows real success, clears inputs, invalidates the old password and keeps the current session',
        actual: `toast=${changedToast}, cleared=${cleared}, oldLogin=${oldLogin.status}, newLogin=${newLogin.status}, currentSession=${currentSession.status}, pageErrors=${errors.length}`,
        evidence: `isolated account=${email}`,
        files: ['frontend/src/pages/Settings.jsx', 'backend/routes/auth.js', 'backend/controllers/authController.js'],
        fix: 'Settings submitted PUT to a POST-only endpoint and hid 404/405 as an informational message; it now posts to the real endpoint and surfaces errors honestly.',
        retest: 'node frontend/node_modules/@playwright/test/cli.js test --grep UI-023',
      };
    });
  });
});
