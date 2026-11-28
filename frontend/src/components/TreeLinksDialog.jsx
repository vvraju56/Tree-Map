import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Link2, RefreshCw, Trash2, Plus, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';

import api, { apiErrorMessage } from '../services/api';
import useTreeStore from '../store/treeStore';

/**
 * Cross-tree links are explicit permissions. Relationship analysis between two
 * trees is only allowed when a link row exists in Neon.
 */
export default function TreeLinksDialog({ isOpen, onClose, tree, canManage = true }) {
  const trees = useTreeStore((s) => s.trees);
  const fetchTrees = useTreeStore((s) => s.fetchTrees);
  const [links, setLinks] = useState([]);
  const [target, setTarget] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!tree?.id || !isOpen) return;
    setLoading(true);
    try {
      const { data } = await api.get(`/trees/${tree.id}/links`);
      setLinks(data.links || []);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not load linked trees'));
    } finally {
      setLoading(false);
    }
  }, [tree, isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const timer = setTimeout(() => {
      void refresh();
      void fetchTrees();
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, refresh, fetchTrees]);

  const linkedIds = useMemo(
    () => new Set(links.map((link) => String(link.treeId))),
    [links]
  );
  const candidates = useMemo(
    () => trees.filter((item) => String(item.id) !== String(tree?.id) && !linkedIds.has(String(item.id))),
    [trees, tree?.id, linkedIds]
  );

  const addLink = async (event) => {
    event.preventDefault();
    if (!tree?.id || !target || busy) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/trees/${tree.id}/links`, { treeId: target });
      toast.success(data?.message || 'Trees linked for cross-tree search');
      setTarget('');
      await refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not link these trees'));
    } finally {
      setBusy(false);
    }
  };

  const removeLink = async (link) => {
    if (!tree?.id || !link?.treeId) return;
    if (!window.confirm(`Remove the search link with “${link.title || 'this tree'}”?`)) return;
    try {
      const { data } = await api.delete(`/trees/${tree.id}/links/${link.treeId}`);
      toast.success(data?.message || 'Tree link removed');
      await refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not remove this link'));
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button
            type="button"
            aria-label="Close linked trees dialog"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/75 backdrop-blur-md"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Linked trees"
            initial={{ opacity: 0, y: 34, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            className="relative w-full sm:max-w-xl max-h-[92vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7"
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-gradient flex items-center gap-2">
                  <Link2 size={19} /> Linked trees
                </h2>
                <p className="text-xs muted-text mt-1">
                  Search across “{tree?.title || 'this tree'}” and another tree only after you link them explicitly.
                </p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close">
                <X size={18} />
              </button>
            </div>

            {!canManage && (
              <div className="mb-4 flex items-center gap-2 text-xs p-3 rounded-2xl" style={{ background: 'rgba(167,139,250,.1)', border: '1px solid rgba(167,139,250,.25)' }}>
                <ShieldCheck size={15} /> You can view this tree, but publish access on this tree is required to manage links.
              </div>
            )}

            {canManage && (
              <form onSubmit={addLink} className="space-y-3 p-4 rounded-2xl" style={{ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)' }}>
                <p className="label-dark flex items-center gap-2"><Plus size={14} /> Link another tree</p>
                <label className="block">
                  <span className="text-[11px] muted-text">Tree to link</span>
                  <select
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                    className="input-dark !text-xs mt-1"
                    disabled={!candidates.length}
                  >
                    <option value="">{candidates.length ? 'Select an accessible tree…' : 'No other accessible trees'}</option>
                    {candidates.map((item) => (
                      <option key={item.id} value={item.id}>{item.title}</option>
                    ))}
                  </select>
                </label>
                <button type="submit" disabled={busy || !target} className="btn-primary w-full !text-xs">
                  {busy ? 'Linking…' : <span className="flex items-center justify-center gap-2"><Link2 size={14} /> Link tree</span>}
                </button>
                <p className="text-[10px] muted-text">
                  You can only link trees you can already read. Removing a link immediately disables cross-tree search between them.
                </p>
              </form>
            )}

            <div className="mt-6">
              <div className="flex items-center justify-between">
                <p className="label-dark flex items-center gap-2"><Link2 size={14} /> Active links ({links.length})</p>
                <button
                  type="button"
                  onClick={() => { void refresh(); void fetchTrees(); }}
                  className="p-1.5 rounded-lg muted-text hover:text-white"
                  aria-label="Refresh linked trees"
                  disabled={loading}
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
              </div>

              <div className="mt-3 space-y-2">
                {!links.length && (
                  <div className="p-4 rounded-2xl text-center" style={{ background: 'rgba(255,255,255,.035)', border: '1px solid rgba(255,255,255,.07)' }}>
                    <p className="text-xs muted-text">No trees are linked yet.</p>
                  </div>
                )}
                {links.map((link) => (
                  <div
                    key={link.id || link.treeId}
                    className="flex items-center gap-3 p-3 rounded-xl"
                    style={{ background: 'rgba(59,130,246,.07)', border: '1px solid rgba(59,130,246,.18)' }}
                  >
                    <Link2 size={15} color="#3b82f6" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{link.title || 'Untitled tree'}</p>
                      <p className="text-[10px] muted-text">Linked {link.createdAt ? new Date(link.createdAt).toLocaleDateString() : 'previously'}</p>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => removeLink(link)}
                        className="p-2 rounded-lg muted-text hover:text-white hover:bg-white/10"
                        aria-label={`Unlink ${link.title || 'tree'}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
