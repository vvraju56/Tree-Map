import { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { X, Upload, FileJson, Users, Link2, HelpCircle, Layers, UserRound, CheckCircle2, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import useTreeStore from '../store/treeStore';
import { apiErrorMessage } from '../services/api';

export default function ImportDialog({ isOpen, onClose }) {
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const importPreview = useTreeStore((s) => s.importPreview);
  const importTree = useTreeStore((s) => s.importTree);
  const [payload, setPayload] = useState(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setPreview(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.people)) {
        throw new Error('Expected a KinMap backup with people and relationships arrays.');
      }
      const normalized = {
        ...parsed,
        format: parsed.format || 'kinmap',
        people: parsed.people,
        relationships: parsed.relationships || [],
        tree: parsed.tree || { title: file.name.replace(/\.(kinmap|json)$/i, '') },
      };
      setPayload(normalized);
      setFileName(file.name);
      setTitle(`${normalized.tree?.title || 'Imported tree'} (copy)`);
      setBusy(true);
      const res = await importPreview(normalized);
      setBusy(false);
      if (res.success) setPreview(res.preview);
      else setError(res.message || 'Could not preview this backup.');
    } catch (err) {
      setBusy(false);
      setPayload(null);
      setError(err instanceof SyntaxError ? 'That file is not valid JSON.' : (err.message || 'Could not read this file.'));
    }
  };

  const confirm = async () => {
    if (!payload) return;
    setBusy(true);
    const res = await importTree(payload, title);
    setBusy(false);
    if (res.success) {
      toast.success('Tree imported as an independent copy');
      onClose();
      navigate('/dashboard');
    } else {
      toast.error(apiErrorMessage({ response: { data: { message: res.message } } }, res.message));
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button type="button" aria-label="Close dialog" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label="Import tree" initial={{ opacity: 0, y: 34, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: .98 }} className="relative w-full sm:max-w-lg max-h-[94vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-semibold text-gradient">Import a family tree</h2>
                <p className="text-xs muted-text mt-1">Your import stays a separate, independent copy.</p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            <input ref={fileRef} type="file" accept=".kinmap,.json,application/json" className="hidden" onChange={handleFile} aria-label="Choose KinMap backup file" />
            <button type="button" onClick={() => fileRef.current?.click()} className="w-full p-8 rounded-2xl flex flex-col items-center gap-3 transition-all hover:border-[rgba(59,130,246,.6)]" style={{ background: 'rgba(255,255,255,.035)', border: '1px dashed rgba(59,130,246,.4)' }}>
              <span className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: 'rgba(59,130,246,.15)' }}><Upload size={22} color="#3b82f6" /></span>
              <span className="text-sm font-semibold">{fileName || 'Choose a .kinmap or .json file'}</span>
              <span className="text-[11px] muted-text">Client-side parsing · no passwords or tokens included</span>
            </button>

            {busy && <div className="mt-4 flex items-center gap-2 text-xs muted-text"><span className="w-4 h-4 rounded-full border-2 border-white/20 border-t-[#3b82f6] animate-spin" /> Reading backup…</div>}
            {error && <p role="alert" className="mt-4 flex items-center gap-2 text-xs text-[#fca5a5]"><AlertCircle size={14} /> {error}</p>}

            {preview && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-5 p-4 rounded-2xl space-y-3" style={{ background: 'rgba(59,130,246,.06)', border: '1px solid rgba(59,130,246,.25)' }}>
                <p className="flex items-center gap-2 text-sm font-semibold text-gradient"><CheckCircle2 size={16} color="#3b82f6" /> Backup ready</p>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="flex items-center gap-2 muted-text"><FileJson size={14} color="#3b82f6" /> <span className="truncate">{preview.title || 'Untitled tree'}</span></div>
                  <div className="flex items-center gap-2 muted-text"><Users size={14} color="#a78bfa" /> {preview.people ?? payload?.people?.length ?? 0} people</div>
                  <div className="flex items-center gap-2 muted-text"><Link2 size={14} color="#7bb3ff" /> {preview.relationships ?? payload?.relationships?.length ?? 0} relationships</div>
                  <div className="flex items-center gap-2 muted-text"><HelpCircle size={14} color="#93c5fd" /> {preview.unknownPeople ?? 0} unknown</div>
                  <div className="flex items-center gap-2 muted-text"><Layers size={14} color="#c4a4ff" /> {preview.generations ?? '—'} generations</div>
                  <div className="flex items-center gap-2 muted-text"><UserRound size={14} color="#a09bb5" /> {preview.sourceOwner || 'Unknown owner'}</div>
                </div>
                {preview.sourceTreeId && <p className="text-[10px] muted-text">Source tree: {String(preview.sourceTreeId).slice(0, 24)}…</p>}
                <div>
                  <label className="label-dark">New tree name</label>
                  <input className="input-dark" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="New tree name" />
                </div>
                <button type="button" onClick={confirm} className="btn-primary w-full" disabled={busy || !title.trim()}>{busy ? 'Importing…' : 'Import as new independent copy'}</button>
              </motion.div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
