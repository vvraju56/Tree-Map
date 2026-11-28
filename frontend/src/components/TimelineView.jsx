import { useMemo } from 'react';
import { CalendarDays, Cake, Link2, UserRound } from 'lucide-react';
import { displayName } from '../utils/relationshipEngine';

function yearOf(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.getFullYear();
}

export default function TimelineView({ people = [], relationships = [], onPersonClick }) {
  const items = useMemo(() => people
    .map((person) => ({ person, year: yearOf(person.birthDate) }))
    .sort((a, b) => {
      if (a.year === null && b.year === null) return displayName(a.person).localeCompare(displayName(b.person));
      if (a.year === null) return 1;
      if (b.year === null) return -1;
      return a.year - b.year;
    }), [people]);

  return (
    <div className="h-full overflow-auto p-4 sm:p-8" aria-label="Family timeline">
      <div className="max-w-3xl mx-auto">
        <div className="mb-6">
          <h2 className="text-lg font-semibold text-gradient flex items-center gap-2"><CalendarDays size={18} /> Family timeline</h2>
          <p className="text-xs muted-text mt-1">People are ordered by birth year. Members without a recorded date appear at the end.</p>
        </div>
        <div className="relative pl-8">
          <div className="absolute left-[11px] top-2 bottom-2 w-px" style={{ background: 'linear-gradient(#3b82f6,#a78bfa,transparent)' }} />
          {items.length === 0 && (
            <div className="glass-card p-6 text-sm muted-text">Add people with birth dates to build your timeline.</div>
          )}
          {items.map(({ person, year }) => {
            const links = relationships.filter((r) => (r.personA || r.source) === person.id || (r.personB || r.target) === person.id).length;
            return (
              <button
                key={person.id}
                type="button"
                onClick={() => onPersonClick?.(person)}
                className="relative w-full text-left mb-4 p-4 rounded-2xl transition-all hover:-translate-y-0.5"
                style={{ background: 'rgba(20,16,36,.84)', border: '1px solid rgba(59,130,246,.18)' }}
              >
                <span className="absolute -left-[25px] top-5 w-3 h-3 rounded-full" style={{ background: year ? '#3b82f6' : '#a78bfa', boxShadow: '0 0 0 4px rgba(59,130,246,.12)' }} />
                <div className="flex items-center gap-3">
                  <span className="w-10 h-10 rounded-full overflow-hidden flex items-center justify-center shrink-0" style={{ background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)' }}>
                    {person.photo ? <img src={person.photo} alt="" className="w-full h-full object-cover" /> : <UserRound size={17} color="#061024" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{displayName(person)}</p>
                    <p className="text-[11px] muted-text flex flex-wrap items-center gap-3 mt-0.5">
                      {year ? <span className="flex items-center gap-1"><Cake size={11} /> {year}</span> : <span>Date unknown</span>}
                      <span className="flex items-center gap-1"><Link2 size={11} /> {links} {links === 1 ? 'link' : 'links'}</span>
                    </p>
                    {person.notes && <p className="text-[11px] muted-text mt-2 line-clamp-2">{person.notes}</p>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
