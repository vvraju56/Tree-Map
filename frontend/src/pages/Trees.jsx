import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { GitBranch, Search, Users, Link2, Pencil, Trash2, ExternalLink, Globe2, Lock, Link } from 'lucide-react';
import toast from 'react-hot-toast';
import AppShell from '../components/AppShell';
import EmptyState from '../components/EmptyState';
import ShareDialog from '../components/ShareDialog';
import { TreeCardSkeleton } from '../components/Skeleton';
import useTreeStore from '../store/treeStore';
import { useT } from '../i18n';

const VIS_ICON = { public: Globe2, unlisted: Link, private: Lock };

export default function Trees() {
  const t = useT();
  const navigate = useNavigate();
  const { trees, fetchTrees, deleteTree, saveTree, loading } = useTreeStore();
  const [query, setQuery] = useState('');
  const [visibility, setVisibility] = useState('all');
  const [shareTreeItem, setShareTreeItem] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  useEffect(() => { fetchTrees(); }, [fetchTrees]);

  const filtered = useMemo(() => trees.filter((tree) => {
    const q = query.trim().toLowerCase();
    return (!q || tree.title?.toLowerCase().includes(q) || tree.description?.toLowerCase().includes(q)) &&
      (visibility === 'all' || tree.visibility === visibility);
  }), [trees, query, visibility]);

  const remove = async (tree) => {
    if (!window.confirm(t('trees.deleteConfirm', { name: tree.title }))) return;
    const res = await deleteTree(tree.id);
    if (res.success) toast.success(t('trees.deleted')); else toast.error(res.message);
  };

  const rename = async (e) => {
    e.preventDefault();
    const title = renameValue.trim();
    if (!renaming || !title) return;
    const res = await saveTree(renaming.id, { title });
    if (res.success) { toast.success(t('trees.renamed')); setRenaming(null); await fetchTrees(); } else toast.error(res.message);
  };

  return (
    <AppShell title={t('title.trees')} subtitle={t('trees.subtitle')}>
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 min-w-[220px] max-w-md"><Search size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input className="input-dark !pl-9" placeholder={t('trees.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('trees.searchPlaceholder')} /></div>
        <select className="input-dark !w-auto" value={visibility} onChange={(e) => setVisibility(e.target.value)} aria-label={t('common.allVisibility')}>
          <option value="all">{t('common.allVisibility')}</option><option value="public">{t('common.public')}</option><option value="unlisted">{t('common.unlisted')}</option><option value="private">{t('common.private')}</option>
        </select>
        <span className="text-xs muted-text">{t('trees.count', { shown: filtered.length, total: trees.length })}</span>
      </div>

      {loading ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">{Array.from({ length: 6 }, (_, i) => <TreeCardSkeleton key={i} />)}</div>
        : filtered.length === 0 ? <EmptyState icon={GitBranch} title={t('trees.emptyTitle')} subtitle={t('trees.emptySubtitle')} actionLabel={t('trees.emptyAction')} onAction={() => navigate('/dashboard')} />
        : (
          <div className="glass-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[720px]">
                <thead><tr className="text-left text-[11px] uppercase tracking-wider muted-text" style={{ background: 'var(--subtle-bg)' }}>
                  <th className="px-5 py-3 font-semibold">{t('trees.col.tree')}</th><th className="px-5 py-3 font-semibold">{t('trees.col.visibility')}</th><th className="px-5 py-3 font-semibold">{t('trees.col.people')}</th><th className="px-5 py-3 font-semibold">{t('trees.col.links')}</th><th className="px-5 py-3 font-semibold">{t('trees.col.updated')}</th><th className="px-5 py-3 text-right font-semibold">{t('trees.col.actions')}</th>
                </tr></thead>
                <tbody>
                  {filtered.map((tree, i) => {
                    const Icon = VIS_ICON[tree.visibility] || Lock;
                    return (
                      <motion.tr key={tree.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * .03 }} className="border-t border-[var(--glass-border)] hover:bg-[var(--subtle-bg)] transition-colors">
                        <td className="px-5 py-3.5"><button type="button" onClick={() => navigate(`/trees/${tree.id}`)} className="flex items-center gap-3 text-left"><span className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'rgba(59,130,246,.12)' }}><GitBranch size={16} color="#3b82f6" /></span><span><span className="block font-semibold text-[var(--text-strong)]">{tree.title}</span><span className="block text-[11px] muted-text truncate max-w-xs">{tree.description || t('common.noDescription')}</span></span></button></td>
                        <td className="px-5 py-3.5"><span className="pill !text-[10px] capitalize"><Icon size={11} /> {tree.visibility || t('common.private')}</span></td>
                        <td className="px-5 py-3.5 muted-text flex items-center gap-1"><Users size={12} /> {tree.memberCount ?? 0}</td>
                        <td className="px-5 py-3.5 muted-text flex items-center gap-1"><Link2 size={12} /> {tree.relationshipCount ?? 0}</td>
                        <td className="px-5 py-3.5 muted-text text-xs">{tree.updatedAt ? new Date(tree.updatedAt).toLocaleDateString() : '—'}</td>
                        <td className="px-5 py-3.5"><div className="flex items-center justify-end gap-1">
                          <button type="button" onClick={() => navigate(`/trees/${tree.id}`)} className="p-2 rounded-lg muted-text hover:text-[var(--text-strong)]" aria-label={t('trees.openAria', { name: tree.title })}><ExternalLink size={14} /></button>
                          <button type="button" onClick={() => setShareTreeItem(tree)} className="p-2 rounded-lg muted-text hover:text-[var(--text-strong)]" aria-label={t('trees.shareAria', { name: tree.title })}><Globe2 size={14} /></button>
                          <button type="button" onClick={() => { setRenaming(tree); setRenameValue(tree.title); }} className="p-2 rounded-lg muted-text hover:text-[var(--text-strong)]" aria-label={t('trees.renameAria', { name: tree.title })}><Pencil size={14} /></button>
                          <button type="button" onClick={() => remove(tree)} className="p-2 rounded-lg muted-text hover:text-[#fca5a5]" aria-label={t('trees.deleteAria', { name: tree.title })}><Trash2 size={14} /></button>
                        </div></td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

      <ShareDialog key={`share-${Boolean(shareTreeItem)}-${shareTreeItem?.id || 'none'}`} isOpen={Boolean(shareTreeItem)} onClose={() => setShareTreeItem(null)} tree={shareTreeItem} />

      {renaming && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button type="button" aria-label={t('common.closeDialog')} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={() => setRenaming(null)} />
          <form onSubmit={rename} className="relative w-full max-w-sm glass-card p-6 space-y-4" role="dialog" aria-modal="true" aria-label={t('dialog.renameTree')}>
            <h2 className="text-lg font-semibold text-gradient">{t('dialog.renameTree')}</h2>
            <input autoFocus required className="input-dark" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} aria-label={t('common.newTreeName')} />
            <div className="flex gap-3"><button type="button" className="btn-ghost flex-1" onClick={() => setRenaming(null)}>{t('common.cancel')}</button><button type="submit" className="btn-primary flex-1">{t('common.save')}</button></div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
