const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

const person = (originalName, gender, x, y, extra = {}) => ({
  id: uid(),
  originalName,
  nickname: '',
  gender,
  birthDate: null,
  birthOrder: null,
  position: { x, y },
  isUnknown: false,
  verified: false,
  notes: '',
  contact: {},
  ...extra,
});

const rel = (personA, personB, relationshipType, extra = {}) => ({
  id: uid(),
  personA: personA.id,
  personB: personB.id,
  relationshipType,
  kind: extra.kind || 'blood',
  verified: false,
  ...extra,
});

function nuclearFamily() {
  const father = person('Father', 'male', 420, 60);
  const mother = person('Mother', 'female', 760, 60);
  const childA = person('Child A', 'male', 420, 340);
  const childB = person('Child B', 'female', 760, 340);
  return {
    id: 'nuclear',
    label: 'Nuclear family',
    description: 'Two parents and their children — a clean starting point.',
    people: [father, mother, childA, childB],
    relationships: [
      rel(father, mother, 'spouse', { kind: 'marriage' }),
      rel(father, childA, 'father', { parentRole: 'father', lineage: 'paternal' }),
      rel(mother, childA, 'mother', { parentRole: 'mother', lineage: 'maternal' }),
      rel(father, childB, 'father', { parentRole: 'father', lineage: 'paternal' }),
      rel(mother, childB, 'mother', { parentRole: 'mother', lineage: 'maternal' }),
    ],
  };
}

function threeGenerations() {
  const grandfather = person('Grandfather', 'male', 240, 40);
  const grandmother = person('Grandmother', 'female', 580, 40);
  const father = person('Father', 'male', 400, 280);
  const aunt = person('Aunt', 'female', 720, 280);
  const child = person('Child', 'female', 400, 520);
  return {
    id: 'three-generations',
    label: 'Three generations',
    description: 'Grandparents, siblings and the next generation.',
    people: [grandfather, grandmother, father, aunt, child],
    relationships: [
      rel(grandfather, grandmother, 'spouse', { kind: 'marriage' }),
      rel(grandfather, father, 'father', { parentRole: 'father', lineage: 'paternal' }),
      rel(grandmother, father, 'mother', { parentRole: 'mother', lineage: 'maternal' }),
      rel(grandfather, aunt, 'father', { parentRole: 'father', lineage: 'paternal' }),
      rel(grandmother, aunt, 'mother', { parentRole: 'mother', lineage: 'maternal' }),
      rel(father, child, 'father', { parentRole: 'father', lineage: 'paternal' }),
    ],
  };
}

export const TREE_TEMPLATES = [nuclearFamily(), threeGenerations()];

export default TREE_TEMPLATES;
