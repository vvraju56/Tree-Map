import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, UserRound, X, Clock, Trash2, Sparkles, ArrowRight, AlertCircle, GitBranch } from 'lucide-react';
import api, { apiErrorMessage } from '../services/api';
import useDebounce from '../hooks/useDebounce';
import useSearchStore from '../store/searchStore';
import { displayName } from '../utils/relationshipEngine';

function PersonInput({ label, value, onChange, onPick, picked, results, loading, onFocus, open, placeholder, inputRef, inputAttrs }) {
  return (
    <div className="relative">
      <label className="label-dark">{label}</label>
      <div className="relative">
        <Search size={15} color="#3b82f6" className="absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          ref={inputRef}
          className="input-dark !pl-9 !pr-9"
          value={value}
          placeholder={placeholder || `Search ${label.toLowerCase()}…`}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onFocus}
          aria-label={label}
          autoComplete="off"
          {...inputAttrs}
        />
        {(value || picked) && (
          <button type="button" onClick={() => onChange('')} className="absolute right-3 top-1/2 -translate-y-1/2 muted-text hover:text-white" aria-label={`Clear ${label}`}><X size={14} /></button>
        )}
      </div>
      {picked && <p className="flex items-center gap-1 text-[11px] mt-1.5" style={{ color: '#93c5fd' }}><UserRound size={11} /> {displayName(picked)} selected</p>}

      <AnimatePresence>
        {open && (results.length > 0 || loading) && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="absolute left-0 right-0 top-full mt-1.5 z-30 max-h-64 overflow-y-auto glass-card p-1.5" role="listbox" aria-label={`${label} suggestions`}>
            {loading && <div className="px-3 py-3 text-xs muted-text flex items-center gap-2"><span className="w-3 h-3 rounded-full border-2 border-white/20 border-t-[#3b82f6] animate-spin" /> Searching…</div>}
            {results.map((p) => (
              <button key={p.id} type="button" role="option" aria-selected={picked?.id === p.id} onClick={() => onPick(p)} className="w-full flex items-center gap-3 px-2 py-2 rounded-xl text-left hover:bg-white/10 transition-colors">
                <div className="w-9 h-9 rounded-full shrink-0 overflow-hidden flex items-center justify-center text-xs font-bold" style={{ background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)' }}>
                  {p.photo ? <img src={p.photo} alt="" className="w-full h-full object-cover" /> : displayName(p).slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold truncate text-white">{displayName(p)}</p>
                  <p className="text-[10px] muted-text truncate">
                    {p.nickname ? `“${p.nickname}” · ` : ''}{p.instagramUsername ? `@${p.instagramUsername}` : ''}{p.treeName ? ` · ${p.treeName}` : ''}{!p.nickname && !p.instagramUsername && !p.treeName ? 'Family member' : ''}
                  </p>
                </div>
                {picked?.id === p.id && <Sparkles size={13} color="#3b82f6" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function ConnectionSearch({ people = [], treeId, slug, onResult, compact = false, autoFocusPrimary = false, initialIds }) {
  const [queryA, setQueryA] = useState('');
  const [queryB, setQueryB] = useState('');
  const [pickedA, setPickedA] = useState(null);
  const [pickedB, setPickedB] = useState(null);
  const [resultsA, setResultsA] = useState([]);
  const [resultsB, setResultsB] = useState([]);
  const [loadingA, setLoadingA] = useState(false);
  const [loadingB, setLoadingB] = useState(false);
  const [openA, setOpenA] = useState(false);
  const [openB, setOpenB] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const debouncedA = useDebounce(queryA, 250);
  const debouncedB = useDebounce(queryB, 250);
  const recentSearches = useSearchStore((s) => s.recentSearches);
  const addRecent = useSearchStore((s) => s.addRecent);
  const clearHistory = useSearchStore((s) => s.clearHistory);
  const searchHistory = useSearchStore((s) => s.searchHistory);
  const requestRef = useRef(null);
  const primaryInputRef = useRef(null);

  useEffect(() => {
    if (autoFocusPrimary) primaryInputRef.current?.focus();
  }, [autoFocusPrimary]);

  // Shared connection links carry person IDs in ?a=&b=. Resolve them to real
  // people so the link opens with the same two selections instead of just text.
  useEffect(() => {
    const idA = initialIds?.a;
    const idB = initialIds?.b;
    if (!idA && !idB) return undefined;
    let cancelled = false;
    const resolve = async (id) => {
      const local = people.find((p) => String(p.id) === String(id));
      if (local) return local;
      if (slug || !id) return null;
      try {
        const { data } = await api.get('/people/search', { params: { q: id, limit: 5 } });
        return (data.results || []).find((p) => String(p.id) === String(id)) || null;
      } catch {
        return null;
      }
    };
    Promise.all([resolve(idA), resolve(idB)]).then(([a, b]) => {
      if (cancelled) return;
      if (a) { setPickedA(a); setQueryA(displayName(a)); }
      if (b) { setPickedB(b); setQueryB(displayName(b)); }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialIds?.a, initialIds?.b, slug]);

  const localSearch = (q) => {
    const needle = q.trim().toLowerCase().replace(/^@/, '');
    if (!needle) return [];
    return people
      .filter((p) => !p.isUnknown)
      .filter((p) => [p.originalName, p.nickname, p.displayName, p.instagramUsername, p.id]
        .some((v) => v && String(v).toLowerCase().includes(needle)))
      .slice(0, 12);
  };

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!debouncedA.trim() || pickedA) { setResultsA([]); setLoadingA(false); return; }
      if (slug) { setResultsA(localSearch(debouncedA)); setLoadingA(false); return; }
      setLoadingA(true);
      try {
        const { data } = await api.get('/people/search', { params: { q: debouncedA, ...(treeId ? { treeId } : {}), limit: 12 } });
        if (!cancelled) setResultsA((data.results || []).filter((p) => !p.isUnknown));
      } catch {
        if (!cancelled) setResultsA([]);
      } finally { if (!cancelled) setLoadingA(false); }
    };
    run();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedA, slug, treeId, pickedA]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!debouncedB.trim() || pickedB) { setResultsB([]); setLoadingB(false); return; }
      if (slug) { setResultsB(localSearch(debouncedB)); setLoadingB(false); return; }
      setLoadingB(true);
      try {
        const { data } = await api.get('/people/search', { params: { q: debouncedB, ...(treeId ? { treeId } : {}), limit: 12 } });
        if (!cancelled) setResultsB((data.results || []).filter((p) => !p.isUnknown));
      } catch {
        if (!cancelled) setResultsB([]);
      } finally { if (!cancelled) setLoadingB(false); }
    };
    run();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedB, slug, treeId, pickedB]);

  const ambiguous = (picked, list) => !picked && list.length > 1 && list.every((p) => displayName(p).toLowerCase() === list[0].displayName?.toLowerCase() || displayName(p).toLowerCase() === list[0].originalName?.toLowerCase());

  const submit = async (overrideA, overrideB) => {
    const a = overrideA || pickedA;
    const b = overrideB || pickedB;
    setError('');
    if (!a || !b) {
      const list = (p) => localSearch(p);
      if (!a && ambiguous(null, slug ? list(queryA) : resultsA)) { setError('Multiple people match that name. Please select the right one.'); return; }
      if (!b && ambiguous(null, slug ? list(queryB) : resultsB)) { setError('Multiple people match that name. Please select the right one.'); return; }
      setError('Please select both people from the suggestions.');
      return;
    }
    if (a.id === b.id) { setError('Choose two different people.'); return; }

    setLoading(true);
    requestRef.current?.abort();
    requestRef.current = new AbortController();
    try {
      const url = slug ? `/public/trees/${slug}/analyze` : '/relationships/find';
      const { data } = await api.get(url, {
        params: { personA: a.id, personB: b.id, ...(slug ? {} : treeId ? { treeId } : {}) },
        signal: requestRef.current.signal,
      });
      const result = data.result || data.data?.result;
      addRecent({
        personA: displayName(a),
        personB: displayName(b),
        result,
      });
      onResult?.(result, { a, b });
    } catch (err) {
      if (err.name === 'CanceledError' || err.code === 'ERR_CANCELED') return;
      if (err.response?.status === 404) setError('No known family connection found.');
      else setError(apiErrorMessage(err, 'Could not find a connection right now.'));
    } finally { setLoading(false); }
  };

  const applyRecent = (item) => {
    setQueryA(item.personA); setQueryB(item.personB);
    setPickedA(null); setPickedB(null);
    if (item.result) onResult?.(item.result, null);
  };

  return (
    <section className={`glass-card ${compact ? 'p-5' : 'p-6 sm:p-7'}`} aria-labelledby="connection-title">
      <div className="flex items-start gap-3 mb-5">
        <span className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 pulse-glow" style={{ background: 'linear-gradient(135deg,rgba(59,130,246,.25),rgba(167,139,250,.18))', border: '1px solid rgba(59,130,246,.4)' }}>
          <GitBranch size={20} color="#3b82f6" />
        </span>
        <div>
          <h2 id="connection-title" className="text-lg sm:text-xl font-semibold text-gradient">How Are They Connected?</h2>
          <p className="text-xs muted-text mt-1">Search by full name, nickname, @username or profile ID — then discover the family path.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-4 items-start">
        <PersonInput label="Person A" value={queryA} onChange={(v) => { setQueryA(v); setPickedA(null); }} onPick={(p) => { setPickedA(p); setQueryA(displayName(p)); setOpenA(false); }} picked={pickedA} results={resultsA} loading={loadingA} open={openA} onFocus={() => { setOpenA(true); setOpenB(false); }} placeholder="Name or @username" inputRef={primaryInputRef} inputAttrs={{ 'data-connection-search-primary': 'true' }} />
        <div className="flex items-center justify-center h-[42px]">
          <span className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: 'rgba(59,130,246,.12)', border: '1px solid rgba(59,130,246,.35)' }}><ArrowRight size={16} color="#3b82f6" className="md:rotate-0 rotate-90" /></span>
        </div>
        <PersonInput label="Person B" value={queryB} onChange={(v) => { setQueryB(v); setPickedB(null); }} onPick={(p) => { setPickedB(p); setQueryB(displayName(p)); setOpenB(false); }} picked={pickedB} results={resultsB} loading={loadingB} open={openB} onFocus={() => { setOpenB(true); setOpenA(false); }} placeholder="Name or @username" />
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => submit()} className="btn-primary !px-6" disabled={loading}>
          {loading ? <><span className="w-4 h-4 rounded-full border-2 border-black/20 border-t-black/70 animate-spin" /> Finding…</> : <><Sparkles size={16} /> Find Connection</>}
        </button>
        {searchHistory && recentSearches.length > 0 && (
          <button type="button" onClick={clearHistory} className="btn-ghost !text-xs" aria-label="Clear search history"><Trash2 size={13} /> Clear history</button>
        )}
      </div>

      {error && <p role="alert" className="mt-4 flex items-center gap-2 text-xs text-[#fca5a5]"><AlertCircle size={14} /> {error}</p>}

      {searchHistory && recentSearches.length > 0 && (
        <div className="mt-6 border-t border-white/5 pt-4">
          <p className="label-dark flex items-center gap-2"><Clock size={13} /> Recent searches</p>
          <div className="flex flex-wrap gap-2">
            {recentSearches.map((item, idx) => (
              <button key={`${item.at}-${idx}`} type="button" onClick={() => applyRecent(item)} className="px-3 py-1.5 rounded-full text-[11px] hover:bg-white/10 transition-colors" style={{ background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.09)' }} aria-label={`Repeat search ${item.personA} to ${item.personB}`}>
                {item.personA} <ArrowRight size={10} className="inline mx-1" /> {item.personB}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
