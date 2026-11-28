/**
 * Phase 07 QA — dictionary seeding, approval workflow and live analysis override.
 *
 * Admin endpoints use only ADMIN_EMAIL / ADMIN_PASSWORD from the environment.
 * All dictionary rows and analysis results are read from the running API/Neon.
 */
import { createRequire } from 'node:module';
import {
  api, registerUser, loginUser, createTree, deleteTree, addFamily,
  pgOne, pgAll, pgCount, check, info, finish, close, wait,
  unique, STAMP, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

const require = createRequire(import.meta.url);
const { KEYS } = require('../../backend/utils/kinshipDictionary.js');
const dictionaryController = require('../../backend/controllers/dictionaryController.js');
const neon = require('../../backend/db/neon.js');

const idOf = (value) => String(value?.id || value?._id || value?.personId || '');
const findTerm = (terms, key) => (terms || []).find(
  (term) => String(term.key).toLowerCase() === String(key).toLowerCase()
);
const termKeys = (terms) => (terms || []).map((term) => String(term.key).toLowerCase());

async function publicDictionary() {
  const result = await api('/public/dictionary');
  if (result.status !== 200) throw new Error(`public dictionary failed: ${result.status}`);
  return result.data?.terms || [];
}

async function main() {
  const startedAt = new Date();
  const account = await registerUser('qa07-languages');
  const admin = await loginUser(ADMIN_EMAIL, ADMIN_PASSWORD);
  const token = account.token;
  const adminToken = admin.token;
  const adminUserId = idOf(admin.user);
  const tree = await createTree(token, `QA07 Languages ${STAMP}`);
  const treeId = idOf(tree);

  const adminApi = (path, options = {}) => api(path, { ...options, token: adminToken });
  const customKey = `qa07_custom_${STAMP}`.toLowerCase();
  const missingKey = 'grandson';
  let createdTermId = null;
  let fatherTermId = null;
  let fatherOriginal = null;
  let ensureSeededCalled = false;

  const overrideTamil = `QA_OVERRIDE_அப்பா_${STAMP}`;
  const overrideTanglish = `QAOverrideAppa${STAMP}`;

  info('QA07 scope', `account=${account.email} tree=${treeId} admin=${ADMIN_EMAIL}`);
  info('Dictionary KEYS', String(KEYS.length));

  try {
    // --- LANG-001: seeded keys are served in all three languages ----------
    const initialTerms = await publicDictionary();
    const missingInitial = KEYS.filter((key) => !findTerm(initialTerms, key));
    const emptyLanguage = initialTerms
      .filter((term) => !String(term.english || '').trim() || !String(term.tamil || '').trim() || !String(term.tanglish || '').trim())
      .map((term) => term.key);
    check('LANG-001', 'Dictionary API serves seeded keys in all languages', (
      initialTerms.length > 0 && missingInitial.length === 0 && emptyLanguage.length === 0
    ), {
      expected: 'every code KEYS entry present with non-empty english/tamil/tanglish',
      actual: `terms=${initialTerms.length}; missing=[${missingInitial.join(',')}]; empty=[${emptyLanguage.join(',')}]`,
      evidence: JSON.stringify({
        servedKeys: termKeys(initialTerms),
        sample: initialTerms.slice(0, 4).map((term) => ({
          key: term.key, english: term.english, tamil: term.tamil, tanglish: term.tanglish,
        })),
      }),
    });

    // --- LANG-002: required Tamil/Tanglish terminology --------------------
    const requiredTerms = {
      father: 'Appa',
      mother: 'Amma',
      son: 'Magan',
      daughter: 'Magal',
      elderBrother: 'annan',
      youngerBrother: 'thambi',
      elderSister: 'akka',
      youngerSister: 'thangai',
      fathersElderBrother: 'Periyappa',
      fathersYoungerBrother: 'Chithappa',
      fathersSister: 'Athai',
      mothersBrother: 'Mama',
      paternalGrandfather: 'Thatha',
      maternalGrandfather: 'Thatha',
      paternalGrandmother: 'Paati',
      maternalGrandmother: 'Paati',
    };
    const missingRequired = [];
    const requiredEvidence = [];
    for (const [key, tanglishHint] of Object.entries(requiredTerms)) {
      const term = findTerm(initialTerms, key);
      const ok = Boolean(term && String(term.tamil || '').trim() && String(term.tanglish || '').trim()
        && String(term.tanglish).toLowerCase().includes(tanglishHint.toLowerCase()));
      if (!ok) missingRequired.push(key);
      requiredEvidence.push({ key, tanglishHint, tamil: term?.tamil || null, tanglish: term?.tanglish || null });
    }
    check('LANG-002', 'Required Tamil/Tanglish terms are present', missingRequired.length === 0, {
      expected: 'Father, Mother, Son, Daughter, elder/younger siblings, Periyappa, Chithappa, Athai, Mama, Thatha, Paati with non-empty translations',
      actual: missingRequired.length ? `missing/incorrect: ${missingRequired.join(',')}` : 'all required terms present',
      evidence: JSON.stringify(requiredEvidence),
    });

    // --- LANG-003: admin-created term stays pending, not public ----------
    const create = await adminApi('/admin/dictionary', {
      method: 'POST',
      body: {
        key: customKey,
        english: 'QA Custom Relationship',
        tamil: 'கா உறவு',
        tanglish: 'QA Uravu',
      },
    });
    createdTermId = idOf(create.data?.term);
    const pendingTerms = (await adminApi('/admin/dictionary/pending')).data?.terms || [];
    const publicAfterCreate = await publicDictionary();
    check('LANG-003', 'Admin-created term is pending and hidden publicly', (
      create.status === 201 && create.data?.term?.approved === false
      && Boolean(createdTermId) && termKeys(pendingTerms).includes(customKey)
      && !termKeys(publicAfterCreate).includes(customKey)
    ), {
      expected: 'HTTP 201 approved:false; present in /admin/dictionary/pending; absent from /public/dictionary',
      actual: `HTTP ${create.status}; approved=${create.data?.term?.approved}; pending=${termKeys(pendingTerms).includes(customKey)}; public=${termKeys(publicAfterCreate).includes(customKey)}`,
      evidence: JSON.stringify({ customKey, createdTermId, pendingKeys: termKeys(pendingTerms) }),
    });

    // --- LANG-004: approval publishes the term and overrides analysis ----
    const allTerms = (await adminApi('/admin/dictionary')).data?.terms || [];
    const fatherRow = findTerm(allTerms, 'father');
    fatherTermId = idOf(fatherRow);
    if (!fatherTermId) throw new Error('seeded father dictionary row not found via admin API');
    fatherOriginal = {
      english: fatherRow.english,
      tamil: fatherRow.tamil,
      tanglish: fatherRow.tanglish,
      alternatives: fatherRow.alternatives || [],
      region: fatherRow.region || '',
      genderRequirement: fatherRow.genderRequirement || '',
      ageRequirement: fatherRow.ageRequirement || '',
    };

    const hideOverride = await adminApi(`/admin/dictionary/${fatherTermId}`, {
      method: 'PUT',
      body: { tamil: overrideTamil, tanglish: overrideTanglish, approved: false },
    });
    const publicWhilePending = await publicDictionary();
    const approve = await adminApi(`/admin/dictionary/${fatherTermId}/approve`, { method: 'POST' });
    const publicAfterApprove = await publicDictionary();
    const publishedFather = findTerm(publicAfterApprove, 'father');

    const analysisRoot = await addFamily(token,{
      treeId,
      relation: 'root',
      rootPerson: { originalName: unique('QA07 Analysis Child'), gender: 'male' },
    });
    const analysisFather = await addFamily(token,{
      treeId,
      relation: 'father',
      subjectId: idOf(analysisRoot.data?.person),
      person: { newPerson: { originalName: unique('QA07 Analysis Father'), gender: 'male' } },
    });
    const analysis = await api(
      `/relationships/find?personA=${encodeURIComponent(idOf(analysisRoot.data?.person))}`
      + `&personB=${encodeURIComponent(idOf(analysisFather.data?.person))}`
      + `&treeId=${encodeURIComponent(treeId)}`,
      { token }
    );
    const analysisTerm = analysis.data?.result?.primary?.terminology || {};

    check('LANG-004', 'Approved term is public and overrides analysis terminology', (
      hideOverride.status === 200 && approve.status === 200
      && !termKeys(publicWhilePending).includes('father')
      && publishedFather?.tamil === overrideTamil && publishedFather?.tanglish === overrideTanglish
      && analysis.status === 200 && analysisTerm.key === 'father'
      && analysisTerm.tamil === overrideTamil && analysisTerm.tanglish === overrideTanglish
    ), {
      expected: 'pending override hidden; after approve public + analysis use the approved Tamil/Tanglish',
      actual: `hide=${hideOverride.status} approve=${approve.status}; publicFather=${publishedFather?.tamil || 'missing'}; analysis=${analysisTerm.key}/${analysisTerm.tamil}/${analysisTerm.tanglish}`,
      evidence: JSON.stringify({
        fatherTermId, overrideTamil, overrideTanglish,
        analysisPersonA: idOf(analysisRoot.data?.person),
        analysisPersonB: idOf(analysisFather.data?.person),
        analysisTerm,
      }),
    });

    // --- LANG-005: rejection removes the pending term ---------------------
    const reject = await adminApi(`/admin/dictionary/${createdTermId}/reject`, { method: 'POST' });
    const pendingAfterReject = (await adminApi('/admin/dictionary/pending')).data?.terms || [];
    const publicAfterReject = await publicDictionary();
    check('LANG-005', 'Rejected term leaves the pending queue', (
      reject.status === 200 && !termKeys(pendingAfterReject).includes(customKey)
      && !termKeys(publicAfterReject).includes(customKey)
    ), {
      expected: 'HTTP 200; rejected key absent from pending and public dictionaries',
      actual: `HTTP ${reject.status}; pending=${termKeys(pendingAfterReject).includes(customKey)}; public=${termKeys(publicAfterReject).includes(customKey)}`,
      evidence: JSON.stringify({ customKey, createdTermId, message: reject.data?.message || null }),
    });

    // --- LANG-006: ensureSeeded backfills without clobbering overrides ----
    const missingIsCodeKey = KEYS.includes(missingKey);
    const deletion = await pgOne('DELETE FROM language_terms WHERE lower(key) = $1 RETURNING id', [missingKey]);
    const publicWithoutKey = await publicDictionary();
    await dictionaryController.ensureSeeded();
    ensureSeededCalled = true;
    const restoredRow = await pgOne(
      'SELECT id, english, tamil, tanglish, approved FROM language_terms WHERE lower(key) = $1',
      [missingKey]
    );
    const overrideRow = await pgOne(
      'SELECT tamil, tanglish, approved FROM language_terms WHERE lower(key) = $1',
      ['father']
    );
    check('LANG-006', 'Seed backfill restores missing keys, preserves approved edit', (
      missingIsCodeKey && Boolean(deletion?.id)
      && !termKeys(publicWithoutKey).includes(missingKey)
      && Boolean(restoredRow?.id) && restoredRow.approved === true
      && Boolean(restoredRow.tamil && restoredRow.tanglish)
      && overrideRow?.tamil === overrideTamil && overrideRow?.tanglish === overrideTanglish
      && overrideRow?.approved === true
    ), {
      expected: `${missingKey} reinserted from code while approved father override remains untouched`,
      actual: `deleted=${Boolean(deletion?.id)}; restored=${Boolean(restoredRow?.id)}; restoredApproved=${restoredRow?.approved}; fatherOverride=${overrideRow?.tamil === overrideTamil}`,
      evidence: JSON.stringify({
        missingKey,
        deletedId: deletion?.id ? String(deletion.id) : null,
        restored: restoredRow ? {
          id: String(restoredRow.id), tamil: restoredRow.tamil, tanglish: restoredRow.tanglish, approved: restoredRow.approved,
        } : null,
        overrideRow,
      }),
    });

    // --- LANG-007: create/approve/reject activity rows exist -------------
    await wait(300);
    const auditRows = await pgAll(
      `SELECT id, action, user_id, details, created_at FROM activity_logs
        WHERE created_at >= $1 AND action = ANY($2::text[]) ORDER BY created_at ASC`,
      [startedAt.toISOString(), ['dictionary.created', 'dictionary.approved', 'dictionary.rejected']]
    );
    const hasAction = (action) => auditRows.some((row) => row.action === action && String(row.user_id) === adminUserId);
    const createAudit = auditRows.find((row) => (
      row.action === 'dictionary.created' && String(row.user_id) === adminUserId && row.details?.key === customKey
    ));
    check('LANG-007', 'Dictionary create/approve/reject actions are audited', (
      Boolean(createAudit) && hasAction('dictionary.approved') && hasAction('dictionary.rejected')
    ), {
      expected: 'activity_logs rows for dictionary.created (with key), dictionary.approved, dictionary.rejected by admin user',
      actual: `create=${Boolean(createAudit)} approve=${hasAction('dictionary.approved')} reject=${hasAction('dictionary.rejected')}; rows=${auditRows.length}`,
      evidence: JSON.stringify(auditRows.map((row) => ({
        id: String(row.id), action: row.action, userId: row.user_id, details: row.details,
      }))),
    });

    // --- LANG-008: seeded row count covers all code keys -----------------
    const termCount = await pgCount('SELECT COUNT(*)::int AS n FROM language_terms');
    check('LANG-008', 'language_terms contains at least every code key', termCount >= KEYS.length, {
      expected: `row count >= ${KEYS.length} code KEYS`,
      actual: `language_terms rows=${termCount}`,
      evidence: JSON.stringify({ termCount, codeKeyCount: KEYS.length }),
    });
  } finally {
    if (adminToken && fatherTermId && fatherOriginal) {
      await adminApi(`/admin/dictionary/${fatherTermId}`, {
        method: 'PUT',
        body: { ...fatherOriginal, approved: true },
      }).catch(() => {});
    }
    if (adminToken && createdTermId) {
      await adminApi(`/admin/dictionary/${createdTermId}`, { method: 'DELETE' }).catch(() => {});
    }
    if (!ensureSeededCalled) {
      await dictionaryController.ensureSeeded().catch(() => {});
    }
    if (treeId) await deleteTree(token, treeId).catch(() => {});
    await neon.close().catch(() => {});
    await close();
  }
}

main()
  .catch((error) => {
    console.error(`PHASE07_FAILED ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    finish('phase-07-languages');
  });
