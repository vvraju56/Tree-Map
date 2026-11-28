'use strict';

/**
 * KinMap relationship engine — pure functions, no database and no I/O.
 *
 * Algorithm overview
 * ------------------
 * 1. `buildGraph` turns the flat relationship list into a typed, bidirectional
 *    adjacency map. Every traversal records a `direction` flag ('forward' when
 *    we follow the stored edge, 'reverse' when we walk it backwards) so the
 *    engine can later reinterpret father ↔ son, uncle ↔ nephew, etc.
 * 2. `findAllShortestPaths` is a level-by-level BFS. It keeps one visited set
 *    per path (not globally) so alternate routes are not discarded, dedupes by
 *    path signature, and stops expanding as soon as the first goal is reached.
 * 3. Each path is interpreted independently: lineage comes only from typed
 *    edges, terminology comes from the ordered step chain, and explanations are
 *    rendered from the actual people on that path.
 *
 * Gender and age are NEVER guessed from names. Only explicit relationship
 * types (father, daughter, ...) and explicit Person.gender / birthDate /
 * birthOrder fields are used; anything else becomes a neutral, uncertain term.
 */

const DICTIONARY = require('./kinshipDictionary');

const COLORS = {
  paternal: '#EF4444',
  maternal: '#3B82F6',
  other: '#A78BFA',
  unclassified: '#A78BFA',
};

const CONFIDENCE_RANK = { high: 0, medium: 1, low: 2 };

const PARENT_TYPES = new Set(['father', 'mother', 'parent', 'grandfather', 'grandmother']);
const CHILD_TYPES = new Set(['son', 'daughter']);
const SPOUSE_TYPES = new Set(['husband', 'wife', 'spouse']);
const SIBLING_TYPES = new Set(['brother', 'sister', 'sibling']);
const COUSIN_TYPES = new Set(['cousin']);
const UNCLE_TYPES = new Set(['uncle']);
const AUNT_TYPES = new Set(['aunt']);

// ---------------------------------------------------------------------------
// Small normalization helpers (Mongoose documents and plain objects both work)
// ---------------------------------------------------------------------------

function idOf(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    if (value._id !== undefined && value._id !== null) return String(value._id);
    if (value.id !== undefined && value.id !== null) return String(value.id);
    return String(value);
  }
  return String(value);
}

function personName(person, fallback = '') {
  if (!person) return fallback;
  return person.displayName || person.originalName || person.nickname || fallback;
}

function genderFromType(type) {
  switch (type) {
    case 'father': case 'son': case 'husband': case 'grandfather':
    case 'brother': case 'uncle': case 'nephew':
      return 'male';
    case 'mother': case 'daughter': case 'wife': case 'grandmother':
    case 'sister': case 'aunt': case 'niece':
      return 'female';
    default:
      return null;
  }
}

function oppositeGender(gender) {
  if (gender === 'male') return 'female';
  if (gender === 'female') return 'male';
  return null;
}

function explicitGender(person) {
  if (!person) return null;
  return ['male', 'female', 'other'].includes(person.gender) ? person.gender : null;
}

/** Normalize a flat relationship document into the edge shape used everywhere. */
function normalizeEdge(rel) {
  const from = idOf(rel.personA !== undefined ? rel.personA : rel.source);
  const to = idOf(rel.personB !== undefined ? rel.personB : rel.target);
  const type = String(rel.relationshipType || rel.relationType || 'other').toLowerCase();
  return {
    id: idOf(rel.id !== undefined ? rel.id : rel._id) || `${from}>${to}:${type}`,
    from,
    to,
    relationshipType: type,
    parentRole: rel.parentRole || null,
    lineage: rel.lineage || null,
    kind: rel.kind || 'blood',
    verified: rel.verified === true,
  };
}

function buildPeopleById(people = []) {
  const map = new Map();
  for (const person of people || []) {
    const id = idOf(person && (person.id !== undefined ? person.id : person._id));
    if (id) map.set(id, person);
  }
  return map;
}

// ---------------------------------------------------------------------------
// 1. Graph construction
// ---------------------------------------------------------------------------

/** Map<personId, Array<{ to, edge, direction }>> */
function buildGraph(people = [], relationships = []) {
  const graph = new Map();
  for (const person of people || []) {
    const id = idOf(person && (person.id !== undefined ? person.id : person._id));
    if (id && !graph.has(id)) graph.set(id, []);
  }

  for (const rel of relationships || []) {
    const edge = normalizeEdge(rel);
    if (!edge.from || !edge.to || edge.from === edge.to) continue;
    if (!graph.has(edge.from) || !graph.has(edge.to)) continue;

    graph.get(edge.from).push({ to: edge.to, edge, direction: 'forward' });
    graph.get(edge.to).push({ to: edge.from, edge, direction: 'reverse' });
  }
  return graph;
}

// ---------------------------------------------------------------------------
// 2. All shortest paths
// ---------------------------------------------------------------------------

/**
 * BFS level by level. Once the goal is found at depth N we finish the current
 * level (so all N-length routes are captured) and never expand deeper.
 * A visited set is cloned per branch, which is what keeps alternative routes
 * alive. Signatures dedupe both completed paths and queued states.
 */
function findAllShortestPaths(graph, start, goal, options = {}) {
  const maxPaths = options.maxPaths || 200;
  const maxDepth = options.maxDepth || 14;
  const from = idOf(start);
  const to = idOf(goal);

  if (!graph.has(from) || !graph.has(to)) return [];
  if (from === to) return [[]]; // handled explicitly by analyzeRelationship

  const completed = [];
  const pathSignatures = new Set();
  const stateSignatures = new Set();
  let queue = [{ node: from, edges: [], nodes: [from], visited: new Set([from]) }];
  let foundDepth = null;
  let expansions = 0;
  const MAX_EXPANSIONS = 50000; // safety valve for very dense graphs

  while (queue.length && completed.length < maxPaths && expansions < MAX_EXPANSIONS) {
    const nextLevel = [];

    for (const state of queue) {
      if (foundDepth !== null && state.edges.length >= foundDepth) continue;

      for (const entry of graph.get(state.node) || []) {
        if (state.visited.has(entry.to)) continue;
        // A lineage-constrained search allows neutral edges (spouse, sibling,
        // unclassified) but never crosses an edge explicitly belonging to the
        // opposite lineage. This is how paternal and maternal routes are found
        // independently instead of being inferred from the global shortest path.
        if (options.lineage) {
          const edgeLine = edgeLineage(entry.edge);
          const branch = classifyLineage(state.edges, null, { branchOnly: true });
          // Once the path has crossed the family branch (for example
          // parent → parent's sibling), later parent edges describe the cousin's
          // own parents and must not flip or block that branch's colour.
          if (!branch && edgeLine && edgeLine !== options.lineage) continue;
        }
        const depth = state.edges.length + 1;
        if (depth > maxDepth) continue;

        const pathEdges = [...state.edges, {
          edge: entry.edge,
          direction: entry.direction,
          from: state.node,
          to: entry.to,
        }];
        const nodes = [...state.nodes, entry.to];

        if (entry.to === to) {
          const signature = pathEdges.map((s) => `${s.edge.id}:${s.from}>${s.to}`).join('|');
          if (!pathSignatures.has(signature)) {
            pathSignatures.add(signature);
            completed.push(pathEdges);
            foundDepth = depth;
          }
          continue;
        }

        const signature = `${entry.to}|${nodes.join('>')}|${pathEdges.map((s) => s.edge.id).join(',')}`;
        if (stateSignatures.has(signature)) continue;
        stateSignatures.add(signature);

        const visited = new Set(state.visited);
        visited.add(entry.to);
        nextLevel.push({ node: entry.to, edges: pathEdges, nodes, visited });
        expansions += 1;
        if (expansions >= MAX_EXPANSIONS) break;
      }
      if (expansions >= MAX_EXPANSIONS) break;
    }
    queue = nextLevel;
  }

  return completed;
}

// ---------------------------------------------------------------------------
// 3. Lineage classification — typed edges only, never gender or path length
// ---------------------------------------------------------------------------

function edgeLineage(edge) {
  if (['paternal', 'maternal', 'other'].includes(edge.lineage)) return edge.lineage;
  const type = String(edge.relationshipType || '').toLowerCase();
  if (edge.parentRole === 'father' || type === 'father' || type === 'grandfather') return 'paternal';
  if (edge.parentRole === 'mother' || type === 'mother' || type === 'grandmother') return 'maternal';
  return null;
}

/**
 * Spouse/sibling edges carry no lineage of their own. A sibling hop marks the
 * branch point: the parent edge before it identifies the family side, while
 * parent edges after it describe that branch member's own children and do not
 * change the original side. For nephew/niece routes the sibling comes first, so
 * the first parent edge after it establishes the branch. Mixed chains without
 * a sibling hop remain 'other'.
 */
function branchLineage(edges = []) {
  const steps = edges.map((step) => step.edge || step);
  const siblingIndex = steps.findIndex((edge) => {
    const type = String(edge.relationshipType || '').toLowerCase();
    return type === 'sibling' || type === 'brother' || type === 'sister';
  });

  if (siblingIndex === -1) {
    const found = new Set(steps.map(edgeLineage).filter(Boolean));
    if (found.has('paternal') && found.has('maternal')) return 'other';
    if (found.has('paternal')) return 'paternal';
    if (found.has('maternal')) return 'maternal';
    if (found.has('other')) return 'other';
    return null;
  }

  const before = steps.slice(0, siblingIndex).map(edgeLineage).filter(Boolean);
  if (before.length) return before[0];
  const after = steps.slice(siblingIndex + 1).map(edgeLineage).filter(Boolean);
  return after[0] || null;
}

/** True when the route's family branch is exactly `lineage`. */
function hasLineage(edges = [], lineage) {
  return Boolean(lineage) && branchLineage(edges) === lineage;
}

function pathSignature(pathEdges = []) {
  return pathEdges.map((s) => `${idOf(s.edge?.id)}:${idOf(s.from)}>${idOf(s.to)}`).join('|');
}

function classifyLineage(edges = [], _peopleById = new Map(), options = {}) {
  const branch = branchLineage(edges);
  return options.branchOnly ? branch : (branch || 'unclassified');
}

// ---------------------------------------------------------------------------
// 4. Step interpretation (one typed edge, seen from a direction)
// ---------------------------------------------------------------------------

function ageRelation(sourceId, targetId, peopleById) {
  const source = peopleById.get(idOf(sourceId));
  const target = peopleById.get(idOf(targetId));
  if (!source || !target) return null;

  if (source.birthDate && target.birthDate) {
    const a = new Date(source.birthDate).getTime();
    const b = new Date(target.birthDate).getTime();
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return b < a ? 'elder' : 'younger';
  }
  if (source.birthOrder !== null && source.birthOrder !== undefined &&
      target.birthOrder !== null && target.birthOrder !== undefined &&
      Number(source.birthOrder) !== Number(target.birthOrder)) {
    return Number(target.birthOrder) < Number(source.birthOrder) ? 'elder' : 'younger';
  }
  return null;
}

function siblingSegment(gender, age, edge, step, peopleById) {
  const lineage = edgeLineage(edge);
  let key = 'sibling';
  let word = 'Sibling';
  let uncertain = false;

  if (gender === 'male' && age === 'elder') { key = 'elderBrother'; word = 'Elder Brother'; }
  else if (gender === 'male' && age === 'younger') { key = 'youngerBrother'; word = 'Younger Brother'; }
  else if (gender === 'female' && age === 'elder') { key = 'elderSister'; word = 'Elder Sister'; }
  else if (gender === 'female' && age === 'younger') { key = 'youngerSister'; word = 'Younger Sister'; }
  else if (gender === 'male') { key = 'elderBrother'; word = 'Brother'; uncertain = true; }
  else if (gender === 'female') { key = 'elderSister'; word = 'Sister'; uncertain = true; }
  else { uncertain = true; }

  return {
    code: gender && age ? `sibling${age ? age[0].toUpperCase() + age.slice(1) : ''}${gender === 'male' ? 'Brother' : 'Sister'}`
      : gender ? `sibling${gender === 'male' ? 'Brother' : 'Sister'}` : 'siblingNeutral',
    word, key, gender, age, lineage, uncertain, edge, step,
  };
}

/**
 * Return a semantic descriptor for one directed hop.
 * `step` = { edge, direction, from, to }
 */
function interpretStep(step, peopleById) {
  const edge = step.edge;
  const type = String(edge.relationshipType || 'other').toLowerCase();
  const lineage = edgeLineage(edge);
  const targetId = idOf(step.to);

  // --- vertical (parent/child) edges ---------------------------------------
  let upperId = null;
  let lowerId = null;
  if (PARENT_TYPES.has(type)) { upperId = edge.from; lowerId = edge.to; }
  else if (CHILD_TYPES.has(type)) { upperId = edge.to; lowerId = edge.from; }
  else if (edge.parentRole) { upperId = edge.from; lowerId = edge.to; }

  if (upperId) {
    if (idOf(step.from) === idOf(upperId)) {
      // Walking down: the target is the child. Gender only from an explicit
      // type or an explicit Person.gender — never from a name.
      let gender = CHILD_TYPES.has(type) ? genderFromType(type) : null;
      if (!gender) gender = explicitGender(peopleById.get(targetId));
      const key = gender === 'male' ? 'son' : gender === 'female' ? 'daughter' : 'child';
      return {
        code: key === 'child' ? 'downChild' : gender === 'male' ? 'downSon' : 'downDaughter',
        word: gender === 'male' ? 'Son' : gender === 'female' ? 'Daughter' : 'Child',
        key, gender, age: null, lineage, uncertain: !gender, edge, step,
      };
    }

    // Walking up: the target is the parent.
    let role = 'parent';
    if (type === 'grandfather' || type === 'grandmother') role = type;
    else if (edge.parentRole) role = edge.parentRole;
    else if (type === 'father' || type === 'mother') role = type;

    let gender = role === 'father' ? 'male' : role === 'mother' ? 'female' : null;
    if (!gender && role === 'grandfather') gender = 'male';
    if (!gender && role === 'grandmother') gender = 'female';
    if (!gender) gender = explicitGender(peopleById.get(targetId));

    const grand = role === 'grandfather' || role === 'grandmother';
    return {
      code: grand ? (role === 'grandfather' ? 'upGrandfather' : 'upGrandmother')
        : role === 'father' ? 'upFather' : role === 'mother' ? 'upMother' : 'upParent',
      word: grand ? (role === 'grandfather' ? 'Grandfather' : 'Grandmother')
        : role === 'father' ? 'Father' : role === 'mother' ? 'Mother' : 'Parent',
      key: grand ? (role === 'grandfather' ? 'grandfather' : 'grandmother')
        : role === 'father' ? 'father' : role === 'mother' ? 'mother' : 'parent',
      gender, age: null, lineage, uncertain: !gender && !grand, edge, step,
    };
  }

  // --- spouse edges --------------------------------------------------------
  if (SPOUSE_TYPES.has(type)) {
    const fromGender = genderFromType(type) || explicitGender(peopleById.get(edge.from));
    const toGender = oppositeGender(fromGender) || explicitGender(peopleById.get(edge.to));
    // A typed spouse edge describes the *stored source*; walking forward lands
    // on the opposite gender, walking backwards lands back on the source.
    const gender = idOf(step.to) === idOf(edge.to) ? toGender : fromGender;
    return {
      code: gender === 'female' ? 'spouseWife' : gender === 'male' ? 'spouseHusband' : 'spouse',
      word: gender === 'female' ? 'Wife' : gender === 'male' ? 'Husband' : 'Spouse',
      key: gender === 'female' ? 'wife' : gender === 'male' ? 'husband' : 'spouse',
      gender, age: null, lineage, uncertain: !gender, edge, step,
    };
  }

  // --- sibling edges -------------------------------------------------------
  if (SIBLING_TYPES.has(type)) {
    const fromGender = genderFromType(type) || explicitGender(peopleById.get(edge.from));
    const toGender = oppositeGender(fromGender) || explicitGender(peopleById.get(edge.to));
    const gender = idOf(step.to) === idOf(edge.to) ? toGender : fromGender;
    const age = ageRelation(step.from, step.to, peopleById);
    return siblingSegment(gender, age, edge, step, peopleById);
  }

  // --- cousin edge ---------------------------------------------------------
  if (COUSIN_TYPES.has(type)) {
    return {
      code: 'cousin', word: 'Cousin', key: 'cousin',
      gender: explicitGender(peopleById.get(targetId)), age: null, lineage,
      uncertain: true, edge, step,
    };
  }

  // --- direct uncle/aunt edges --------------------------------------------
  if (UNCLE_TYPES.has(type) || AUNT_TYPES.has(type)) {
    const elderGender = UNCLE_TYPES.has(type) ? 'male' : 'female';
    const goingDown = idOf(step.from) === idOf(edge.from); // from uncle/aunt → child
    const gender = goingDown ? oppositeGender(elderGender) : elderGender;
    const code = goingDown
      ? (gender === 'female' ? 'niece' : 'nephew')
      : (elderGender === 'female' ? 'aunt' : 'uncle');
    return {
      code,
      word: code === 'niece' ? 'Niece' : code === 'nephew' ? 'Nephew'
        : code === 'aunt' ? 'Aunt' : 'Uncle',
      key: code, gender, age: null, lineage, uncertain: true, edge, step,
    };
  }

  // --- everything else -----------------------------------------------------
  return {
    code: 'other', word: 'Relative', key: 'unknown',
    gender: explicitGender(peopleById.get(targetId)), age: null, lineage,
    uncertain: true, edge, step,
  };
}

function toSemanticSteps(edges, direction, peopleById) {
  let steps = (edges || []).map((item) => {
    const edge = item.edge || item;
    const from = idOf(item.from !== undefined ? item.from : edge.from);
    const to = idOf(item.to !== undefined ? item.to : edge.to);
    const dir = item.direction || (from === edge.from ? 'forward' : 'reverse');
    return { edge, direction: dir, from, to };
  });

  if (direction === 'reverse') {
    steps = steps.slice().reverse().map((item) => ({
      edge: item.edge,
      direction: item.direction === 'forward' ? 'reverse' : 'forward',
      from: item.to,
      to: item.from,
    }));
  }
  return steps.map((step) => interpretStep(step, peopleById));
}

// ---------------------------------------------------------------------------
// 5. Terminology inference
// ---------------------------------------------------------------------------

const DELTAS = {
  upFather: 1, upMother: 1, upParent: 1, upGrandfather: 2, upGrandmother: 2,
  downSon: -1, downDaughter: -1, downChild: -1,
  uncle: 1, aunt: 1, nephew: -1, niece: -1,
};

function composeEnglish(segments) {
  if (!segments.length) return 'Same person';
  let phrase = segments[0].word;
  for (let i = 1; i < segments.length; i += 1) {
    phrase = `${phrase}'s ${segments[i].word}`;
  }
  return phrase;
}

/** Resolve a canonical dictionary key for common step patterns. */
function resolveKey(segments, lineage) {
  const codes = segments.map((s) => s.code);
  const at = (i) => codes[i];
  const len = codes.length;
  const first = at(0);
  const second = at(1);
  const third = at(2);
  const last = at(len - 1);
  const upFirst = ['upFather', 'upMother', 'upParent', 'upGrandfather', 'upGrandmother'].includes(first);

  if (len === 0) return { key: 'unknown', english: 'Same person' };

  // Direct, one-hop relations
  if (len === 1) {
    if (first === 'upFather') return { key: 'father' };
    if (first === 'upMother') return { key: 'mother' };
    if (first === 'upGrandfather') return { key: lineage === 'maternal' ? 'maternalGrandfather' : 'paternalGrandfather' };
    if (first === 'upGrandmother') return { key: lineage === 'maternal' ? 'maternalGrandmother' : 'paternalGrandmother' };
    if (first === 'downSon') return { key: 'son' };
    if (first === 'downDaughter') return { key: 'daughter' };
    if (first === 'spouseWife') return { key: 'wife' };
    if (first === 'spouseHusband') return { key: 'husband' };
    if (first === 'nephew') return { key: 'nephew' };
    if (first === 'niece') return { key: 'niece' };
    if (first.startsWith('sibling')) {
      const seg = segments[0];
      if (seg.gender === 'male' && seg.age === 'elder') return { key: 'elderBrother' };
      if (seg.gender === 'male' && seg.age === 'younger') return { key: 'youngerBrother' };
      if (seg.gender === 'female' && seg.age === 'elder') return { key: 'elderSister' };
      if (seg.gender === 'female' && seg.age === 'younger') return { key: 'youngerSister' };
      if (seg.gender === 'female' && !seg.age) return { key: 'youngerSister', uncertain: true };
      if (seg.gender === 'male' && !seg.age) return { key: 'youngerBrother', uncertain: true };
      return { key: 'sibling', uncertain: true };
    }
    if (first === 'uncle' || first === 'aunt') {
      const isPaternal = lineage === 'paternal';
      const seg = segments[0];
      if (first === 'aunt') return { key: isPaternal ? 'fathersSister' : 'mothersSister', uncertain: !isPaternal && lineage !== 'maternal' };
      if (seg.age === 'elder') return { key: isPaternal ? 'fathersElderBrother' : 'mothersBrother' };
      if (seg.age === 'younger') return { key: isPaternal ? 'fathersYoungerBrother' : 'mothersBrother' };
      return { key: isPaternal ? 'fathersYoungerBrother' : 'mothersBrother', uncertain: true };
    }
    return { key: 'unknown', uncertain: true };
  }

  // Grandparents: two upward steps
  if (len === 2 && upFirst && ['upFather', 'upMother', 'upParent', 'upGrandfather', 'upGrandmother'].includes(second)) {
    const fatherFirst = first === 'upFather';
    const motherFirst = first === 'upMother';
    const maleAncestor = ['upFather', 'upGrandfather'].includes(second);
    if (fatherFirst && maleAncestor) return { key: 'paternalGrandfather' };
    if (fatherFirst && !maleAncestor) return { key: 'paternalGrandmother' };
    if (motherFirst && maleAncestor) return { key: 'maternalGrandfather' };
    if (motherFirst && !maleAncestor) return { key: 'maternalGrandmother' };
    return { key: maleAncestor ? 'grandfather' : 'grandmother', uncertain: true };
  }

  // Parent → sibling: paternal/maternal uncle & aunt
  if (len === 2 && upFirst && second.startsWith('sibling')) {
    const seg = segments[1];
    const paternal = first === 'upFather' || lineage === 'paternal';
    const maternal = first === 'upMother' || lineage === 'maternal';
    if (seg.gender === 'female') {
      if (paternal) return { key: 'fathersSister' };
      if (maternal && seg.age === 'elder') return { key: 'mothersElderSister' };
      if (maternal && seg.age === 'younger') return { key: 'mothersYoungerSister' };
      if (maternal) return { key: 'mothersSister' };
      return { key: 'fathersSister', uncertain: true };
    }
    if (seg.gender === 'male') {
      if (paternal && seg.age === 'elder') return { key: 'fathersElderBrother' };
      if (paternal && seg.age === 'younger') return { key: 'fathersYoungerBrother' };
      if (maternal) return { key: 'mothersBrother' };
      return { key: 'fathersYoungerBrother', uncertain: true };
    }
    return { key: paternal ? 'fathersYoungerBrother' : 'mothersBrother', uncertain: true };
  }

  // Sibling → child: brother's/sister's son or daughter
  if (len === 2 && first.startsWith('sibling') && last.startsWith('down')) {
    const siblingGender = segments[0].gender;
    const childGender = segments[1].gender;
    if (siblingGender === 'male' && childGender === 'male' && DICTIONARY.has('brothersSon')) return { key: 'brothersSon' };
    if (siblingGender === 'male' && childGender === 'female' && DICTIONARY.has('brothersDaughter')) return { key: 'brothersDaughter' };
    if (siblingGender === 'female' && childGender === 'male' && DICTIONARY.has('sistersSon')) return { key: 'sistersSon' };
    if (siblingGender === 'female' && childGender === 'female' && DICTIONARY.has('sistersDaughter')) return { key: 'sistersDaughter' };
    return childGender === 'female' ? { key: 'niece' } : { key: 'nephew', uncertain: !childGender };
  }

  // Parent → child: sibling (same parent). Age/gender only when explicit.
  if (len === 2 && upFirst && last.startsWith('down')) {
    const seg = segments[1];
    if (seg.gender === 'male' && seg.age === 'elder') return { key: 'elderBrother' };
    if (seg.gender === 'male' && seg.age === 'younger') return { key: 'youngerBrother' };
    if (seg.gender === 'female' && seg.age === 'elder') return { key: 'elderSister' };
    if (seg.gender === 'female' && seg.age === 'younger') return { key: 'youngerSister' };
    return { key: 'sibling', uncertain: true };
  }

  // Parent → sibling → child: nephew/niece reached through shared parents
  if (len === 3 && upFirst && second.startsWith('down') && third.startsWith('down')) {
    const siblingGender = segments[1].gender;
    const childGender = segments[2].gender;
    if (siblingGender === 'male' && childGender === 'male' && DICTIONARY.has('brothersSon')) return { key: 'brothersSon' };
    if (siblingGender === 'male' && childGender === 'female' && DICTIONARY.has('brothersDaughter')) return { key: 'brothersDaughter' };
    if (siblingGender === 'female' && childGender === 'male' && DICTIONARY.has('sistersSon')) return { key: 'sistersSon' };
    if (siblingGender === 'female' && childGender === 'female' && DICTIONARY.has('sistersDaughter')) return { key: 'sistersDaughter' };
    return childGender === 'female' ? { key: 'niece' } : { key: 'nephew', uncertain: !childGender };
  }

  // Spouse → sibling / parent: in-laws
  if (len === 2 && first.startsWith('spouse')) {
    const spouseIsWife = first === 'spouseWife';
    if (second.startsWith('sibling')) {
      const seg = segments[1];
      if (spouseIsWife && seg.gender === 'male') return { key: 'wifesBrother' };
      if (spouseIsWife && seg.gender === 'female') return { key: 'wifesSister' };
      if (!spouseIsWife && seg.gender === 'male') return { key: 'husbandsBrother' };
      if (!spouseIsWife && seg.gender === 'female') return { key: 'husbandsSister' };
      return { key: spouseIsWife ? 'wifesBrother' : 'husbandsBrother', uncertain: true };
    }
    if (second === 'upFather') return { key: 'fatherInLaw', uncertain: true };
    if (second === 'upMother') return { key: 'motherInLaw', uncertain: true };
  }

  // Three steps: parent → sibling → spouse (uncle/aunt-in-law)
  if (len === 3 && upFirst && second.startsWith('sibling')) {
    const targetIsSpouse = third.startsWith('spouse');
    const seg = segments[1];
    const paternal = first === 'upFather' || lineage === 'paternal';
    const maternal = first === 'upMother' || lineage === 'maternal';
    if (targetIsSpouse) {
      if (seg.gender === 'male' && seg.age === 'elder' && paternal) return { key: 'fathersElderBrothersWife' };
      if (seg.gender === 'male' && seg.age === 'younger' && paternal) return { key: 'fathersYoungerBrothersWife' };
      if (seg.gender === 'male' && maternal) return { key: 'mothersBrothersWife' };
      if (seg.gender === 'female' && paternal) return { key: 'fathersSistersHusband' };
      if (seg.gender === 'female' && maternal) return { key: 'mothersSistersHusband' };
      return { key: paternal ? 'fathersYoungerBrothersWife' : 'mothersBrothersWife', uncertain: true };
    }
  }

  // Great-grandparents: three upward steps
  if (len === 3 && upFirst &&
      ['upFather', 'upMother', 'upGrandfather', 'upGrandmother'].includes(second) &&
      ['upFather', 'upMother', 'upGrandfather', 'upGrandmother'].includes(third)) {
    const male = ['upFather', 'upGrandfather'].includes(third);
    return { key: male ? 'greatGrandfather' : 'greatGrandmother', uncertain: second === 'upParent' };
  }

  // Named first cousins: parent → parent's sibling → cousin.
  if (len === 3 && ['upFather', 'upMother'].includes(first) &&
      second.startsWith('sibling') && third.startsWith('down')) {
    const side = first === 'upFather' ? 'fathers' : 'mothers';
    const branch = segments[1].gender === 'female' ? 'Sisters' : 'Brothers';
    const child = segments[2].gender === 'female' ? 'Daughter' : 'Son';
    const key = `${side}${branch}${child}`;
    if (DICTIONARY.has(key)) return { key };
  }

  // Cousins / siblings via a common ancestor: up^k … down^k
  const onlyVerticalOrSibling = codes.every((code) =>
    code.startsWith('up') || code.startsWith('down') || code.startsWith('sibling'));
  if (onlyVerticalOrSibling && upFirst) {
    let cumulative = 0;
    let maxCumulative = 0;
    let valid = true;
    for (const code of codes) {
      cumulative += DELTAS[code] || 0;
      if (cumulative < 0) { valid = false; break; }
      maxCumulative = Math.max(maxCumulative, cumulative);
    }
    if (valid && cumulative === 0 && last.startsWith('down')) {
      // Going through an ancestor's sibling means the shared ancestor is one
      // generation further back than the highest "up" step suggests.
      const hasSiblingHop = codes.some((code) => code.startsWith('sibling'));
      const degree = hasSiblingHop ? maxCumulative : maxCumulative - 1;
      if (degree === 0) {
        const seg = segments[segments.length - 1];
        if (seg.gender === 'male' && seg.age === 'elder') return { key: 'elderBrother' };
        if (seg.gender === 'male' && seg.age === 'younger') return { key: 'youngerBrother' };
        if (seg.gender === 'female' && seg.age === 'elder') return { key: 'elderSister' };
        if (seg.gender === 'female' && seg.age === 'younger') return { key: 'youngerSister' };
        return { key: 'sibling', uncertain: true };
      }
      if (degree === 1) return { key: 'firstCousin' };
      if (degree === 2) return { key: 'secondCousin' };
      return { key: 'cousin', uncertain: true };
    }
  }

  // A direct cousin edge
  if (codes.includes('cousin')) return { key: 'firstCousin', uncertain: true };

  return null;
}

/**
 * Contract shape:
 * { english, tamil, tanglish, alternatives, key, uncertain }
 * (an extra `caveats` array is included for route builders).
 */
function inferTerminology(edges, direction = 'forward', peopleById = new Map(), dictionary = DICTIONARY, lineageOverride = null) {
  const segments = toSemanticSteps(edges, direction, peopleById);
  const lineage = lineageOverride || classifyLineage(edges, peopleById);
  const caveats = [];

  if (!segments.length) {
    return {
      english: 'Same person', tamil: 'இதே நபர்', tanglish: 'Same person',
      alternatives: ['Self'], key: 'unknown', uncertain: true,
      caveats: ['Both selections refer to the same person'],
    };
  }

  const resolved = resolveKey(segments, lineage);
  const composed = composeEnglish(segments);

  const uncertainSegments = segments.filter((s) => s.uncertain);
  if (uncertainSegments.some((s) => s.code.startsWith('sibling'))) {
    caveats.push('Age order unknown — using a neutral sibling term');
  }
  if (uncertainSegments.some((s) => ['upParent', 'downChild', 'spouse'].includes(s.code))) {
    caveats.push('Gender unknown — using a neutral term');
  }
  if (resolved && resolved.uncertain) caveats.push('Term inferred from graph structure; verify manually');

  const base = dictionary.term(resolved ? resolved.key : 'unknown');
  const tamilFallback = segments.map((s) => dictionary.term(s.key).tamil).filter(Boolean).join(' · ');
  const tanglishFallback = segments.map((s) => dictionary.term(s.key).tanglish).filter(Boolean).join(' ');

  return {
    english: resolved ? base.english : composed,
    tamil: resolved ? base.tamil : (tamilFallback || base.tamil),
    tanglish: resolved ? base.tanglish : (tanglishFallback || base.tanglish),
    alternatives: [...new Set([...(resolved ? base.alternatives : []), ...(resolved ? [] : [composed])])],
    key: resolved ? resolved.key : 'unknown',
    uncertain: !resolved || Boolean(resolved.uncertain) || uncertainSegments.length > 0,
    caveats,
  };
}

// ---------------------------------------------------------------------------
// 6. Explanations rendered from the real path
// ---------------------------------------------------------------------------

function explainRoute(route, peopleById = new Map(), lang = 'english') {
  const ids = (route.path || []).map(idOf).filter(Boolean);
  const firstId = ids[0];
  const lastId = ids[ids.length - 1];
  const nameA = personName(peopleById.get(firstId), firstId || 'A');
  const nameB = personName(peopleById.get(lastId), lastId || 'B');
  const term = route.terminology || {};
  const englishTerm = term.english || 'relative';
  // Dictionary labels are title-cased ("First Cousin"); inside a sentence the
  // whole relationship phrase should read naturally ("first cousin").
  const lowered = englishTerm.toLowerCase();

  const english = englishTerm === 'Same person'
    ? `${nameA} and ${nameB} are the same person.`
    : `${nameB} is ${nameA}'s ${lowered}.`;
  const tamil = englishTerm === 'Same person'
    ? `${nameA} மற்றும் ${nameB} இதே நபர்.`
    : `${nameB} என்பவர் ${nameA} இன் ${term.tamil || 'உறவினர்'} ஆவார்.`;
  const tanglish = englishTerm === 'Same person'
    ? `${nameA} and ${nameB} same person.`
    : `${nameB} is ${nameA} in ${term.tanglish || 'uravinar'}.`;

  if (lang === 'all') return { english, tamil, tanglish };
  if (lang === 'tamil') return tamil;
  if (lang === 'tanglish') return tanglish;
  return english;
}

// ---------------------------------------------------------------------------
// 7. Full analysis
// ---------------------------------------------------------------------------

function compareRoutes(a, b) {
  if (a.steps !== b.steps) return a.steps - b.steps;
  const conf = CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence];
  if (conf) return conf;
  return String(a.id).localeCompare(String(b.id));
}

function resolveRef(ref) {
  if (ref === null || ref === undefined) return null;
  if (typeof ref === 'object') return idOf(ref.id || ref._id || ref.personId || ref);
  const text = String(ref).trim();
  if (text.includes(':')) return text.split(':').pop(); // treeId:personId
  return text;
}

function buildRoute(pathEdges, index, peopleById, dictionary, startId, goalId, forcedLineage = null) {
  const path = startId
    ? [idOf(startId), ...pathEdges.map((s) => idOf(s.to))]
    : [idOf(pathEdges[0]?.from), ...pathEdges.map((s) => idOf(s.to))];
  const lineage = forcedLineage || classifyLineage(pathEdges, peopleById);
  const terminology = inferTerminology(pathEdges, 'forward', peopleById, dictionary, lineage);
  const caveats = new Set(terminology.caveats || []);

  // Siblings reached through a shared parent have vertical steps, not a direct
  // sibling edge, so the segment-level age logic cannot see them. Use the
  // explicit birth dates / birth orders of the two endpoints instead — and
  // only when they are actually recorded.
  if (['sibling', 'unknown', 'elderBrother', 'youngerBrother', 'elderSister', 'youngerSister'].includes(terminology.key)
      && path.length >= 2) {
    const b = peopleById.get(idOf(path[path.length - 1]));
    const age = ageRelation(idOf(path[0]), idOf(path[path.length - 1]), peopleById);
    const gender = explicitGender(b);
    if (age && gender) {
      const siblingKey = age === 'elder'
        ? (gender === 'male' ? 'elderBrother' : 'elderSister')
        : (gender === 'male' ? 'youngerBrother' : 'youngerSister');
      const term = dictionary.term(siblingKey);
      terminology.key = siblingKey;
      terminology.english = term.english;
      terminology.tamil = term.tamil;
      terminology.tanglish = term.tanglish;
      terminology.alternatives = term.alternatives || [];
      terminology.uncertain = false;
      caveats.delete('Age order unknown — using a neutral sibling term');
    }
  }

  const edges = pathEdges.map((s) => {
    const edge = s.edge;
    const segment = interpretStep(s, peopleById);
    return {
      id: String(edge.id),
      from: idOf(s.from),
      to: idOf(s.to),
      relationshipType: edge.relationshipType,
      parentRole: edge.parentRole || null,
      kind: edge.kind || 'blood',
      lineage: edgeLineage(edge),
      label: segment.word,
      // Extra metadata used by caveats/front-end (harmless for the contract).
      direction: s.direction,
      verified: Boolean(edge.verified),
    };
  });

  let confidence = 'high';
  if (edges.some((e) => e.kind === 'adoption' || e.kind === 'step')) {
    caveats.add('Includes an adoption or step relationship — not a blood relation');
    confidence = 'medium';
  }
  if (edges.some((e) => e.kind === 'social' || e.kind === 'unknown' || e.kind === 'step')) {
    caveats.add('Includes a social or unverified-kind link');
    confidence = 'low';
  }
  if (edges.some((e) => !e.verified)) {
    caveats.add('One or more links are unverified');
    if (confidence === 'high') confidence = 'medium';
  }
  if (terminology.uncertain && confidence === 'high') confidence = 'medium';

  const route = {
    id: `${lineage}|${index}`,
    lineage,
    color: COLORS[lineage] || COLORS.unclassified,
    path,
    edges,
    steps: edges.length,
    terminology: {
      english: terminology.english,
      tamil: terminology.tamil,
      tanglish: terminology.tanglish,
      alternatives: terminology.alternatives,
      key: terminology.key,
      uncertain: terminology.uncertain,
    },
    explanation: {
      english: explainRoute({ path, terminology }, peopleById, 'english'),
      tamil: explainRoute({ path, terminology }, peopleById, 'tamil'),
      tanglish: explainRoute({ path, terminology }, peopleById, 'tanglish'),
    },
    confidence,
    caveats: [...caveats],
  };
  return route;
}

function emptyResult(personAId, personBId, peopleById, message) {
  const summary = (id) => {
    const p = peopleById.get(id);
    return {
      id: id || null,
      displayName: personName(p, id || 'Unknown'),
      photo: p?.photo || null,
      gender: p?.gender || null,
    };
  };
  return {
    found: false,
    personA: summary(personAId),
    personB: summary(personBId),
    primary: null,
    paternal: null,
    maternal: null,
    additional: [],
    allRoutes: [],
    sharedEdges: [],
    message: message || 'No known family connection found.',
  };
}

function analyzeRelationship(input = {}) {
  const {
    people = [], relationships = [], dictionary = DICTIONARY,
    options = {},
  } = input;

  const personAId = resolveRef(input.personA);
  const personBId = resolveRef(input.personB);
  const peopleById = buildPeopleById(people);

  if (!personAId || !personBId || !peopleById.has(personAId) || !peopleById.has(personBId)) {
    return emptyResult(personAId, personBId, peopleById, 'One or both people could not be found.');
  }

  const graph = buildGraph(people, relationships);
  const bfsOptions = {
    maxPaths: options.maxPaths || 200,
    maxDepth: options.maxDepth || 14,
  };
  const paths = findAllShortestPaths(graph, personAId, personBId, bfsOptions);

  if (!paths.length) {
    return emptyResult(personAId, personBId, peopleById, 'No known family connection found.');
  }

  // Collect the global shortest routes first, then run two independent,
  // lineage-constrained BFS searches. A maternal route is never dropped just
  // because a shorter paternal (or mixed) route exists.
  const bySignature = new Map();
  const addRoute = (pathEdges, lineage) => {
    const signature = pathSignature(pathEdges);
    if (bySignature.has(signature)) return;
    const route = buildRoute(pathEdges, bySignature.size, peopleById, dictionary,
      personAId, personBId, lineage);
    bySignature.set(signature, route);
  };
  paths.forEach((pathEdges) => addRoute(pathEdges, null));

  for (const lineage of ['paternal', 'maternal']) {
    const constrained = findAllShortestPaths(graph, personAId, personBId, {
      ...bfsOptions,
      lineage,
    });
    constrained
      .filter((pathEdges) => hasLineage(pathEdges, lineage))
      .slice(0, 20)
      .forEach((pathEdges) => addRoute(pathEdges, lineage));
  }

  const routes = [...bySignature.values()];
  routes.sort(compareRoutes);
  // Re-number after sorting so ids stay deterministic ('lineage|index').
  routes.forEach((route, index) => { route.id = `${route.lineage}|${index}`; });

  const shortestBy = (lineage) =>
    routes.filter((route) => route.lineage === lineage).sort(compareRoutes)[0] || null;

  const paternal = shortestBy('paternal');
  const maternal = shortestBy('maternal');
  const primary = paternal || maternal || routes[0] || null;

  const chosen = new Set([paternal?.id, maternal?.id, primary?.id].filter(Boolean));
  const additional = routes.filter((route) => !chosen.has(route.id)).sort(compareRoutes).slice(0, 12);

  const sharedEdges = paternal && maternal
    ? paternal.edges.map((e) => e.id).filter((id) => maternal.edges.some((e) => e.id === id))
    : [];

  const summary = (id) => {
    const p = peopleById.get(id);
    return {
      id,
      displayName: personName(p, id),
      photo: p?.photo || null,
      gender: p?.gender || null,
    };
  };

  return {
    found: true,
    personA: summary(personAId),
    personB: summary(personBId),
    primary,
    paternal,
    maternal,
    additional,
    allRoutes: routes.slice(0, 200),
    sharedEdges,
    message: 'Relationship found',
  };
}

/** Legacy convenience wrapper. */
function findRelationshipPath(people, relationships, personA, personB, dictionary) {
  const result = analyzeRelationship({ people, relationships, personA, personB, dictionary });
  return {
    path: result.primary ? result.primary.path : [],
    label: result.primary ? result.primary.terminology.english : result.message,
  };
}

module.exports = {
  buildGraph,
  findAllShortestPaths,
  classifyLineage,
  inferTerminology,
  explainRoute,
  analyzeRelationship,
  findRelationshipPath,
  interpretStep,
  normalizeEdge,
  buildPeopleById,
  COLORS,
};
