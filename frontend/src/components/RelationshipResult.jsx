import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Sparkles, CheckCircle2, TriangleAlert, ArrowRight, Share2, ExternalLink,
  Network, ListOrdered, BookOpen, ChevronDown, UserRound, Languages as LanguagesIcon,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { exportElementAsPNG, exportElementAsPDF } from '../utils/exportUtils';

const TABS = [
  { key: 'visual', label: 'Visual Family Tree', icon: Network },
  { key: 'steps', label: 'Step-by-Step Route', icon: ListOrdered },
  { key: 'explanation', label: 'Relationship Explanation', icon: BookOpen },
];

const LANGUAGE_ROWS = [
  { key: 'english', label: 'English' },
  { key: 'tamil', label: 'தமிழ்' },
  { key: 'tanglish', label: 'Tanglish' },
];

const CONFIDENCE_COLORS = { high: '#86efac', medium: '#fbbf24', low: '#fca5a5' };

function ProfileCard({ person, label }) {
  const defaultPhoto = person?.photo;
  return (
    <div className="flex items-center gap-3 p-3 rounded-2xl min-w-0" style={{ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)' }}>
      <div className="w-11 h-11 rounded-full shrink-0 overflow-hidden flex items-center justify-center text-sm font-bold" style={{ background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)' }}>
        {defaultPhoto ? <img src={defaultPhoto} alt={person?.displayName || label} className="w-full h-full object-cover" /> : <UserRound size={19} color="#fff" />}
      </div>
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-wider muted-text">{label}</p>
        <p className="text-sm font-semibold truncate">{person?.displayName || person?.originalName || 'Unknown'}</p>
        {person?.gender && <p className="text-[10px] muted-text capitalize">{person.gender}</p>}
      </div>
    </div>
  );
}

function VisualChain({ route, people = [], color }) {
  const path = route?.path || [];
  const nameOf = (id) => {
    const p = people.find((x) => x.id === id);
    return p?.originalName || p?.nickname || p?.displayName || String(id).slice(-6);
  };
  return (
    <div className="overflow-x-auto hide-scrollbar-x py-4">
      <div className="flex items-center gap-2 min-w-max">
        {path.map((pid, i) => (
          <div key={`${pid}-${i}`} className="flex items-center gap-2">
            <div className="flex flex-col items-center gap-1.5">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center text-lg" style={{ background: `${color}22`, border: `1px solid ${color}88`, boxShadow: `0 0 18px ${color}33` }}>
                <UserRound size={21} color={color} />
              </div>
              <p className="text-[10px] font-medium max-w-[80px] text-center truncate">{nameOf(pid)}</p>
            </div>
            {i < path.length - 1 && (
              <div className="flex flex-col items-center gap-1">
                <span className="h-1 w-10 rounded-full" style={{ background: color, boxShadow: `0 0 10px ${color}` }} />
                <span className="text-[9px] px-1.5 py-0.5 rounded-md max-w-[90px] text-center truncate" style={{ background: `${color}1f`, color }}>{route?.edges?.[i]?.label || route?.edges?.[i]?.relationshipType || 'related'}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function RelationshipResult({ result, people = [], language = 'all', onViewTree, onHighlightRoute, slug }) {
  const [tab, setTab] = useState('visual');
  const [showAlternatives, setShowAlternatives] = useState(false);
  const [busy, setBusy] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const cardRef = useRef(null);

  if (!result) return null;

  if (!result.found) {
    return (
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="glass-card p-8 text-center">
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ background: 'rgba(59,130,246,.1)', border: '1px solid rgba(59,130,246,.25)' }}>
          <UserRound size={24} color="#3b82f6" />
        </div>
        <h3 className="text-lg font-semibold text-gradient">No known family connection found.</h3>
        <p className="text-sm muted-text mt-2">Try a different spelling, a nickname, or select a more specific person from suggestions.</p>
      </motion.div>
    );
  }

  const primary = result.primary || result.allRoutes?.[0] || result.paternal || result.maternal;
  const terms = primary?.terminology || {};
  const explanation = primary?.explanation || {};
  const rows = language === 'all' ? LANGUAGE_ROWS : LANGUAGE_ROWS.filter((l) => l.key === language);
  const alternatives = (result.additional?.length ? result.additional : result.allRoutes || []).filter((r) => r && r.id !== primary?.id);
  const color = primary?.color || '#3b82f6';

  const share = async () => {
    const a = result.personA?.id;
    const b = result.personB?.id;
    const url = `${window.location.origin}${slug ? `/public/${slug}` : '/connect'}${a && b ? `?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}` : ''}`;
    try {
      await navigator.clipboard.writeText(url);
      setShareUrl('');
      toast.success('Connection link copied');
    } catch {
      setShareUrl(url);
      toast.error('Clipboard access was denied — copy the link below.');
    }
  };

  const exportAs = async (type) => {
    setBusy(type);
    try {
      if (type === 'png') await exportElementAsPNG(cardRef.current, 'kinmap-connection.png');
      else await exportElementAsPDF(cardRef.current, 'kinmap-connection.pdf');
      toast.success(`Route exported as ${type.toUpperCase()}`);
    } catch (err) {
      toast.error(err?.message || `Could not export ${type.toUpperCase()}`);
    } finally { setBusy(''); }
  };

  return (
    <motion.div ref={cardRef} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="glass-card kinmap-route-card p-5 sm:p-7" aria-label="Relationship result">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl flex items-center justify-center pulse-glow" style={{ background: 'linear-gradient(135deg,rgba(59,130,246,.28),rgba(167,139,250,.2))', border: '1px solid rgba(59,130,246,.45)' }}>
            <Sparkles size={20} color="#3b82f6" />
          </span>
          <div>
            <h2 className="text-xl font-semibold text-gradient">Relationship Found!</h2>
            <p className="text-xs muted-text">Here is the clearest path between them.</p>
          </div>
        </div>
        <span className="pill"><LanguagesIcon size={12} /> {language === 'all' ? 'All languages' : language.charAt(0).toUpperCase() + language.slice(1)}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 mb-5">
        <ProfileCard person={result.personA} label="Person A" />
        <div className="hidden sm:flex items-center justify-center"><ArrowRight size={18} color="#3b82f6" /></div>
        <ProfileCard person={result.personB} label="Person B" />
      </div>

      <div className="rounded-2xl p-4 mb-5" style={{ background: `linear-gradient(120deg, ${color}1f, rgba(255,255,255,.02))`, border: `1px solid ${color}55` }}>
        <p className="text-[10px] uppercase tracking-[.18em] muted-text">Primary relationship</p>
        <div className="mt-2 space-y-1.5">
          {rows.map((l) => (
            <p key={l.key} className="text-sm">
              <span className="text-[10px] uppercase tracking-wider muted-text mr-2">{l.label}</span>
              <span className="font-semibold" style={{ color: l.key === 'english' ? color : '#f2edf8' }}>{terms[l.key] || '—'}</span>
            </p>
          ))}
        </div>
        {terms.alternatives?.length > 0 && (
          <p className="text-[11px] muted-text mt-2">Also called: {terms.alternatives.slice(0, 5).join(', ')}</p>
        )}
        {terms.uncertain && <p className="flex items-center gap-1.5 text-[11px] text-[#fbbf24] mt-2"><TriangleAlert size={12} /> Terminology may vary by region or family tradition.</p>}
      </div>

      <div className="flex flex-wrap gap-2 mb-5" role="tablist" aria-label="Result views">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className="btn-ghost !text-xs" style={tab === key ? { borderColor: '#3b82f6', color: '#3b82f6', background: 'rgba(59,130,246,.12)' } : undefined}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="min-h-[120px]">
          {tab === 'visual' && <VisualChain route={primary} people={people} color={color} />}
          {tab === 'steps' && (
            <ol className="space-y-2">
              {(primary?.edges || []).length ? primary.edges.map((edge, i) => (
                <li key={edge.id || i} className="flex items-start gap-3 p-2.5 rounded-xl" style={{ background: 'rgba(255,255,255,.04)' }}>
                  <span className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0" style={{ background: `${color}25`, color }}>{i + 1}</span>
                  <div>
                    <p className="text-xs font-semibold capitalize">{edge.label || edge.relationshipType || 'related'}</p>
                    <p className="text-[11px] muted-text">{nameFromEdge(edge, people, i, primary?.path?.[0])}</p>
                  </div>
                </li>
              )) : <li className="text-xs muted-text">No intermediate steps.</li>}
            </ol>
          )}
          {tab === 'explanation' && (
            <div className="space-y-3">
              {rows.map((l) => (
                <div key={l.key}>
                  <p className="text-[10px] uppercase tracking-wider muted-text">{l.label}</p>
                  <p className="text-sm mt-1">{explanation[l.key] || explanation.english || 'No explanation provided.'}</p>
                </div>
              ))}
              {primary?.caveats?.length > 0 && (
                <ul className="list-disc pl-4 text-[11px] muted-text space-y-1 pt-2 border-t border-white/5">
                  {primary.caveats.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="flex flex-wrap items-center gap-3 mt-5 pt-4 border-t border-white/5 text-[11px] muted-text">
        <span className="flex items-center gap-1.5"><CheckCircle2 size={13} color={CONFIDENCE_COLORS[primary?.confidence] || '#fbbf24'} /> {primary?.steps ?? primary?.edges?.length ?? 0} steps · {primary?.confidence || 'medium'} confidence</span>
        {primary?.id && <span className="px-2 py-0.5 rounded-md" style={{ background: `${color}1c`, color }}>Route {primary.id}</span>}
      </div>

      {alternatives.length > 0 && (
        <div className="mt-4">
          <button type="button" onClick={() => setShowAlternatives((v) => !v)} className="btn-ghost !text-xs w-full justify-between" aria-expanded={showAlternatives}>
            <span>{alternatives.length} alternative shortest {alternatives.length === 1 ? 'route' : 'routes'}</span>
            <ChevronDown size={14} className={`transition-transform ${showAlternatives ? 'rotate-180' : ''}`} />
          </button>
          <AnimatePresence>
            {showAlternatives && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <div className="pt-3 space-y-2">
                  {alternatives.map((route) => (
                    <button key={route.id || route.path?.join('-')} type="button" onClick={() => onHighlightRoute?.(route)} className="w-full text-left p-3 rounded-xl hover:bg-white/5" style={{ background: 'rgba(255,255,255,.03)' }}>
                      <span className="text-xs font-semibold capitalize">{route.terminology?.english || 'Alternate route'}</span>
                      <span className="block text-[11px] muted-text mt-1">{route.path?.length || 0} people · {route.steps ?? route.edges?.length ?? 0} steps · {route.lineage}</span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-white/5">
        {onViewTree && <button type="button" onClick={onViewTree} className="btn-primary !text-xs"><ExternalLink size={14} /> View full family tree</button>}
        <button type="button" onClick={share} className="btn-ghost !text-xs"><Share2 size={14} /> Share connection</button>
        <button type="button" onClick={() => exportAs('png')} className="btn-ghost !text-xs" disabled={Boolean(busy)}>{busy === 'png' ? '…' : 'PNG'}</button>
        <button type="button" onClick={() => exportAs('pdf')} className="btn-ghost !text-xs" disabled={Boolean(busy)}>{busy === 'pdf' ? '…' : 'PDF'}</button>
        {onHighlightRoute && <button type="button" onClick={() => onHighlightRoute(primary)} className="btn-ghost !text-xs"><Network size={14} /> Highlight on canvas</button>}
      </div>
      {shareUrl && (
        <div className="mt-3 p-3 rounded-xl" style={{ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)' }}>
          <p className="text-[11px] muted-text mb-2">Copy this connection link manually:</p>
          <input readOnly value={shareUrl} aria-label="Connection link" className="input-dark !text-[11px]" onFocus={(e) => e.target.select()} />
        </div>
      )}
    </motion.div>
  );
}

function nameFromEdge(edge, people, index, fallback) {
  const id = edge.from || edge.to || fallback;
  const p = people.find((x) => x.id === id);
  const name = p?.originalName || p?.nickname || p?.displayName || 'Person';
  const otherId = edge.to || edge.from;
  const other = people.find((x) => x.id === otherId);
  return `${name} → ${other?.originalName || other?.nickname || other?.displayName || 'Person'} (${edge.parentRole || edge.kind || 'relation'})`;
}
