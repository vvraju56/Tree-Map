import { AnimatePresence, motion } from 'framer-motion';
import { X, Cake, Venus, Mars, UserRound, Phone, Mail, StickyNote, Pencil, Link2, ShieldCheck } from 'lucide-react';
import Instagram from './InstagramIcon';
import { getPersonRelationships, displayName } from '../utils/relationshipEngine';

export default function PersonDrawer({ person, people = [], relationships = [], onClose, onEdit, canEdit = true }) {
  const connections = person ? getPersonRelationships(people, relationships, person.id) : [];
  const GenderIcon = person?.gender === 'male' ? Mars : person?.gender === 'female' ? Venus : UserRound;

  return (
    <AnimatePresence>
      {person && (
        <>
          <motion.button type="button" aria-label="Close details" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-sm" onClick={onClose} />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={`Details for ${displayName(person)}`}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="fixed right-0 inset-y-0 z-[71] w-full sm:w-[26rem] overflow-y-auto p-6"
            style={{ background: 'linear-gradient(160deg, rgba(24,18,42,.98), rgba(9,8,18,.99))', borderLeft: '1px solid rgba(59,130,246,.25)' }}
          >
            <div className="flex items-start justify-between mb-6">
              <p className="text-[10px] uppercase tracking-[.2em] muted-text">Family member</p>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            <div className="flex flex-col items-center text-center">
              <div className="w-24 h-24 rounded-full overflow-hidden flex items-center justify-center text-2xl font-bold" style={{ background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)', boxShadow: '0 0 32px rgba(59,130,246,.35)' }}>
                {person.photo ? <img src={person.photo} alt={displayName(person)} className="w-full h-full object-cover" /> : <span>{displayName(person).slice(0, 1).toUpperCase()}</span>}
              </div>
              <h2 className="text-xl font-semibold mt-4 text-gradient">{displayName(person)}</h2>
              {person.nickname && <p className="text-sm muted-text">“{person.nickname}”</p>}
              {person.isUnknown && <span className="pill mt-2">Unknown · {person.unknownKind || 'unidentified'}</span>}
            </div>

            <div className="divider my-6" />

            <div className="grid grid-cols-1 gap-3 text-sm">
              <InfoRow icon={GenderIcon} label="Gender" value={person.gender || 'Not specified'} />
              <InfoRow icon={Cake} label="Birthday" value={person.birthDate ? new Date(person.birthDate).toLocaleDateString() : 'Not specified'} />
              <InfoRow icon={UserRound} label="Birth order" value={person.birthOrder ?? 'Not specified'} />
              <InfoRow icon={Instagram} label="Instagram" value={person.instagramUsername ? `@${person.instagramUsername}` : '—'} />
              <InfoRow icon={Phone} label="Phone" value={person.contact?.phone || person.phone || '—'} />
              <InfoRow icon={Mail} label="Email" value={person.contact?.email || person.email || '—'} />
            </div>

            {person.notes && (
              <div className="mt-5">
                <p className="label-dark flex items-center gap-2"><StickyNote size={13} /> Notes</p>
                <p className="text-sm muted-text whitespace-pre-wrap p-3 rounded-xl" style={{ background: 'rgba(255,255,255,.04)' }}>{person.notes}</p>
              </div>
            )}

            <div className="mt-6">
              <p className="label-dark flex items-center gap-2"><Link2 size={13} /> Relationships ({connections.length})</p>
              <div className="space-y-2">
                {connections.length ? connections.map((rel) => (
                  <div key={rel.relId} className="flex items-center gap-3 p-2.5 rounded-xl" style={{ background: 'rgba(255,255,255,.04)' }}>
                    <div className="w-8 h-8 rounded-full shrink-0 overflow-hidden flex items-center justify-center text-xs font-bold" style={{ background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)' }}>
                      {rel.person.photo ? <img src={rel.person.photo} alt="" className="w-full h-full object-cover" /> : displayName(rel.person).slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{displayName(rel.person)}</p>
                      <p className="text-[10px] muted-text capitalize">{rel.type} · {rel.lineage}</p>
                    </div>
                    {rel.verified && <ShieldCheck size={14} color="#86efac" aria-label="Verified" />}
                  </div>
                )) : <p className="text-xs muted-text">No direct relationships recorded yet.</p>}
              </div>
            </div>

            {canEdit && (
              <button type="button" onClick={() => onEdit?.(person)} className="btn-primary w-full mt-6"><Pencil size={15} /> Edit details</button>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function InfoRow({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center gap-3 p-2.5 rounded-xl" style={{ background: 'rgba(255,255,255,.035)' }}>
      <Icon size={15} color="#3b82f6" className="shrink-0" />
      <span className="text-[11px] muted-text w-24 shrink-0">{label}</span>
      <span className="text-xs text-white truncate capitalize">{value}</span>
    </div>
  );
}
