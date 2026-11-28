import { useMemo } from 'react';
import { Search, Filter, X, Users } from 'lucide-react';

function generationOf(person) {
  if (person.generation != null) return Number(person.generation);
  const year = Number(String(person.birthDate || '').slice(0, 4));
  if (!year) return null;
  return Math.floor((year - 1900) / 25);
}

export default function SearchFilterBar({ people = [], query = '', onQueryChange, generation = 'all', onGenerationChange, onHighlight, onClear }) {
  const generations = useMemo(() => {
    const set = new Set();
    people.forEach((p) => { const g = generationOf(p); if (g != null) set.add(g); });
    return [...set].sort((a, b) => a - b);
  }, [people]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people.filter((p) => {
      const nameMatch = !q || [p.originalName, p.nickname, p.displayName, p.instagramUsername].some((v) => v && String(v).toLowerCase().includes(q));
      const genMatch = generation === 'all' || String(generationOf(p)) === String(generation);
      return nameMatch && genMatch;
    });
  }, [people, query, generation]);

  const handleQuery = (value) => {
    onQueryChange?.(value);
    onHighlight?.(matches.filter((p) => value && [p.originalName, p.nickname, p.displayName].some((v) => v && String(v).toLowerCase().includes(value.trim().toLowerCase()))).map((p) => p.id));
  };

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2" style={{ background: 'rgba(11,9,22,.72)', borderBottom: '1px solid rgba(255,255,255,.06)' }}>
      <div className="relative flex-1 min-w-[180px] max-w-sm">
        <Search size={14} color="#a09bb5" className="absolute left-3 top-1/2 -translate-y-1/2" />
        <input className="input-dark !pl-9 !py-1.5 !text-xs" placeholder="Filter family members…" value={query} onChange={(e) => handleQuery(e.target.value)} aria-label="Filter family members" />
      </div>
      <div className="flex items-center gap-2">
        <Filter size={14} color="#a09bb5" />
        <select className="input-dark !w-auto !py-1.5 !text-xs" value={generation} onChange={(e) => { onGenerationChange?.(e.target.value); onHighlight?.(matches.map((p) => p.id)); }} aria-label="Filter by generation">
          <option value="all">All generations</option>
          {generations.map((g) => <option key={g} value={g}>Generation {g + 1}</option>)}
        </select>
      </div>
      <span className="flex items-center gap-1 text-[11px] muted-text"><Users size={12} /> {matches.length}/{people.length}</span>
      {(query || generation !== 'all') && <button type="button" onClick={() => { onQueryChange?.(''); onGenerationChange?.('all'); onClear?.(); }} className="btn-ghost !py-1.5 !text-[11px]" aria-label="Clear filters"><X size={12} /> Clear</button>}
    </div>
  );
}
