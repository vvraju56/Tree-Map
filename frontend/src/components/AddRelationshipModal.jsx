import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Search, UserRound, UserPlus, ArrowLeft,
  CheckCircle2, AlertCircle, Mars, Venus,
} from 'lucide-react';

/** Blank form controls mean "not stated", not an invalid database value. */
function cleanPersonForm(form) {
  const cleaned = { ...form };
  if (!cleaned.birthDate) cleaned.birthDate = null;
  if (cleaned.birthOrder === '' || cleaned.birthOrder === undefined) cleaned.birthOrder = null;
  else if (cleaned.birthOrder !== null) cleaned.birthOrder = Number(cleaned.birthOrder);
  if (!cleaned.instagramUsername) cleaned.instagramUsername = null;
  return cleaned;
}

const anchor = (role, side, label, gender, options = {}) => ({
  role, side, label, gender, optional: false, recordable: false, ...options,
});

const RELATIONS = {
  root: { label: 'First family member', group: 'Start', gender: '', anchors: [] },

  father: { label: 'Father', group: 'Direct', gender: 'male', anchors: [] },
  mother: { label: 'Mother', group: 'Direct', gender: 'female', anchors: [] },
  husband: { label: 'Husband', group: 'Direct', gender: 'male', anchors: [] },
  wife: { label: 'Wife', group: 'Direct', gender: 'female', anchors: [] },
  grandfather: {
    label: 'Grandfather', group: 'Grandparents', gender: 'male', requiresSide: true,
    anchors: [anchor('parent', null, 'Parent', 'male', { recordable: true })],
  },
  grandmother: {
    label: 'Grandmother', group: 'Grandparents', gender: 'female', requiresSide: true,
    anchors: [anchor('parent', null, 'Parent', 'female', { recordable: true })],
  },

  son: {
    label: 'Son', group: 'Children', gender: 'male',
    anchors: [
      anchor('parent', 'father', 'Other father', 'male', { optional: true }),
      anchor('parent', 'mother', 'Other mother', 'female', { optional: true }),
    ],
  },
  daughter: {
    label: 'Daughter', group: 'Children', gender: 'female',
    anchors: [
      anchor('parent', 'father', 'Other father', 'male', { optional: true }),
      anchor('parent', 'mother', 'Other mother', 'female', { optional: true }),
    ],
  },
  brother: {
    label: 'Brother', group: 'Siblings', gender: 'male', hasAge: true,
    anchors: [
      anchor('parent', 'father', 'Shared father', 'male', { optional: true }),
      anchor('parent', 'mother', 'Shared mother', 'female', { optional: true }),
    ],
  },
  sister: {
    label: 'Sister', group: 'Siblings', gender: 'female', hasAge: true,
    anchors: [
      anchor('parent', 'father', 'Shared father', 'male', { optional: true }),
      anchor('parent', 'mother', 'Shared mother', 'female', { optional: true }),
    ],
  },

  fathersElderBrother: {
    label: "Father's Elder Brother", tamil: 'பெரியப்பா · Periyappa', group: 'Uncle', gender: 'male', side: 'father', age: 'elder',
    anchors: [anchor('parent', 'father', 'Father', 'male', { recordable: true })],
  },
  fathersYoungerBrother: {
    label: "Father's Younger Brother", tamil: 'சித்தப்பா · Chithappa', group: 'Uncle', gender: 'male', side: 'father', age: 'younger',
    anchors: [anchor('parent', 'father', 'Father', 'male', { recordable: true })],
  },
  mothersBrother: {
    label: "Mother's Brother", tamil: 'மாமா · Mama', group: 'Uncle', gender: 'male', side: 'mother',
    anchors: [anchor('parent', 'mother', 'Mother', 'female', { recordable: true })],
  },
  fathersSister: {
    label: "Father's Sister", tamil: 'அத்தை · Athai', group: 'Aunt', gender: 'female', side: 'father',
    anchors: [anchor('parent', 'father', 'Father', 'male', { recordable: true })],
  },
  mothersElderSister: {
    label: "Mother's Elder Sister", tamil: 'பெரியம்மா · Periyamma', group: 'Aunt', gender: 'female', side: 'mother', age: 'elder',
    anchors: [anchor('parent', 'mother', 'Mother', 'female', { recordable: true })],
  },
  mothersYoungerSister: {
    label: "Mother's Younger Sister", tamil: 'சித்தி · Chithi', group: 'Aunt', gender: 'female', side: 'mother', age: 'younger',
    anchors: [anchor('parent', 'mother', 'Mother', 'female', { recordable: true })],
  },

  brothersSon: {
    label: "Brother's Son", group: 'Nephew & Niece', gender: 'male', side: 'father',
    anchors: [anchor('sibling', null, 'Brother', 'male')],
  },
  brothersDaughter: {
    label: "Brother's Daughter", group: 'Nephew & Niece', gender: 'female', side: 'father',
    anchors: [anchor('sibling', null, 'Brother', 'male')],
  },
  sistersSon: {
    label: "Sister's Son", group: 'Nephew & Niece', gender: 'male', side: 'mother',
    anchors: [anchor('sibling', null, 'Sister', 'female')],
  },
  sistersDaughter: {
    label: "Sister's Daughter", group: 'Nephew & Niece', gender: 'female', side: 'mother',
    anchors: [anchor('sibling', null, 'Sister', 'female')],
  },

  fathersBrothersSon: {
    label: "Father's Brother's Son", group: 'Cousins', gender: 'male', side: 'father',
    anchors: [
      anchor('parent', 'father', 'Father', 'male', { recordable: true }),
      anchor('sibling', null, "Father's Brother", 'male'),
    ],
  },
  fathersBrothersDaughter: {
    label: "Father's Brother's Daughter", group: 'Cousins', gender: 'female', side: 'father',
    anchors: [
      anchor('parent', 'father', 'Father', 'male', { recordable: true }),
      anchor('sibling', null, "Father's Brother", 'male'),
    ],
  },
  fathersSistersSon: {
    label: "Father's Sister's Son", group: 'Cousins', gender: 'male', side: 'father',
    anchors: [
      anchor('parent', 'father', 'Father', 'male', { recordable: true }),
      anchor('sibling', null, "Father's Sister", 'female'),
    ],
  },
  fathersSistersDaughter: {
    label: "Father's Sister's Daughter", group: 'Cousins', gender: 'female', side: 'father',
    anchors: [
      anchor('parent', 'father', 'Father', 'male', { recordable: true }),
      anchor('sibling', null, "Father's Sister", 'female'),
    ],
  },
  mothersBrothersSon: {
    label: "Mother's Brother's Son", group: 'Cousins', gender: 'male', side: 'mother',
    anchors: [
      anchor('parent', 'mother', 'Mother', 'female', { recordable: true }),
      anchor('sibling', null, "Mother's Brother", 'male'),
    ],
  },
  mothersBrothersDaughter: {
    label: "Mother's Brother's Daughter", group: 'Cousins', gender: 'female', side: 'mother',
    anchors: [
      anchor('parent', 'mother', 'Mother', 'female', { recordable: true }),
      anchor('sibling', null, "Mother's Brother", 'male'),
    ],
  },
  mothersSistersSon: {
    label: "Mother's Sister's Son", group: 'Cousins', gender: 'male', side: 'mother',
    anchors: [
      anchor('parent', 'mother', 'Mother', 'female', { recordable: true }),
      anchor('sibling', null, "Mother's Sister", 'female'),
    ],
  },
  mothersSistersDaughter: {
    label: "Mother's Sister's Daughter", group: 'Cousins', gender: 'female', side: 'mother',
    anchors: [
      anchor('parent', 'mother', 'Mother', 'female', { recordable: true }),
      anchor('sibling', null, "Mother's Sister", 'female'),
    ],
  },
};

const RELATION_GROUPS = [
  { label: 'Direct & grandparents', keys: ['father', 'mother', 'husband', 'wife', 'grandfather', 'grandmother'] },
  { label: 'Children', keys: ['son', 'daughter'] },
  { label: 'Siblings', keys: ['brother', 'sister'] },
  { label: 'Uncle', keys: ['fathersElderBrother', 'fathersYoungerBrother', 'mothersBrother'] },
  { label: 'Aunt', keys: ['fathersSister', 'mothersElderSister', 'mothersYoungerSister'] },
  { label: 'Nephew & niece', keys: ['brothersSon', 'brothersDaughter', 'sistersSon', 'sistersDaughter'] },
  { label: 'Cousins', keys: Object.keys(RELATIONS).filter((key) => RELATIONS[key].group === 'Cousins') },
];

const SIDE_OPTIONS = [
  { value: 'father', gender: 'male', label: "Father's Father", short: 'paternal grandfather' },
  { value: 'father', gender: 'female', label: "Father's Mother", short: 'paternal grandmother' },
  { value: 'mother', gender: 'male', label: "Mother's Father", short: 'maternal grandfather' },
  { value: 'mother', gender: 'female', label: "Mother's Mother", short: 'maternal grandmother' },
];

const labelOf = (person) => person?.originalName || person?.nickname || person?.displayName || 'Unnamed';

function emptyPersonForm(gender = '') {
  return {
    originalName: '', nickname: '', gender, birthDate: '', birthOrder: '',
    instagramUsername: '', notes: '',
  };
}

function newAnchorState(definition) {
  return {
    mode: definition.optional ? 'skip' : 'existing',
    selectedId: '',
    form: emptyPersonForm(definition.gender || ''),
    query: '',
  };
}

function GenderButtons({ value, onChange }) {
  const options = [
    { value: 'male', label: 'Male', Icon: Mars },
    { value: 'female', label: 'Female', Icon: Venus },
    { value: 'other', label: 'Other', Icon: UserRound },
    { value: '', label: 'Not stated', Icon: UserRound },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      {options.map(({ value: option, label, Icon }) => (
        <button
          key={label}
          type="button"
          onClick={() => onChange(option)}
          className="btn-ghost !justify-center !px-2 !py-1.5 !text-[11px]"
          style={value === option ? { background: 'rgba(59,130,246,.18)', borderColor: 'rgba(59,130,246,.5)', color: '#fff' } : undefined}
          aria-pressed={value === option}
        >
          <Icon size={13} /> {label}
        </button>
      ))}
    </div>
  );
}

function PersonFields({ form, onChange, title }) {
  const update = (patch) => onChange({ ...form, ...patch });
  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-white">{title}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <input
          className="input-dark"
          value={form.originalName}
          onChange={(e) => update({ originalName: e.target.value })}
          placeholder="Original name"
          aria-label={`${title} original name`}
        />
        <input
          className="input-dark"
          value={form.nickname}
          onChange={(e) => update({ nickname: e.target.value })}
          placeholder="Nickname (optional)"
          aria-label={`${title} nickname`}
        />
      </div>
      <GenderButtons value={form.gender} onChange={(gender) => update({ gender })} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <input
          type="date"
          className="input-dark"
          value={form.birthDate}
          onChange={(e) => update({ birthDate: e.target.value })}
          aria-label={`${title} date of birth`}
        />
        <input
          type="number"
          className="input-dark"
          value={form.birthOrder}
          onChange={(e) => update({ birthOrder: e.target.value === '' ? '' : Number(e.target.value) })}
          placeholder="Birth order (optional)"
          aria-label={`${title} birth order`}
        />
      </div>
      <input
        className="input-dark"
        value={form.instagramUsername}
        onChange={(e) => update({ instagramUsername: e.target.value })}
        placeholder="Instagram username (optional, manual only)"
        aria-label={`${title} Instagram username`}
      />
      <textarea
        className="input-dark resize-none"
        rows={2}
        value={form.notes}
        onChange={(e) => update({ notes: e.target.value })}
        placeholder="Notes (optional)"
        aria-label={`${title} notes`}
      />
      <p className="text-[11px] muted-text">No placeholder person is created. The name you enter is saved exactly as entered. Instagram is never scraped or used to infer relationships.</p>
    </div>
  );
}

function PersonSearch({ label, people, value, onChange, exclude = [], query, setQuery }) {
  const [open, setOpen] = useState(false);
  const selected = people.find((person) => String(person.id) === String(value));
  const results = useMemo(() => {
    const term = query.trim().toLowerCase().replace(/^@/, '');
    return people
      .filter((person) => !exclude.some((id) => String(id) === String(person.id)))
      .filter((person) => !term
        || labelOf(person).toLowerCase().includes(term)
        || person.instagramUsername?.toLowerCase().includes(term))
      .slice(0, 25);
  }, [people, exclude, query]);

  return (
    <div className="relative">
      <label className="label-dark">{label}</label>
      <div className="relative">
        <Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          className="input-dark !pl-9"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          placeholder={selected ? labelOf(selected) : 'Search name or Instagram username…'}
          aria-label={label}
        />
      </div>
      {selected && <p className="text-[11px] mt-1.5" style={{ color: '#93c5fd' }}>Selected: {labelOf(selected)}</p>}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
            className="absolute z-20 left-0 right-0 mt-1 max-h-44 overflow-auto glass-card p-1.5"
          >
            {results.length ? results.map((person) => (
              <button
                key={person.id}
                type="button"
                className="w-full flex items-center gap-2 px-2 py-2 rounded-lg text-left text-xs hover:bg-white/10"
                onClick={() => { onChange(person.id); setQuery(''); setOpen(false); }}
                aria-label={`Select ${labelOf(person)}`}
              >
                {person.photo ? <img src={person.photo} alt="" className="w-6 h-6 rounded-full object-cover" /> : <UserRound size={14} color="#3b82f6" />}
                <span className="truncate text-white">{labelOf(person)}</span>
                {person.instagramUsername && <span className="text-[9px] muted-text">@{person.instagramUsername}</span>}
                {person.isUnknown && <span className="text-[9px] px-1 rounded bg-white/10 muted-text">Legacy placeholder</span>}
              </button>
            )) : <p className="px-2 py-3 text-xs muted-text">No matching family members</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AnchorEditor({
  definition, state, onChange, people, subjectId, personId, otherIds, recordedParents,
}) {
  const setMode = (mode) => onChange({ ...state, mode });
  const modes = [];
  if (definition.optional) modes.push({ value: 'skip', label: 'Not known' });
  if (definition.recordable && recordedParents.length === 1) modes.push({ value: 'recorded', label: 'Use recorded' });
  modes.push({ value: 'existing', label: 'Select existing' });
  modes.push({ value: 'new', label: 'Create new' });

  return (
    <div className="p-3 rounded-2xl space-y-3" style={{ background: 'rgba(255,255,255,.035)', border: '1px solid rgba(255,255,255,.08)' }}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-white">
          {definition.label}{definition.optional ? ' (optional)' : ''}
        </p>
        <p className="text-[10px] muted-text">{definition.side ? `${definition.side}'s side` : 'shared link'}</p>
      </div>
      {definition.optional && (
        <p className="text-[11px] muted-text">Leave this not known when the information was not provided. KinMap will not create a guess.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {modes.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onClick={() => setMode(value)}
            className="btn-ghost !text-[11px]"
            style={state.mode === value ? { borderColor: '#3b82f6', color: '#fff', background: 'rgba(59,130,246,.18)' } : undefined}
            aria-pressed={state.mode === value}
          >
            {label}
          </button>
        ))}
      </div>
      {state.mode === 'recorded' && recordedParents.length === 1 && (
        <p className="text-[11px]" style={{ color: '#93c5fd' }}>Recorded: {labelOf(recordedParents[0])}</p>
      )}
      {state.mode === 'existing' && (
        <PersonSearch
          label={`Select the ${definition.label}`}
          people={people}
          value={state.selectedId}
          onChange={(selectedId) => onChange({ ...state, selectedId })}
          exclude={[subjectId, personId, ...otherIds].filter(Boolean)}
          query={state.query}
          setQuery={(query) => onChange({ ...state, query })}
        />
      )}
      {state.mode === 'new' && (
        <PersonFields
          form={state.form}
          onChange={(form) => onChange({ ...state, form })}
          title={`New ${definition.label}`}
        />
      )}
    </div>
  );
}

export default function AddRelationshipModal({
  isOpen, onClose, onSave, people = [], relationships = [],
  saving = false, initialSubjectId = null,
}) {
  const isRoot = people.length === 0;
  const [relation, setRelation] = useState(isRoot ? 'root' : '');
  const [side, setSide] = useState('father');
  const [subjectId, setSubjectId] = useState(initialSubjectId || people[0]?.id || '');
  const [personMode, setPersonMode] = useState(isRoot ? 'new' : 'existing');
  const [selectedPersonId, setSelectedPersonId] = useState('');
  const [newPerson, setNewPerson] = useState(emptyPersonForm());
  const [anchorStates, setAnchorStates] = useState([]);
  const [age, setAge] = useState('');
  const [subjectQuery, setSubjectQuery] = useState('');
  const [personQuery, setPersonQuery] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const modalRef = useRef(null);

  const config = RELATIONS[relation] || null;
  const isGrandparent = Boolean(config?.requiresSide);
  const activeSide = config?.side || (isGrandparent ? side : null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const timer = setTimeout(() => modalRef.current?.querySelector('input')?.focus(), 80);
    return () => { document.removeEventListener('keydown', onKey); clearTimeout(timer); };
  }, [isOpen, onClose]);

  const recordedParentsFor = (parentSide) => {
    if (!parentSide || !subjectId) return [];
    return relationships.filter((rel) => (
      String(rel.personB || rel.target) === String(subjectId)
      && (String(rel.parentRole) === parentSide || String(rel.relationshipType || rel.type) === parentSide)
    )).map((rel) => {
      const id = rel.personA || rel.source;
      return people.find((person) => String(person.id) === String(id)) || { id, displayName: 'Recorded parent' };
    });
  };

  const chooseRelation = (key) => {
    const chosen = RELATIONS[key];
    if (!chosen) return;
    setRelation(key);
    setSide('father');
    setAge(chosen.age || '');
    setPersonMode('existing');
    setSelectedPersonId('');
    setNewPerson(emptyPersonForm(chosen.gender || ''));
    setAnchorStates((chosen.anchors || []).map(newAnchorState));
    setConfirmed(false);
    setError('');
  };

  const subject = people.find((person) => String(person.id) === String(subjectId));
  const relative = personMode === 'existing'
    ? people.find((person) => String(person.id) === String(selectedPersonId))
    : newPerson;
  const sideOption = SIDE_OPTIONS.find((option) => option.value === side && (
    (relation === 'grandfather' && option.gender === 'male')
    || (relation === 'grandmother' && option.gender === 'female')
  ));
  const summaryRelation = isGrandparent && sideOption
    ? `${sideOption.label} (${sideOption.short})`
    : config?.label || relation;

  const setAnchorState = (index, state) => {
    setAnchorStates((current) => current.map((item, itemIndex) => (itemIndex === index ? state : item)));
    setConfirmed(false);
  };

  const submit = (event) => {
    event.preventDefault();
    setError('');
    if (!config) { setError('Choose the relationship you want to add.'); return; }
    if (!confirmed) { setError('Confirm the relationship before saving.'); return; }

    if (relation === 'root') {
      if (!newPerson.originalName.trim() && !newPerson.nickname.trim()) {
        setError('Enter a name for the first family member.'); return;
      }
      onSave({ relation: 'root', rootPerson: cleanPersonForm(newPerson) });
      return;
    }

    if (!subjectId) { setError('Choose the person this relationship belongs to.'); return; }
    if (personMode === 'existing' && !selectedPersonId) { setError('Select an existing family member.'); return; }
    if (personMode === 'new' && !newPerson.originalName.trim() && !newPerson.nickname.trim()) {
      setError('Enter a name for the new family member.'); return;
    }
    if (String(selectedPersonId) === String(subjectId)) {
      setError('A person cannot be related to themselves.'); return;
    }
    if (isGrandparent && !sideOption) {
      setError('Choose which side of the family this grandparent belongs to.'); return;
    }
    if (config.hasAge && !['elder', 'younger', ''].includes(age)) {
      setError('Choose elder or younger only when it was explicitly provided.'); return;
    }

    const chosenAnchorIds = new Set();
    const anchorSpecs = (config.anchors || []).map((definition, index) => {
      const resolved = {
        ...definition,
        side: definition.side || (isGrandparent ? side : null),
      };
      const state = anchorStates[index] || newAnchorState(resolved);
      if (resolved.optional && state.mode === 'skip') return null;
      if (state.mode === 'recorded') {
        if (recordedParentsFor(resolved.side).length !== 1) {
          throw new Error(`Select or create the ${resolved.label} before saving.`);
        }
        return { role: resolved.role, side: resolved.side, spec: { recorded: true } };
      }
      if (state.mode === 'existing') {
        if (!state.selectedId) throw new Error(`Select the ${resolved.label}.`);
        if (String(state.selectedId) === String(subjectId) || String(state.selectedId) === String(selectedPersonId)) {
          throw new Error(`Choose a different person for ${resolved.label}.`);
        }
        if (chosenAnchorIds.has(String(state.selectedId))) {
          throw new Error(`The same person cannot fill two roles in one relationship.`);
        }
        chosenAnchorIds.add(String(state.selectedId));
        return { role: resolved.role, side: resolved.side, spec: { personId: state.selectedId } };
      }
      if (!state.form.originalName.trim() && !state.form.nickname.trim()) {
        throw new Error(`Enter a name for ${resolved.label}.`);
      }
      return {
        role: resolved.role,
        side: resolved.side,
        spec: {
          newPerson: {
            ...cleanPersonForm(state.form),
            gender: state.form.gender || resolved.gender || '',
            side: resolved.side || undefined,
          },
        },
      };
    });

    const person = personMode === 'existing'
      ? { personId: selectedPersonId }
      : { newPerson: { ...cleanPersonForm(newPerson), gender: newPerson.gender || config.gender || '' } };

    onSave({
      relation,
      subjectId,
      relationSide: activeSide || undefined,
      relationAge: age || config.age || undefined,
      person,
      anchors: anchorSpecs,
    });
  };

  const runSubmit = (event) => {
    try {
      submit(event);
    } catch (submitError) {
      setError(submitError.message || 'Check the relationship details and try again.');
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button type="button" aria-label="Close dialog" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />
          <motion.div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-label={isRoot ? 'Add first family member' : 'Add family member relationship'}
            initial={{ opacity: 0, y: 34, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: .98 }}
            className="relative w-full sm:max-w-2xl max-h-[94vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7"
          >
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-semibold text-gradient">{isRoot ? 'Add the first family member' : relation ? 'Add family member' : 'Add a relationship'}</h2>
                <p className="text-xs muted-text mt-1">
                  {isRoot
                    ? 'Start your tree with one real person. No placeholder people are created.'
                    : relation
                      ? 'Select existing people or add new ones, then save the real underlying connections.'
                      : 'Choose how the new person is related to your family.'}
                </p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            <form onSubmit={runSubmit} className="space-y-4">
              {!relation && !isRoot && (
                <>
                  {RELATION_GROUPS.map((group) => (
                    <section key={group.label} className="space-y-2">
                      <p className="label-dark">{group.label}</p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {group.keys.map((key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => chooseRelation(key)}
                            className="btn-ghost !justify-center !py-2.5 !text-[11px] flex-col gap-0.5"
                            aria-label={`Add ${RELATIONS[key].label}`}
                          >
                            <UserRound size={16} color="#3b82f6" />
                            <span className="text-center leading-tight">{RELATIONS[key].label}</span>
                            {RELATIONS[key].tamil && <span className="text-[9px] muted-text">{RELATIONS[key].tamil}</span>}
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                  <p className="text-[11px] muted-text">Every option saves real parent, sibling or spouse links. Uncle, aunt, nephew, niece and cousin relationships are derived from that lineage — never stored as unrelated shortcuts.</p>
                  <div className="flex justify-end pt-2">
                    <button type="button" onClick={onClose} className="btn-ghost">Cancel</button>
                  </div>
                </>
              )}

              {relation && (
                <>
                  {!isRoot && (
                    <button type="button" onClick={() => { setRelation(''); setConfirmed(false); setError(''); }} className="btn-ghost !py-1.5 !text-[11px]">
                      <ArrowLeft size={13} /> Change relationship
                    </button>
                  )}

                  {isGrandparent && (
                    <div className="p-3 rounded-2xl" style={{ background: 'rgba(59,130,246,.07)', border: '1px solid rgba(59,130,246,.22)' }}>
                      <p className="label-dark mb-2">Which side of the family?</p>
                      <div className="grid grid-cols-2 gap-2">
                        {SIDE_OPTIONS.filter((option) => (
                          relation === 'grandfather' ? option.gender === 'male' : option.gender === 'female'
                        )).map((option) => (
                          <button
                            key={`${option.value}-${option.label}`}
                            type="button"
                            onClick={() => { setSide(option.value); setConfirmed(false); }}
                            className="btn-ghost !justify-center !text-[11px]"
                            style={side === option.value ? { borderColor: '#3b82f6', color: '#fff', background: 'rgba(59,130,246,.18)' } : undefined}
                            aria-pressed={side === option.value}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!isRoot && (
                    <PersonSearch
                      label="Whose family member is this?"
                      people={people}
                      value={subjectId}
                      onChange={(id) => { setSubjectId(id); setConfirmed(false); }}
                      exclude={[]}
                      query={subjectQuery}
                      setQuery={setSubjectQuery}
                    />
                  )}

                  {isRoot ? (
                    <PersonFields form={newPerson} onChange={(form) => { setNewPerson(form); setConfirmed(false); }} title="New family member" />
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => { setPersonMode('existing'); setConfirmed(false); }} className="btn-ghost !text-[11px]" style={personMode === 'existing' ? { borderColor: '#3b82f6', color: '#fff' } : undefined} aria-pressed={personMode === 'existing'}>
                          <Search size={13} /> Select existing person
                        </button>
                        <button type="button" onClick={() => { setPersonMode('new'); setConfirmed(false); }} className="btn-ghost !text-[11px]" style={personMode === 'new' ? { borderColor: '#3b82f6', color: '#fff' } : undefined} aria-pressed={personMode === 'new'}>
                          <UserPlus size={13} /> Create new family member
                        </button>
                      </div>

                      {personMode === 'existing' ? (
                        <PersonSearch
                          label={`Select the ${summaryRelation}`}
                          people={people}
                          value={selectedPersonId}
                          onChange={(id) => { setSelectedPersonId(id); setConfirmed(false); }}
                          exclude={[subjectId]}
                          query={personQuery}
                          setQuery={setPersonQuery}
                        />
                      ) : (
                        <PersonFields form={newPerson} onChange={(form) => { setNewPerson(form); setConfirmed(false); }} title={`New ${summaryRelation}`} />
                      )}

                      {config.hasAge && (
                        <div className="p-3 rounded-2xl space-y-2" style={{ background: 'rgba(239,68,68,.06)', border: '1px solid rgba(239,68,68,.2)' }}>
                          <p className="label-dark">Birth order</p>
                          <p className="text-[11px] muted-text">Only choose elder or younger when the family explicitly confirmed it. Otherwise leave it not stated.</p>
                          <div className="flex flex-wrap gap-2">
                            {[
                              { value: '', label: 'Not stated' },
                              { value: 'elder', label: 'Elder' },
                              { value: 'younger', label: 'Younger' },
                            ].map((option) => (
                              <button
                                key={option.label}
                                type="button"
                                onClick={() => { setAge(option.value); setConfirmed(false); }}
                                className="btn-ghost !text-[11px]"
                                style={age === option.value ? { borderColor: '#3b82f6', color: '#fff', background: 'rgba(59,130,246,.18)' } : undefined}
                                aria-pressed={age === option.value}
                              >
                                {option.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(config.anchors || []).map((definition, index) => {
                        const resolved = {
                          ...definition,
                          side: definition.side || (isGrandparent ? side : null),
                        };
                        const otherIds = (config.anchors || []).map((_, itemIndex) => (
                          itemIndex === index ? null : anchorStates[itemIndex]?.selectedId
                        ));
                        return (
                          <AnchorEditor
                            key={`${relation}-${index}`}
                            definition={resolved}
                            state={anchorStates[index] || newAnchorState(resolved)}
                            onChange={(state) => setAnchorState(index, state)}
                            people={people}
                            subjectId={subjectId}
                            personId={personMode === 'existing' ? selectedPersonId : null}
                            otherIds={otherIds}
                            recordedParents={recordedParentsFor(resolved.side)}
                          />
                        );
                      })}
                    </>
                  )}

                  <div className="p-3 rounded-xl text-xs" style={{ background: 'rgba(59,130,246,.1)', border: '1px dashed rgba(59,130,246,.4)' }}>
                    <p className="text-white font-medium">Relationship confirmation</p>
                    <p className="muted-text mt-1">
                      {isRoot
                        ? `Add ${labelOf(newPerson)} as the first person in this tree.`
                        : `${labelOf(relative)} will be saved as ${summaryRelation}${subject ? ` of ${labelOf(subject)}` : ''}.`}
                    </p>
                    {age && !config.age && <p className="muted-text mt-1">Birth order: {age} (explicitly confirmed).</p>}
                  </div>
                  <label className="flex items-start gap-2 text-xs cursor-pointer">
                    <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="accent-[#3b82f6] mt-0.5" />
                    <span className="muted-text">I confirm this relationship is correct and should be saved permanently.</span>
                  </label>
                </>
              )}

              {error && <p role="alert" className="flex items-center gap-2 text-xs text-[#fca5a5]"><AlertCircle size={14} /> {error}</p>}

              {relation && (
                <div className="flex gap-3 pt-2">
                  <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancel</button>
                  <button type="submit" className="btn-primary flex-1" disabled={saving}>
                    {saving ? 'Saving…' : <><CheckCircle2 size={15} /> Save relationship</>}
                  </button>
                </div>
              )}
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
