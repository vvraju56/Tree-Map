import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Link2, Search, CheckCircle2, AlertCircle } from 'lucide-react';

const RELATION_TYPES = [
  'father', 'mother', 'son', 'daughter', 'brother', 'sister', 'husband', 'wife',
  'grandfather', 'grandmother', 'uncle', 'aunt', 'cousin',
  'parent', 'spouse', 'sibling', 'other',
];

const KINDS = ['blood', 'marriage', 'adoption', 'step', 'social'];
const PARENT_TYPES = ['parent', 'father', 'mother', 'son', 'daughter'];

function labelOf(p) {
  return p?.originalName || p?.nickname || p?.displayName || 'Unnamed';
}

function PersonSelect({ label, people, value, onChange, exclude }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const selected = people.find((p) => p.id === value);
  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people.filter((p) => p.id !== exclude && (!q || labelOf(p).toLowerCase().includes(q) || p.instagramUsername?.includes(q))).slice(0, 25);
  }, [people, query, exclude]);

  return (
    <div className="relative">
      <label className="label-dark">{label}</label>
      <div className="relative">
        <Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          className="input-dark !pl-9"
          aria-label={label}
          placeholder={selected ? labelOf(selected) : 'Search a person…'}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        />
      </div>
      {selected && <p className="text-[11px] mt-1.5" style={{ color: '#93c5fd' }}>Selected: {labelOf(selected)}</p>}
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="absolute z-20 left-0 right-0 mt-1 max-h-48 overflow-auto glass-card p-1.5">
            {options.length ? options.map((p) => (
              <button key={p.id} type="button" onClick={() => { onChange(p.id); setQuery(''); setOpen(false); }} className="w-full flex items-center gap-2 px-2 py-2 rounded-lg text-left text-xs hover:bg-white/10" aria-label={`Select ${labelOf(p)}`}>
                {p.photo ? <img src={p.photo} alt="" className="w-6 h-6 rounded-full object-cover" /> : <div className="w-6 h-6 rounded-full" style={{ background: 'rgba(59,130,246,.25)' }} />}
                <span className="text-white truncate">{labelOf(p)}</span>
                {p.nickname && <span className="text-[10px] muted-text truncate">“{p.nickname}”</span>}
              </button>
            )) : <p className="px-2 py-3 text-xs muted-text">No matching people</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function RelationshipModal({ isOpen, onClose, onSave, people = [], connectParams = null, saving = false }) {
  const [source, setSource] = useState(connectParams?.source || connectParams?.personA || '');
  const [target, setTarget] = useState(connectParams?.target || connectParams?.personB || '');
  const [relationType, setRelationType] = useState('');
  const [parentRole, setParentRole] = useState('father');
  const [kind, setKind] = useState('blood');
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const modalRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const timer = setTimeout(() => modalRef.current?.querySelector('input')?.focus(), 80);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const submit = (e) => {
    e.preventDefault();
    if (!source || !target) { setError('Choose both people.'); return; }
    if (source === target) { setError('A person cannot be connected to themselves.'); return; }
    if (!relationType) { setError('Choose a relationship type.'); return; }
    onSave({
      source,
      target,
      relationType,
      parentRole: relationType === 'parent' ? parentRole : null,
      kind,
      verified,
      sourceHandle: connectParams?.sourceHandle || 'bottom',
      targetHandle: connectParams?.targetHandle || 'top',
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button type="button" aria-label="Close dialog" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />
          <motion.div ref={modalRef} role="dialog" aria-modal="true" aria-label="Add relationship" initial={{ opacity: 0, y: 34, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: .98 }} className="relative w-full sm:max-w-lg max-h-[94vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-semibold text-gradient">Add relationship</h2>
                <p className="text-xs muted-text mt-1">Define how these two people are connected.</p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            <form onSubmit={submit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <PersonSelect label="Source person" people={people} value={source} onChange={setSource} exclude={target} />
                <PersonSelect label="Target person" people={people} value={target} onChange={setTarget} exclude={source} />
              </div>

              <div className="flex items-center justify-center"><div className="p-2 rounded-xl" style={{ background: 'rgba(59,130,246,.12)', border: '1px solid rgba(59,130,246,.28)' }}><Link2 size={16} color="#3b82f6" /></div></div>

              <div>
                <label className="label-dark">Relationship type</label>
                <div className="flex flex-wrap gap-2">
                  {RELATION_TYPES.map((type) => (
                    <button key={type} type="button" onClick={() => setRelationType(type)} className="px-2.5 py-1.5 rounded-lg text-[11px] capitalize transition-all" style={relationType === type ? { background: 'rgba(59,130,246,.2)', border: '1px solid #3b82f6', color: '#fff' } : { background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.09)', color: '#a09bb5' }} aria-pressed={relationType === type}>{type}</button>
                  ))}
                </div>
              </div>

              {PARENT_TYPES.includes(relationType) && (
                <div>
                  <label className="label-dark">Parent role</label>
                  <div className="flex gap-2">
                    {['father', 'mother'].map((role) => (
                      <button key={role} type="button" onClick={() => setParentRole(role)} className="btn-ghost flex-1 !text-xs capitalize" style={parentRole === role ? { borderColor: '#3b82f6', color: '#3b82f6' } : undefined} aria-pressed={parentRole === role}>{role}</button>
                    ))}
                  </div>
                  <p className="text-[11px] muted-text mt-1.5">Used to classify the route as paternal or maternal.</p>
                </div>
              )}

              <div>
                <label className="label-dark">Relationship kind</label>
                <select className="input-dark capitalize" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Relationship kind">
                  {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} className="accent-[#3b82f6]" />
                <CheckCircle2 size={14} color="#3b82f6" /> Mark as verified by family records
              </label>

              {error && <p role="alert" className="flex items-center gap-2 text-xs text-[#fca5a5]"><AlertCircle size={14} /> {error}</p>}

              <div className="flex gap-3 pt-2">
                <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancel</button>
                <button type="submit" className="btn-primary flex-1" disabled={saving}>{saving ? 'Connecting…' : 'Connect people'}</button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
