import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ArrowUpRight, Droplet, Sparkles, Route as RouteIcon, CheckCircle2, TriangleAlert } from 'lucide-react';

const LANGUAGES = [
  { key: 'english', label: 'English' },
  { key: 'tamil', label: 'தமிழ்' },
  { key: 'tanglish', label: 'Tanglish' },
];

const LINES = {
  paternal: { color: '#EF4444', icon: ArrowUpRight, title: 'Paternal Route', sub: "Father's side" },
  maternal: { color: '#3B82F6', icon: Droplet, title: 'Maternal Route', sub: "Mother's side" },
  other: { color: '#A78BFA', icon: Sparkles, title: 'Other / Unclassified', sub: 'Unclassified route' },
};

function nameOf(id, people = []) {
  const p = people.find((x) => x.id === id);
  return p?.originalName || p?.nickname || p?.displayName || String(id).slice(-6);
}

function RouteBlock({ route, people, language, config, defaultOpen = true, onHighlight }) {
  const [open, setOpen] = useState(defaultOpen);
  const terms = route?.terminology || {};
  const explanation = route?.explanation || {};
  const path = route?.path || [];

  return (
    <div className="rounded-2xl overflow-hidden" style={{ background: 'rgba(255,255,255,.035)', border: `1px solid ${config.color}55` }}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 p-4 text-left hover:bg-white/5" aria-expanded={open}>
        <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${config.color}22`, border: `1px solid ${config.color}66` }}>
          <config.icon size={17} color={config.color} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold" style={{ color: config.color }}>{config.title} <span className="muted-text font-normal">· {config.sub}</span></span>
          <span className="block text-xs muted-text truncate">{terms[language] || terms.english || 'Relationship route'}</span>
        </span>
        <span className="text-[11px] px-2 py-1 rounded-full shrink-0" style={{ background: `${config.color}20`, color: config.color }}>{route?.steps ?? (route?.edges?.length || 0)} steps</span>
        <ChevronDown size={16} color="#a09bb5" className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: .25 }} className="overflow-hidden">
            <div className="px-4 pb-4 space-y-4">
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.filter((l) => language === 'all' || l.key === language).map((l) => (
                  <div key={l.key} className="flex-1 min-w-[150px] p-2.5 rounded-xl" style={{ background: 'rgba(255,255,255,.04)' }}>
                    <p className="text-[10px] uppercase tracking-wider muted-text">{l.label}</p>
                    <p className="text-xs font-semibold mt-1" style={{ color: l.key === 'english' ? config.color : '#f2edf8' }}>{terms[l.key] || '—'}</p>
                  </div>
                ))}
              </div>

              {explanation[language === 'all' ? 'english' : language] && (
                <p className="text-xs muted-text">{explanation[language === 'all' ? 'english' : language]}</p>
              )}

              <div>
                <p className="label-dark flex items-center gap-1.5"><RouteIcon size={12} /> Step-by-step chain</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {path.map((pid, i) => (
                    <span key={`${pid}-${i}`} className="flex items-center gap-1.5">
                      <span className="px-2 py-1 rounded-lg text-[11px] font-medium" style={{ background: 'rgba(255,255,255,.06)', color: '#f2edf8' }}>{nameOf(pid, people)}</span>
                      {i < path.length - 1 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md" style={{ background: `${config.color}1c`, color: config.color }}>
                          {route?.edges?.[i]?.label || route?.edges?.[i]?.relationshipType || 'related'}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] muted-text">
                <span className="flex items-center gap-1"><CheckCircle2 size={12} /> Confidence: <span className="capitalize text-white">{route?.confidence || 'medium'}</span></span>
                {route?.terminology?.uncertain && <span className="flex items-center gap-1 text-[#fbbf24]"><TriangleAlert size={12} /> Terminology uncertain</span>}
              </div>

              {route?.caveats?.length > 0 && (
                <ul className="list-disc pl-4 text-[11px] muted-text space-y-1">
                  {route.caveats.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              )}

              {onHighlight && (
                <button type="button" onClick={() => onHighlight(route)} className="btn-ghost !text-xs" style={{ borderColor: `${config.color}66`, color: config.color }}>Highlight this route on the tree</button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function RouteComparison({ result, people = [], language = 'all', onHighlight }) {
  if (!result?.found) return null;
  const paternal = result.paternal;
  const maternal = result.maternal;
  const others = [result.primary, ...(result.additional || [])].filter((r) => r && r !== paternal && r !== maternal && r.lineage !== 'paternal' && r.lineage !== 'maternal');
  const uniqueOthers = Array.from(new Map(others.map((r) => [r.id || r.path?.join('-'), r])).values());

  if (!paternal && !maternal && !uniqueOthers.length) return null;

  return (
    <section className="space-y-3" aria-label="Route comparison">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-base font-semibold text-gradient">Route comparison</h3>
          <p className="text-xs muted-text">Every valid route is shown independently, even when the lengths differ.</p>
        </div>
      </div>
      {paternal && <RouteBlock route={paternal} people={people} language={language} config={LINES.paternal} onHighlight={onHighlight} />}
      {maternal && <RouteBlock route={maternal} people={people} language={language} config={LINES.maternal} onHighlight={onHighlight} />}
      {uniqueOthers.map((route) => (
        <RouteBlock key={route.id || 'other'} route={route} people={people} language={language} config={LINES.other} defaultOpen={false} onHighlight={onHighlight} />
      ))}
    </section>
  );
}
