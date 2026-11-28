'use strict';

/**
 * Shared contract for the explicit Add Family Member flow.
 *
 * Every option resolves to real, typed parent/sibling/marriage hops. Uncle,
 * aunt, nephew, niece and cousin options never create shortcut relationship
 * rows: the engine derives them from the underlying lineage instead.
 */

const LINEAGE = { father: 'paternal', mother: 'maternal' };

const parentAnchor = (side, label, required = true, recordable = true) => ({
  role: 'parent', side, gender: side === 'father' ? 'male' : 'female',
  label, required, recordable,
});
const siblingAnchor = (gender, label, required = true) => ({
  role: 'sibling', side: null, gender, label, required, recordable: false,
});

const DEFINITIONS = {
  root: { label: 'First family member', group: 'Start', personGender: null, anchors: [] },

  father: {
    label: 'Father', group: 'Direct', personGender: 'male', anchors: [],
    hops: [{ from: 'person', to: 'subject', type: 'father', parentRole: 'father', lineage: 'paternal', kind: 'blood' }],
  },
  mother: {
    label: 'Mother', group: 'Direct', personGender: 'female', anchors: [],
    hops: [{ from: 'person', to: 'subject', type: 'mother', parentRole: 'mother', lineage: 'maternal', kind: 'blood' }],
  },
  husband: {
    label: 'Husband', group: 'Direct', personGender: 'male', anchors: [],
    hops: [{ from: 'person', to: 'subject', type: 'husband', parentRole: null, lineage: null, kind: 'marriage' }],
  },
  wife: {
    label: 'Wife', group: 'Direct', personGender: 'female', anchors: [],
    hops: [{ from: 'person', to: 'subject', type: 'wife', parentRole: null, lineage: null, kind: 'marriage' }],
  },
  grandfather: {
    label: 'Grandfather', group: 'Grandparents', personGender: 'male', requiresSide: true,
    anchors: [{ role: 'parent', side: null, dynamicSide: true, gender: 'male', label: 'Parent', required: true, recordable: true }],
  },
  grandmother: {
    label: 'Grandmother', group: 'Grandparents', personGender: 'female', requiresSide: true,
    anchors: [{ role: 'parent', side: null, dynamicSide: true, gender: 'female', label: 'Parent', required: true, recordable: true }],
  },

  son: {
    label: 'Son', group: 'Children', personGender: 'male',
    anchors: [parentAnchor('father', 'Other father', false, false), parentAnchor('mother', 'Other mother', false, false)],
  },
  daughter: {
    label: 'Daughter', group: 'Children', personGender: 'female',
    anchors: [parentAnchor('father', 'Other father', false, false), parentAnchor('mother', 'Other mother', false, false)],
  },
  brother: {
    label: 'Brother', group: 'Siblings', personGender: 'male',
    anchors: [parentAnchor('father', 'Shared father', false, false), parentAnchor('mother', 'Shared mother', false, false)],
  },
  sister: {
    label: 'Sister', group: 'Siblings', personGender: 'female',
    anchors: [parentAnchor('father', 'Shared father', false, false), parentAnchor('mother', 'Shared mother', false, false)],
  },

  fathersElderBrother: {
    label: "Father's Elder Brother", group: 'Uncle', personGender: 'male', side: 'father', age: 'elder',
    anchors: [parentAnchor('father', 'Father')],
  },
  fathersYoungerBrother: {
    label: "Father's Younger Brother", group: 'Uncle', personGender: 'male', side: 'father', age: 'younger',
    anchors: [parentAnchor('father', 'Father')],
  },
  mothersBrother: {
    label: "Mother's Brother", group: 'Uncle', personGender: 'male', side: 'mother',
    anchors: [parentAnchor('mother', 'Mother')],
  },
  fathersSister: {
    label: "Father's Sister", group: 'Aunt', personGender: 'female', side: 'father',
    anchors: [parentAnchor('father', 'Father')],
  },
  mothersElderSister: {
    label: "Mother's Elder Sister", group: 'Aunt', personGender: 'female', side: 'mother', age: 'elder',
    anchors: [parentAnchor('mother', 'Mother')],
  },
  mothersYoungerSister: {
    label: "Mother's Younger Sister", group: 'Aunt', personGender: 'female', side: 'mother', age: 'younger',
    anchors: [parentAnchor('mother', 'Mother')],
  },

  brothersSon: {
    label: "Brother's Son", group: 'Nephew & Niece', personGender: 'male', side: 'father',
    anchors: [siblingAnchor('male', 'Brother')],
  },
  brothersDaughter: {
    label: "Brother's Daughter", group: 'Nephew & Niece', personGender: 'female', side: 'father',
    anchors: [siblingAnchor('male', 'Brother')],
  },
  sistersSon: {
    label: "Sister's Son", group: 'Nephew & Niece', personGender: 'male', side: 'mother',
    anchors: [siblingAnchor('female', 'Sister')],
  },
  sistersDaughter: {
    label: "Sister's Daughter", group: 'Nephew & Niece', personGender: 'female', side: 'mother',
    anchors: [siblingAnchor('female', 'Sister')],
  },

  fathersBrothersSon: {
    label: "Father's Brother's Son", group: 'Cousins', personGender: 'male', side: 'father',
    anchors: [parentAnchor('father', 'Father'), siblingAnchor('male', "Father's Brother")],
  },
  fathersBrothersDaughter: {
    label: "Father's Brother's Daughter", group: 'Cousins', personGender: 'female', side: 'father',
    anchors: [parentAnchor('father', 'Father'), siblingAnchor('male', "Father's Brother")],
  },
  fathersSistersSon: {
    label: "Father's Sister's Son", group: 'Cousins', personGender: 'male', side: 'father',
    anchors: [parentAnchor('father', 'Father'), siblingAnchor('female', "Father's Sister")],
  },
  fathersSistersDaughter: {
    label: "Father's Sister's Daughter", group: 'Cousins', personGender: 'female', side: 'father',
    anchors: [parentAnchor('father', 'Father'), siblingAnchor('female', "Father's Sister")],
  },
  mothersBrothersSon: {
    label: "Mother's Brother's Son", group: 'Cousins', personGender: 'male', side: 'mother',
    anchors: [parentAnchor('mother', 'Mother'), siblingAnchor('male', "Mother's Brother")],
  },
  mothersBrothersDaughter: {
    label: "Mother's Brother's Daughter", group: 'Cousins', personGender: 'female', side: 'mother',
    anchors: [parentAnchor('mother', 'Mother'), siblingAnchor('male', "Mother's Brother")],
  },
  mothersSistersSon: {
    label: "Mother's Sister's Son", group: 'Cousins', personGender: 'male', side: 'mother',
    anchors: [parentAnchor('mother', 'Mother'), siblingAnchor('female', "Mother's Sister")],
  },
  mothersSistersDaughter: {
    label: "Mother's Sister's Daughter", group: 'Cousins', personGender: 'female', side: 'mother',
    anchors: [parentAnchor('mother', 'Mother'), siblingAnchor('female', "Mother's Sister")],
  },
};

const KEY_LOOKUP = Object.keys(DEFINITIONS).reduce((lookup, key) => {
  lookup[key.toLowerCase()] = key;
  return lookup;
}, {});

function normalizeRelationKey(value) {
  const raw = String(value || '').trim();
  return KEY_LOOKUP[raw.toLowerCase()] || raw.toLowerCase();
}

const hop = (from, to, type, parentRole, lineage, kind, extra = {}) => ({
  from, to, type, parentRole, lineage, kind, ...extra,
});

function parentTypeFor(gender) {
  if (gender === 'male') return 'father';
  if (gender === 'female') return 'mother';
  return 'parent';
}

/** Resolve a request into a concrete, atomically writable set of typed hops. */
function buildPlan(relation, options = {}) {
  const key = normalizeRelationKey(relation);
  const definition = DEFINITIONS[key];
  if (!definition) return null;

  const side = String(options.relationSide || definition.side || '').toLowerCase() || null;
  const age = String(options.relationAge || definition.age || '').toLowerCase() || null;
  const subjectGender = options.subjectGender || null;
  const anchors = (definition.anchors || []).map((anchor, index) => ({
    ...anchor,
    index,
    side: anchor.dynamicSide ? side : anchor.side || null,
  }));

  let hops = definition.hops ? definition.hops.map((item) => ({ ...item })) : [];
  let updates = [];

  if (key === 'grandfather' || key === 'grandmother') {
    hops = [
      hop('anchor:0', 'subject', 'sideRole', 'side', 'sideLineage', 'blood', { optional: true, skipDuplicate: true }),
      hop('person', 'anchor:0', key, 'side', 'sideLineage', 'blood'),
    ];
  } else if (key === 'son' || key === 'daughter') {
    const subjectType = parentTypeFor(subjectGender);
    hops = [
      hop('subject', 'person', subjectType,
        subjectType === 'parent' ? null : subjectType,
        subjectType === 'parent' ? 'other' : LINEAGE[subjectType], 'blood',
        { skipRole: subjectType }),
      ...anchors.map((anchor) => hop(`anchor:${anchor.index}`, 'person', 'sideRole', 'side', 'sideLineage', 'blood', {
        optional: true,
        skipDuplicate: true,
      })),
    ];
  } else if (key === 'brother' || key === 'sister') {
    hops = [
      ...anchors.map((anchor) => hop(`anchor:${anchor.index}`, 'subject', 'sideRole', 'side', 'sideLineage', 'blood', {
        optional: true, skipDuplicate: true,
      })),
      ...anchors.map((anchor) => hop(`anchor:${anchor.index}`, 'person', 'sideRole', 'side', 'sideLineage', 'blood', {
        optional: true, skipDuplicate: true,
      })),
      hop('person', 'subject', 'sibling', null, null, 'blood', { when: 'no-anchors' }),
    ];
    if (['elder', 'younger'].includes(age)) {
      updates = [{ person: 'person', relativeTo: 'subject', age }];
    }
  } else if (definition.group === 'Uncle' || definition.group === 'Aunt') {
    hops = [
      hop('anchor:0', 'subject', 'sideRole', 'side', 'sideLineage', 'blood', { optional: true, skipDuplicate: true }),
      hop('person', 'anchor:0', 'sibling', null, null, 'blood', { skipSiblingLink: ['person', 'anchor:0'] }),
    ];
    if (['elder', 'younger'].includes(age)) {
      updates = [{ person: 'person', relativeTo: 'anchor:0', age }];
    }
  } else if (definition.group === 'Nephew & Niece') {
    const siblingType = parentTypeFor(anchors[0].gender);
    hops = [
      hop('anchor:0', 'subject', 'sibling', null, null, 'blood', { skipSiblingLink: ['anchor:0', 'subject'] }),
      hop('anchor:0', 'person', siblingType, siblingType === 'parent' ? null : siblingType,
        LINEAGE[siblingType] || 'other', 'blood'),
    ];
  } else if (definition.group === 'Cousins') {
    const parentSibling = anchors[1];
    const siblingType = parentSibling.gender === 'female' ? 'sister'
      : parentSibling.gender === 'male' ? 'brother' : 'sibling';
    const cousinParentType = parentTypeFor(parentSibling.gender);
    hops = [
      hop('anchor:0', 'subject', 'sideRole', 'side', 'sideLineage', 'blood', { optional: true, skipDuplicate: true }),
      hop('anchor:1', 'anchor:0', siblingType, null, null, 'blood', { skipSiblingLink: ['anchor:1', 'anchor:0'] }),
      hop('anchor:1', 'person', cousinParentType,
        cousinParentType === 'parent' ? null : cousinParentType,
        LINEAGE[cousinParentType] || 'other', 'blood'),
    ];
  }

  return {
    key,
    label: definition.label,
    group: definition.group,
    personGender: definition.personGender,
    requiresSide: Boolean(definition.requiresSide),
    side,
    age,
    anchors,
    hops,
    updates,
  };
}

module.exports = {
  LINEAGE,
  DEFINITIONS,
  RELATION_KEYS: Object.keys(DEFINITIONS),
  normalizeRelationKey,
  buildPlan,
  parentTypeFor,
};
