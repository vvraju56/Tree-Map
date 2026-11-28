/**
 * Phase 06 QA — live relationship engine checks.
 *
 * All terminology, lineage, color and caveat assertions are made against
 * GET /api/relationships/find on a freshly created live tree.
 */
import {
  api, registerUser, createTree, deleteTree, addMember, addFamily,
  listRelationships, check, info, finish, close, unique, STAMP,
} from './lib.mjs';

const idOf = (value) => String(value?.id || value?._id || value?.personId || '');
const typeOf = (rel) => String(rel?.relationshipType || '').toLowerCase();
const newSpec = (label, gender) => ({
  newPerson: { originalName: unique(`QA06 ${label}`), gender },
});

async function rootMember(token, treeId, label, gender = 'other', birthOrder) {
  const result = await addFamily(token,{
    treeId,
    relation: 'root',
    rootPerson: {
      originalName: unique(`QA06 ${label}`),
      gender,
      ...(birthOrder === undefined ? {} : { birthOrder }),
    },
  });
  if (result.status !== 201) {
    throw new Error(`root member creation failed: ${result.status} ${JSON.stringify(result.data)}`);
  }
  return idOf(result.data.person);
}

async function member(token, treeId, label, gender) {
  const result = await addMember(token, treeId, {
    originalName: unique(`QA06 ${label}`),
    ...(gender === undefined ? {} : { gender }),
  });
  return idOf(result);
}

async function analyze(token, treeId, personA, personB) {
  const result = await api(
    `/relationships/find?personA=${encodeURIComponent(personA)}&personB=${encodeURIComponent(personB)}&treeId=${encodeURIComponent(treeId)}`,
    { token }
  );
  if (result.status !== 200) {
    throw new Error(`analysis failed: ${result.status} ${JSON.stringify(result.data)}`);
  }
  return result.data?.result || {};
}

async function addDirect(token, treeId, source, target, extra) {
  return api('/relationships', {
    method: 'POST',
    token,
    body: { treeId, source, target, ...extra },
  });
}

async function main() {
  const account = await registerUser('qa06-engine');
  const token = account.token;
  const tree = await createTree(token, `QA06 Engine ${STAMP}`);
  const treeId = idOf(tree);

  info('QA06 scope', `account=${account.email} tree=${treeId}`);

  try {
    // --- shared live fixture ------------------------------------------------
    const rootId = await rootMember(token, treeId, 'Proband', 'male', 1);
    const fatherRes = await addFamily(token,{
      treeId, relation: 'father', subjectId: rootId, person: newSpec('Father', 'male'),
    });
    const motherRes = await addFamily(token,{
      treeId, relation: 'mother', subjectId: rootId, person: newSpec('Mother', 'female'),
    });
    const fatherId = idOf(fatherRes.data?.person);
    const motherId = idOf(motherRes.data?.person);
    if (!fatherId || !motherId) throw new Error('father/mother fixture was not created');

    const sonRes = await addFamily(token,{
      treeId,
      relation: 'son',
      subjectId: rootId,
      person: newSpec('Son', 'male'),
      anchors: [null, { role: 'parent', side: 'mother', spec: { personId: motherId } }],
    });
    const sonId = idOf(sonRes.data?.person);
    // The add-family child flow records the parent on the subject; add the
    // authoritative father->child edge explicitly so direction is one hop both ways.
    const directFatherSon = await addDirect(token, treeId, fatherId, sonId, {
      relationType: 'father',
      parentRole: 'father',
      lineage: 'paternal',
      kind: 'blood',
    });

    const grandfatherCases = [
      { label: 'Paternal Grandfather', relation: 'grandfather', side: 'father', gender: 'male' },
      { label: 'Paternal Grandmother', relation: 'grandmother', side: 'father', gender: 'female' },
      { label: 'Maternal Grandfather', relation: 'grandfather', side: 'mother', gender: 'male' },
      { label: 'Maternal Grandmother', relation: 'grandmother', side: 'mother', gender: 'female' },
    ];
    const grandparentIds = {};
    for (const item of grandfatherCases) {
      const res = await addFamily(token,{
        treeId,
        relation: item.relation,
        relationSide: item.side,
        subjectId: rootId,
        intermediate: { recorded: true },
        person: newSpec(item.label, item.gender),
      });
      grandparentIds[item.label] = idOf(res.data?.person);
    }

    const uncleCases = [
      { label: 'Fathers Elder Brother', relation: 'fathersElderBrother', side: 'father', gender: 'male', age: 'elder' },
      { label: 'Fathers Younger Brother', relation: 'fathersYoungerBrother', side: 'father', gender: 'male', age: 'younger' },
      { label: 'Mothers Brother', relation: 'mothersBrother', side: 'mother', gender: 'male' },
      { label: 'Fathers Sister', relation: 'fathersSister', side: 'father', gender: 'female' },
    ];
    const uncleIds = {};
    for (const item of uncleCases) {
      // Isolate each fixture so no shorter mixed route can win the BFS.
      const subjectId = await rootMember(token, treeId, `${item.label} Subject`);
      const parentRes = await addFamily(token,{
        treeId,
        relation: item.side,
        subjectId,
        person: newSpec(`${item.label} Parent`, item.side === 'father' ? 'male' : 'female'),
      });
      const res = await addFamily(token,{
        treeId,
        relation: item.relation,
        subjectId,
        ...(item.age ? { relationAge: item.age } : {}),
        anchors: [{ role: 'parent', side: item.side, spec: { personId: idOf(parentRes.data?.person) } }],
        person: newSpec(item.label, item.gender),
      });
      uncleIds[item.relation] = { subjectId, uncleId: idOf(res.data?.person) };
    }

    const elderBrotherRes = await addFamily(token,{
      treeId,
      relation: 'brother',
      subjectId: rootId,
      relationAge: 'elder',
      anchors: [{ role: 'parent', side: 'father', spec: { personId: fatherId } }],
      person: newSpec('Elder Brother', 'male'),
    });
    const sisterProbandId = await rootMember(token, treeId, 'Sister Direction Proband', 'female', 1);
    const elderSisterRes = await addFamily(token,{
      treeId,
      relation: 'sister',
      subjectId: sisterProbandId,
      relationAge: 'elder',
      anchors: [{ role: 'parent', side: 'father', spec: newSpec('Elder Sister Parent', 'male') }],
      person: newSpec('Elder Sister', 'female'),
    });
    const elderBrotherId = idOf(elderBrotherRes.data?.person);
    const elderSisterId = idOf(elderSisterRes.data?.person);

    const bothParentsSiblingRes = await addFamily(token,{
      treeId,
      relation: 'brother',
      subjectId: rootId,
      anchors: [
        { role: 'parent', side: 'father', spec: { personId: fatherId } },
        { role: 'parent', side: 'mother', spec: { personId: motherId } },
      ],
      person: newSpec('Sibling With Both Parents', 'male'),
    });
    const bothParentsSiblingId = idOf(bothParentsSiblingRes.data?.person);

    const wifeRes = await addFamily(token,{
      treeId, relation: 'wife', subjectId: rootId, person: newSpec('Wife', 'female'),
    });
    const wifeId = idOf(wifeRes.data?.person);
    const wifeBrotherRes = await addFamily(token,{
      treeId,
      relation: 'brother',
      subjectId: wifeId,
      person: newSpec('Wifes Brother', 'male'),
    });
    const wifeBrotherId = idOf(wifeBrotherRes.data?.person);

    const wifeFatherRes = await addFamily(token,{
      treeId, relation: 'father', subjectId: wifeId, person: newSpec('Wifes Father', 'male'),
    });
    const wifeMotherRes = await addFamily(token,{
      treeId, relation: 'mother', subjectId: wifeId, person: newSpec('Wifes Mother', 'female'),
    });
    const sharedSiblingRes = await addFamily(token,{
      treeId,
      relation: 'brother',
      subjectId: wifeId,
      anchors: [
        { role: 'parent', side: 'father', spec: { personId: idOf(wifeFatherRes.data?.person) } },
        { role: 'parent', side: 'mother', spec: { personId: idOf(wifeMotherRes.data?.person) } },
      ],
      person: newSpec('Shared Route Brother In Law', 'male'),
    });
    const sharedSiblingId = idOf(sharedSiblingRes.data?.person);

    // --- ENGINE-001: direct parent/child terminology is directional --------
    const downResult = await analyze(token, treeId, fatherId, sonId);
    const upResult = await analyze(token, treeId, sonId, fatherId);
    const downTerm = downResult.primary?.terminology || {};
    const upTerm = upResult.primary?.terminology || {};
    check('ENGINE-001', 'Father/child terminology is directional', (
      downTerm.key === 'son' && downTerm.english === 'Son'
      && upTerm.key === 'father' && upTerm.english === 'Father'
      && downResult.primary?.steps === 1 && upResult.primary?.steps === 1
    ), {
      expected: 'father→child = Son, child→father = Father, both one hop',
      actual: `down=${downTerm.key}/${downTerm.english}/${downResult.primary?.steps} up=${upTerm.key}/${upTerm.english}/${upResult.primary?.steps}`,
      evidence: JSON.stringify({
        fatherId, sonId,
        directEdge: {
          status: directFatherSon.status,
          message: directFatherSon.data?.message || null,
          relationship: directFatherSon.data?.relationship || null,
        },
        downPath: downResult.primary?.path, upPath: upResult.primary?.path,
        downEdges: downResult.primary?.edges,
        upEdges: upResult.primary?.edges,
      }),
    });

    // --- ENGINE-002: paternal vs maternal grandparent keys and colors ------
    const paternalGrandResult = await analyze(token, treeId, rootId, grandparentIds['Paternal Grandfather']);
    const maternalGrandResult = await analyze(token, treeId, rootId, grandparentIds['Maternal Grandmother']);
    const paternalTerm = paternalGrandResult.primary?.terminology || {};
    const maternalTerm = maternalGrandResult.primary?.terminology || {};
    check('ENGINE-002', 'Paternal/maternal grandparent keys, Tamil and colors', (
      paternalTerm.key === 'paternalGrandfather' && paternalTerm.tamil === 'தாத்தா'
      && paternalTerm.tanglish === 'Thatha' && paternalGrandResult.primary?.color === '#EF4444'
      && maternalTerm.key === 'maternalGrandmother' && maternalTerm.tamil === 'பாட்டி'
      && maternalTerm.tanglish === 'Paati' && maternalGrandResult.primary?.color === '#3B82F6'
    ), {
      expected: 'paternalGrandfather/Thatha/#EF4444 and maternalGrandmother/Paati/#3B82F6',
      actual: `paternal=${paternalTerm.key}/${paternalTerm.tamil}/${paternalTerm.tanglish}/${paternalGrandResult.primary?.color}; maternal=${maternalTerm.key}/${maternalTerm.tamil}/${maternalTerm.tanglish}/${maternalGrandResult.primary?.color}`,
      evidence: JSON.stringify({
        paternalId: grandparentIds['Paternal Grandfather'],
        maternalId: grandparentIds['Maternal Grandmother'],
        paternalSteps: paternalGrandResult.primary?.steps,
        maternalSteps: maternalGrandResult.primary?.steps,
      }),
    });

    // --- ENGINE-003: extended uncle/aunt terminology -----------------------
    const extendedExpectations = [
      { key: 'fathersElderBrother', tamil: 'பெரியப்பா', tanglish: 'Periyappa', lineage: 'paternal', color: '#EF4444' },
      { key: 'fathersYoungerBrother', tamil: 'சித்தப்பா', tanglish: 'Chithappa', lineage: 'paternal', color: '#EF4444' },
      { key: 'mothersBrother', tamil: 'மாமா', tanglish: 'Mama', lineage: 'maternal', color: '#3B82F6' },
      { key: 'fathersSister', tamil: 'அத்தை', tanglish: 'Athai', lineage: 'paternal', color: '#EF4444' },
    ];
    const extendedEvidence = [];
    let extendedOk = true;
    for (const expected of extendedExpectations) {
      const result = await analyze(token, treeId, uncleIds[expected.key].subjectId, uncleIds[expected.key].uncleId);
      const term = result.primary?.terminology || {};
      const passed = term.key === expected.key && term.tamil === expected.tamil
        && term.tanglish === expected.tanglish
        && result.primary?.lineage === expected.lineage && result.primary?.color === expected.color;
      extendedOk = extendedOk && Boolean(passed);
      extendedEvidence.push({
        key: expected.key,
        actualKey: term.key,
        tamil: term.tamil,
        tanglish: term.tanglish,
        lineage: result.primary?.lineage,
        color: result.primary?.color,
      });
    }
    check('ENGINE-003', 'Extended uncle/aunt terms resolve with lineage', extendedOk, {
      expected: 'fathersElderBrother, fathersYoungerBrother, mothersBrother, fathersSister with exact Tamil/Tanglish and colors',
      actual: extendedEvidence.map((item) => `${item.key}=${item.actualKey}/${item.lineage}/${item.color}`).join('; '),
      evidence: JSON.stringify(extendedEvidence),
    });

    // --- ENGINE-004: elder/younger flips with direction --------------------
    const elderBrotherDown = await analyze(token, treeId, rootId, elderBrotherId);
    const elderBrotherUp = await analyze(token, treeId, elderBrotherId, rootId);
    const elderSisterDown = await analyze(token, treeId, sisterProbandId, elderSisterId);
    const elderSisterUp = await analyze(token, treeId, elderSisterId, sisterProbandId);
    check('ENGINE-004', 'Elder/younger direction flips correctly', (
      elderBrotherDown.primary?.terminology?.key === 'elderBrother'
      && elderBrotherUp.primary?.terminology?.key === 'youngerBrother'
      && elderSisterDown.primary?.terminology?.key === 'elderSister'
      && elderSisterUp.primary?.terminology?.key === 'youngerSister'
    ), {
      expected: 'proband→elder = Elder Brother/Sister; elder→proband = Younger Brother/Sister',
      actual: `brother down=${elderBrotherDown.primary?.terminology?.key} up=${elderBrotherUp.primary?.terminology?.key}; sister down=${elderSisterDown.primary?.terminology?.key} up=${elderSisterUp.primary?.terminology?.key}`,
      evidence: JSON.stringify({
        elderBrotherId, elderSisterId,
        brotherProbandId: rootId,
        sisterProbandId,
        probandBirthOrder: 1,
        downRoutes: [elderBrotherDown.primary?.terminology, elderSisterDown.primary?.terminology],
        upRoutes: [elderBrotherUp.primary?.terminology, elderSisterUp.primary?.terminology],
      }),
    });

    // --- ENGINE-005: both paternal and maternal routes survive -------------
    const bothRoutes = await analyze(token, treeId, rootId, bothParentsSiblingId);
    const routeLineages = (bothRoutes.allRoutes || []).map((route) => route.lineage);
    check('ENGINE-005', 'Paternal and maternal routes are both retained', (
      bothRoutes.found === true
      && bothRoutes.primary?.lineage === 'paternal'
      && Boolean(bothRoutes.paternal) && Boolean(bothRoutes.maternal)
      && routeLineages.includes('paternal') && routeLineages.includes('maternal')
    ), {
      expected: 'primary paternal; allRoutes contains paternal and maternal routes for a shared-parent sibling',
      actual: `primary=${bothRoutes.primary?.lineage}; paternal=${Boolean(bothRoutes.paternal)}; maternal=${Boolean(bothRoutes.maternal)}; lineages=[${routeLineages.join(',')}]`,
      evidence: JSON.stringify({
        siblingId: bothParentsSiblingId,
        routes: (bothRoutes.allRoutes || []).map((route) => ({
          id: route.id, lineage: route.lineage, steps: route.steps, path: route.path,
        })),
      }),
    });

    // --- ENGINE-006: honest no-connection result --------------------------
    const isolatedId = await member(token, treeId, 'Unconnected Person');
    const noConnection = await analyze(token, treeId, rootId, isolatedId);
    check('ENGINE-006', 'No connection returns exact honest message', (
      noConnection.found === false
      && noConnection.message === 'No known family connection found.'
      && noConnection.primary === null
    ), {
      expected: "found:false, primary:null, message 'No known family connection found.'",
      actual: `found=${noConnection.found}; message=${noConnection.message}; primary=${noConnection.primary}`,
      evidence: JSON.stringify({ rootId, isolatedId }),
    });

    // --- ENGINE-007: no gender guessed from ambiguous names ---------------
    const neutralSubjectId = await rootMember(token, treeId, 'Neutral Subject', null);
    const ambiguousId = await member(token, treeId, 'Alex Taylor');
    const neutralEdge = await addDirect(token, treeId, neutralSubjectId, ambiguousId, {
      relationType: 'sibling',
    });
    const ambiguousResult = await analyze(token, treeId, neutralSubjectId, ambiguousId);
    const ambiguousTerm = ambiguousResult.primary?.terminology || {};
    const genderedKeys = ['brother', 'sister', 'elderBrother', 'youngerBrother', 'elderSister', 'youngerSister', 'son', 'daughter'];
    check('ENGINE-007', 'Ambiguous gender is not guessed from name', (
      neutralEdge.status === 201
      && ambiguousTerm.key === 'sibling'
      && ambiguousTerm.uncertain === true
      && !genderedKeys.includes(ambiguousTerm.key)
      && (ambiguousResult.primary?.caveats || []).some((caveat) => /unknown|neutral|verify/i.test(caveat))
    ), {
      expected: 'neutral sibling key, uncertain=true, caveat about unknown age/gender instead of a confident gendered title',
      actual: `key=${ambiguousTerm.key}; english=${ambiguousTerm.english}; uncertain=${ambiguousTerm.uncertain}; caveats=[${(ambiguousResult.primary?.caveats || []).join('; ')}]`,
      evidence: JSON.stringify({
        neutralSubjectId, ambiguousId, edgeStatus: neutralEdge.status,
        terminology: ambiguousTerm, caveats: ambiguousResult.primary?.caveats,
      }),
    });

    // --- ENGINE-008: in-law route from stored marriage + sibling edges -----
    const inLawResult = await analyze(token, treeId, rootId, wifeBrotherId);
    const inLawTerm = inLawResult.primary?.terminology || {};
    check('ENGINE-008', 'In-law terminology from marriage + sibling edges', (
      inLawTerm.key === 'wifesBrother'
      && inLawTerm.tamil === 'மச்சான்'
      && inLawTerm.tanglish === 'Machan'
      && inLawResult.primary?.steps === 2
    ), {
      expected: 'wife→wife’s brother resolves as wifesBrother/Machan from two stored edges',
      actual: `key=${inLawTerm.key}; tamil=${inLawTerm.tamil}; tanglish=${inLawTerm.tanglish}; steps=${inLawResult.primary?.steps}`,
      evidence: JSON.stringify({
        rootId, wifeId, wifeBrotherId,
        path: inLawResult.primary?.path,
        edgeTypes: inLawResult.primary?.edges?.map((edge) => edge.relationshipType),
      }),
    });

    // --- ENGINE-009: adoption/step links are caveated, not blood claims ---
    const adoptedId = await member(token, treeId, 'Adopted Person');
    const adoptionEdge = await addDirect(token, treeId, rootId, adoptedId, {
      relationType: 'parent',
      parentRole: 'father',
      lineage: 'paternal',
      kind: 'adoption',
    });
    const adoptionResult = await analyze(token, treeId, rootId, adoptedId);
    const adoptionCaveats = adoptionResult.primary?.caveats || [];
    check('ENGINE-009', 'Adoption edge carries caveat and reduced confidence', (
      adoptionEdge.status === 201
      && adoptionCaveats.some((caveat) => /adoption/i.test(caveat))
      && ['medium', 'low'].includes(adoptionResult.primary?.confidence)
      && adoptionResult.primary?.confidence !== 'high'
    ), {
      expected: 'caveat mentioning adoption and confidence medium/low (never a high-confidence blood claim)',
      actual: `HTTP ${adoptionEdge.status}; confidence=${adoptionResult.primary?.confidence}; caveats=[${adoptionCaveats.join('; ')}]`,
      evidence: JSON.stringify({ adoptedId, caveats: adoptionCaveats, confidence: adoptionResult.primary?.confidence }),
    });

    // --- ENGINE-010: exact route colors -----------------------------------
    const maternalDirectResult = await analyze(token, treeId, rootId, motherId);
    const neutralResult = await analyze(token, treeId, rootId, wifeBrotherId);
    check('ENGINE-010', 'Route colors are exactly red/blue/purple', (
      downResult.primary?.color === '#EF4444'
      && maternalDirectResult.primary?.color === '#3B82F6'
      && neutralResult.primary?.color === '#A78BFA'
      && downResult.primary?.lineage === 'paternal'
      && maternalDirectResult.primary?.lineage === 'maternal'
      && neutralResult.primary?.lineage === 'unclassified'
    ), {
      expected: 'paternal #EF4444, maternal #3B82F6, unclassified #A78BFA',
      actual: `paternal=${downResult.primary?.color}/${downResult.primary?.lineage}; maternal=${maternalDirectResult.primary?.color}/${maternalDirectResult.primary?.lineage}; neutral=${neutralResult.primary?.color}/${neutralResult.primary?.lineage}`,
      evidence: JSON.stringify({
        paternal: { id: fatherId, color: downResult.primary?.color },
        maternal: { id: motherId, color: maternalDirectResult.primary?.color },
        neutral: { id: wifeBrotherId, color: neutralResult.primary?.color },
      }),
    });

    // --- ENGINE-011: title comes from the step chain, not path length -----
    const chainRootId = await rootMember(token, treeId, 'Long Route Proband', 'male');
    const chainFatherId = await rootMember(token, treeId, 'Long Route Father', 'male');
    await addFamily(token,{
      treeId, relation: 'father', subjectId: chainRootId,
      person: { personId: chainFatherId },
    });
    const chainGrandfatherId = await member(token, treeId, 'Long Route Grandfather', 'male');
    await addDirect(token, treeId, chainGrandfatherId, chainFatherId, {
      relationType: 'father',
      parentRole: 'father',
      lineage: 'paternal',
      kind: 'blood',
    });
    const chainUncleRes = await addFamily(token,{
      treeId,
      relation: 'son',
      subjectId: chainGrandfatherId,
      person: newSpec('Long Route Uncle', 'male'),
      anchors: [null, null],
    });
    const chainCousinRes = await addFamily(token,{
      treeId,
      relation: 'son',
      subjectId: idOf(chainUncleRes.data?.person),
      person: newSpec('Long Route Cousin', 'male'),
      anchors: [null, null],
    });
    const longRoute = await analyze(token, treeId, chainRootId, idOf(chainCousinRes.data?.person));
    const longTerm = longRoute.primary?.terminology || {};
    check('ENGINE-011', 'Kinship title is from typed chain, not shortest-path length', (
      longRoute.found === true
      && longRoute.primary?.steps === 4
      && ['firstCousin', 'cousin'].includes(longTerm.key)
    ), {
      expected: '4-step paternal chain still resolves a cousin key; no shortcut sibling edge was created',
      actual: `steps=${longRoute.primary?.steps}; key=${longTerm.key}; english=${longTerm.english}`,
      evidence: JSON.stringify({
        chainRootId,
        chainFatherId,
        chainGrandfatherId,
        uncleId: idOf(chainUncleRes.data?.person),
        cousinId: idOf(chainCousinRes.data?.person),
        path: longRoute.primary?.path,
        edgeTypes: longRoute.primary?.edges?.map((edge) => edge.relationshipType),
        terminology: longTerm,
      }),
    });

    // --- ENGINE-012: sharedEdges from common first (spouse) edge ----------
    const sharedResult = await analyze(token, treeId, rootId, sharedSiblingId);
    const wifeEdge = (await listRelationships(token, treeId)).find((rel) => {
      if (typeOf(rel) !== 'wife') return false;
      const endpoints = [String(rel.personA), String(rel.personB)];
      return endpoints.includes(String(rootId)) && endpoints.includes(String(wifeId));
    });
    const sharedEdgeIds = (sharedResult.sharedEdges || []).map((edgeId) => String(edgeId));
    check('ENGINE-012', 'Shared paternal/maternal edges are reported', (
      sharedResult.found === true
      && Boolean(sharedResult.paternal) && Boolean(sharedResult.maternal)
      && sharedEdgeIds.length > 0
      && wifeEdge && sharedEdgeIds.includes(idOf(wifeEdge))
    ), {
      expected: 'sharedEdges contains the common wife/spouse edge used by both constrained routes',
      actual: `sharedEdges=[${sharedEdgeIds.join(',')}]; wifeEdge=${wifeEdge ? idOf(wifeEdge) : 'not found'}`,
      evidence: JSON.stringify({
        rootId, wifeId, sharedSiblingId,
        sharedEdges: sharedEdgeIds,
        paternalEdges: (sharedResult.paternal?.edges || []).map((edge) => edge.id),
        maternalEdges: (sharedResult.maternal?.edges || []).map((edge) => edge.id),
      }),
    });
  } finally {
    try {
      const deleted = await deleteTree(token, treeId);
      info('QA06 cleanup', `tree delete HTTP ${deleted.status}`);
    } catch (error) {
      info('QA06 cleanup', `tree delete failed: ${error.message}`);
    } finally {
      await close();
    }
  }
}

main()
  .catch((error) => {
    console.error(`PHASE06_FAILED ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    finish('phase-06-engine');
  });
