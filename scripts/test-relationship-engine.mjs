/**
 * Pure unit tests for the KinMap relationship engine (no database required).
 * Usage: node scripts/test-relationship-engine.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engine = require(path.join(root, 'backend/utils/relationshipEngine.js'));
const dictionary = require(path.join(root, 'backend/utils/kinshipDictionary.js'));

let failures = 0;
const check = (label, condition, detail = '') => {
  if (!condition) failures++;
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

const person = (id, originalName, gender, birthDate = null, birthOrder = null) => ({
  id, _id: id, originalName, displayName: originalName, gender, birthDate, birthOrder,
  isUnknown: false, verified: true,
});

const rel = (id, personA, personB, relationshipType, parentRole = null, lineage = null, kind = 'blood') => ({
  id, _id: id, personA, personB, relationshipType, parentRole, lineage, kind, verified: true,
});

// Grandfather + Grandmother → Father + Uncle → Raju + Arun (classic first cousins)
const people = [
  person('gf', 'Grandfather', 'male', '1940-01-01'),
  person('gm', 'Grandmother', 'female', '1942-01-01'),
  person('f', 'Father', 'male', '1965-01-01', 1),
  person('u', 'Uncle', 'male', '1968-01-01', 2),
  person('m', 'Mother', 'female', '1967-01-01'),
  person('mgf', 'Maternal Grandfather', 'male', '1944-01-01'),
  person('mgm', 'Maternal Grandmother', 'female', '1946-01-01'),
  person('aunt', 'Aunt', 'female', '1970-01-01'),
  person('raju', 'Raju', 'male', '1995-01-01'),
  person('arun', 'Arun', 'male', '1996-01-01'),
];

const relationships = [
  rel('r1', 'gf', 'gm', 'husband', null, 'paternal', 'marriage'),
  rel('r2', 'gf', 'f', 'parent', 'father', 'paternal'),
  rel('r3', 'gm', 'f', 'parent', 'mother', 'maternal'),
  rel('r4', 'gf', 'u', 'parent', 'father', 'paternal'),
  rel('r5', 'gm', 'u', 'parent', 'mother', 'maternal'),
  rel('r6', 'f', 'm', 'husband', null, 'paternal', 'marriage'),
  rel('r7', 'u', 'aunt', 'husband', null, 'paternal', 'marriage'),
  rel('r8', 'f', 'raju', 'parent', 'father', 'paternal'),
  rel('r9', 'm', 'raju', 'parent', 'mother', 'maternal'),
  rel('r10', 'u', 'arun', 'parent', 'father', 'paternal'),
  rel('r11', 'aunt', 'arun', 'parent', 'mother', 'maternal'),
  // Mother's own parents and her sister ("Aunt") give Arun a genuine
  // maternal-side route as well as the paternal one above.
  rel('r14', 'mgf', 'm', 'parent', 'father', 'maternal'),
  rel('r15', 'mgm', 'm', 'parent', 'mother', 'maternal'),
  rel('r16', 'mgf', 'aunt', 'parent', 'father', 'maternal'),
  rel('r17', 'mgm', 'aunt', 'parent', 'mother', 'maternal'),
];

const analyze = (a, b) => engine.analyzeRelationship({ people, relationships, personA: a, personB: b, dictionary });

console.log('KinMap relationship engine tests\n');

// 1. Graph + BFS
const graph = engine.buildGraph(people, relationships);
check('buildGraph includes every person', graph.size === people.length, `${graph.size} nodes`);
const paths = engine.findAllShortestPaths(graph, 'raju', 'arun');
check('BFS finds shortest path length 4', paths.length > 0 && paths[0].length === 4, `found ${paths.length} path(s), first=${paths[0]?.length}`);

// 2. Cousin analysis
const cousin = analyze('raju', 'arun');
check('cousin analysis found', cousin.found === true, cousin.message);
check('paternal route present', Boolean(cousin.paternal));
check('maternal route present', Boolean(cousin.maternal));
check('paternal is primary', cousin.primary?.lineage === 'paternal', cousin.primary?.lineage);
check('paternal colour is red', cousin.paternal?.color === '#EF4444');
check('maternal colour is blue', cousin.maternal?.color === '#3B82F6');
check('cousin terminology mentions cousin', /cousin/i.test(cousin.primary?.terminology?.english || ''), cousin.primary?.terminology?.english);
check('Tamil terminology present', Boolean(cousin.primary?.terminology?.tamil));
check('Tanglish terminology present', Boolean(cousin.primary?.terminology?.tanglish));
check('explanation in 3 languages', Boolean(cousin.primary?.explanation?.english && cousin.primary?.explanation?.tamil && cousin.primary?.explanation?.tanglish));
check('steps = 4', cousin.primary?.steps === 4, String(cousin.primary?.steps));
check('both routes retained', cousin.allRoutes.length >= 2, `${cousin.allRoutes.length} routes`);

// 3. Directionality: father → raju vs raju → father
const down = analyze('f', 'raju');
const up = analyze('raju', 'f');
check('father→child says Son', /son/i.test(down.primary?.terminology?.english || ''), down.primary?.terminology?.english);
check('child→father says Father', /father/i.test(up.primary?.terminology?.english || ''), up.primary?.terminology?.english);
check('direct relationship is 1 step', up.primary?.steps === 1);

// 4. Grandparent
const grand = analyze('raju', 'gf');
check('grandparent detected', /grandfather/i.test(grand.primary?.terminology?.english || ''), grand.primary?.terminology?.english);

// 5. Elder/younger sibling: Raju and a true sibling "Sis" born later
const withSibling = [...people, person('sis', 'Sis', 'female', '1998-01-01')];
const siblingRels = [...relationships,
  rel('r12', 'f', 'sis', 'parent', 'father', 'paternal'),
  rel('r13', 'm', 'sis', 'parent', 'mother', 'maternal')];
const sibling = engine.analyzeRelationship({ people: withSibling, relationships: siblingRels, personA: 'raju', personB: 'sis', dictionary });
check('sibling detected in 2 steps', sibling.found === true && sibling.primary?.steps === 2, `${sibling.primary?.steps} steps`);
check('elder sister terminology', /sister/i.test(sibling.primary?.terminology?.english || ''), sibling.primary?.terminology?.english);

// 6. Explicit birth dates must produce directional, reversible sibling terms
const orderedPeople = [
  person('orderProband', 'Proband', 'male', '1995-01-01'),
  person('orderOlder', 'Older Brother', 'male', '1990-01-01'),
  person('orderYounger', 'Younger Sister', 'female', '1999-01-01'),
];
const orderedRelationships = [
  rel('o1', 'orderProband', 'orderOlder', 'brother', null, null, 'blood'),
  rel('o2', 'orderProband', 'orderYounger', 'sister', null, null, 'blood'),
];
const analyzeOrdered = (from, to) => engine.analyzeRelationship({
  people: orderedPeople, relationships: orderedRelationships,
  personA: from, personB: to, dictionary,
});
const towardOlder = analyzeOrdered('orderProband', 'orderOlder');
const fromOlder = analyzeOrdered('orderOlder', 'orderProband');
const towardYounger = analyzeOrdered('orderProband', 'orderYounger');
const fromYounger = analyzeOrdered('orderYounger', 'orderProband');
check('toward recorded elder brother is Elder Brother', towardOlder.primary?.terminology?.key === 'elderBrother', towardOlder.primary?.terminology?.key);
check('reverse from recorded elder brother is Younger Brother', fromOlder.primary?.terminology?.key === 'youngerBrother', fromOlder.primary?.terminology?.key);
check('toward recorded younger sister is Younger Sister', towardYounger.primary?.terminology?.key === 'youngerSister', towardYounger.primary?.terminology?.key);
check('reverse from recorded younger sister is Elder Brother', fromYounger.primary?.terminology?.key === 'elderBrother', fromYounger.primary?.terminology?.key);

// 7. All named first-cousin branches follow the family side, not the cousin's other parent
const namedPeople = [
  person('fbProband', 'FB Proband', 'male'), person('fbParent', 'FB Parent', 'male'),
  person('fbUncle', 'FB Uncle', 'male'), person('fbCousin', 'FB Cousin', 'male'),
  person('fsProband', 'FS Proband', 'male'), person('fsParent', 'FS Parent', 'male'),
  person('fsAunt', 'FS Aunt', 'female'), person('fsCousin', 'FS Cousin', 'male'),
  person('mbProband', 'MB Proband', 'male'), person('mbParent', 'MB Parent', 'female'),
  person('mbUncle', 'MB Uncle', 'male'), person('mbCousin', 'MB Cousin', 'male'),
  person('msProband', 'MS Proband', 'male'), person('msParent', 'MS Parent', 'female'),
  person('msAunt', 'MS Aunt', 'female'), person('msCousin', 'MS Cousin', 'female'),
];
const namedRelationships = [
  rel('c1', 'fbParent', 'fbProband', 'father', 'father', 'paternal'),
  rel('c2', 'fbUncle', 'fbParent', 'brother', null, null, 'blood'),
  rel('c3', 'fbUncle', 'fbCousin', 'father', 'father', 'paternal'),
  rel('c4', 'fsParent', 'fsProband', 'father', 'father', 'paternal'),
  rel('c5', 'fsAunt', 'fsParent', 'sister', null, null, 'blood'),
  rel('c6', 'fsAunt', 'fsCousin', 'mother', 'mother', 'maternal'),
  rel('c7', 'mbParent', 'mbProband', 'mother', 'mother', 'maternal'),
  rel('c8', 'mbUncle', 'mbParent', 'brother', null, null, 'blood'),
  rel('c9', 'mbUncle', 'mbCousin', 'father', 'father', 'paternal'),
  rel('c10', 'msParent', 'msProband', 'mother', 'mother', 'maternal'),
  rel('c11', 'msAunt', 'msParent', 'sister', null, null, 'blood'),
  rel('c12', 'msAunt', 'msCousin', 'mother', 'mother', 'maternal'),
];
const namedCases = [
  ['fbProband', 'fbCousin', 'fathersBrothersSon', 'paternal', '#EF4444'],
  ['fsProband', 'fsCousin', 'fathersSistersSon', 'paternal', '#EF4444'],
  ['mbProband', 'mbCousin', 'mothersBrothersSon', 'maternal', '#3B82F6'],
  ['msProband', 'msCousin', 'mothersSistersDaughter', 'maternal', '#3B82F6'],
];
for (const [from, to, key, lineage, color] of namedCases) {
  const result = engine.analyzeRelationship({
    people: namedPeople, relationships: namedRelationships,
    personA: from, personB: to, dictionary,
  });
  check(`${key} terminology`, result.primary?.terminology?.key === key, result.primary?.terminology?.key);
  check(`${key} keeps ${lineage} lineage`, result.primary?.lineage === lineage, result.primary?.lineage);
  check(`${key} uses ${color}`, result.primary?.color === color, result.primary?.color);
}

// 8. No connection
const isolated = [...people, person('stranger', 'Stranger', 'female')];
const none = engine.analyzeRelationship({ people: isolated, relationships, personA: 'raju', personB: 'stranger', dictionary });
check('no connection handled', none.found === false && /no known family connection/i.test(none.message || ''), none.message);

console.log(`\n${failures === 0 ? '✅ All engine tests passed.' : `❌ ${failures} engine test(s) failed.`}`);
process.exitCode = failures ? 1 : 0;
