import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { GitBranch, Users, Link2, Globe2, Plus, Pencil, Trash2, Network, Upload, ArrowRight, X, Clock, Eye } from 'lucide-react';
import toast from 'react-hot-toast';
import AppShell from '../components/AppShell';
import StatCard from '../components/StatCard';
import EmptyState from '../components/EmptyState';
import { TreeCardSkeleton } from '../components/Skeleton';
import ImportDialog from '../components/ImportDialog';
import useTreeStore from '../store/treeStore';
import useAuthStore from '../store/authStore';
import { useT } from '../i18n';

export default function Dashboard() {
  const t = useT();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { trees, fetchTrees, createTree, deleteTree, saveTree, loading } = useTreeStore();
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [form, setForm] = useState({ title: '', description: '' });
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  useEffect(() => { fetchTrees(); }, [fetchTrees]);

  const stats = useMemo(() => ({
    people: trees.reduce((n, t) => n + (t.memberCount || t.people?.length || 0), 0),
    relationships: trees.reduce((n, t) => n + (t.relationshipCount || t.relationships?.length || 0), 0),
    public: trees.filter((t) => t.visibility === 'public').length,
  }), [trees]);

  const create = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setCreating(true);
    const res = await createTree(form.title.trim(), form.description.trim());
    setCreating(false);
    if (res.success) {
      toast.success(t('dashboard.created'));
      setShowCreate(false);
      setForm({ title: '', description: '' });
      navigate(`/trees/${res.tree.id}`);
    } else toast.error(res.message || t('dashboard.failed'));
  };

  const remove = async (tree) => {
    if (!window.confirm(t('dashboard.deleteConfirm', { name: tree.title }))) return;
    const res = await deleteTree(tree.id);
    if (res.success) toast.success(t('dashboard.deleted')); else toast.error(res.message);
  };

  const rename = async (e) => {
    e.preventDefault();
    if (!renaming || !renameValue.trim()) return;
    const res = await saveTree(renaming.id, { title: renameValue.trim() });
    if (res.success) { toast.success(t('dashboard.renamed')); setRenaming(null); await fetchTrees(); }
    else toast.error(res.message);
  };

  const firstName = user?.name?.split(' ')[0] || t('nav.kinmapUser');

  return (
    <AppShell
      title={t('title.dashboard')}
      subtitle={t('dashboard.subtitle', { name: firstName })}
      actions={
        <>
          <button type="button" className="btn-primary" onClick={() => setShowCreate(true)}><Plus size={16} /> {t('dashboard.newTree')}</button>
          <button type="button" className="btn-ghost" onClick={() => setShowImport(true)}><Upload size={16} /> {t('dashboard.import')}</button>
          <button type="button" className="btn-ghost" onClick={() => navigate('/connect')}><Network size={16} /> {t('nav.findConnection')}</button>
        </>
      }
    >
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
        <h2 className="text-2xl sm:text-3xl font-bold text-gradient">{t('dashboard.greeting', { name: firstName })}</h2>
        <p className="text-sm muted-text mt-1">{t('dashboard.greetingSub')}</p>
      </motion.div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-9">
        <StatCard icon={GitBranch} label={t('dashboard.stat.trees')} value={trees.length} accent="#3b82f6" />
        <StatCard icon={Users} label={t('dashboard.stat.people')} value={stats.people} accent="#a78bfa" delay={.05} />
        <StatCard icon={Link2} label={t('dashboard.stat.relationships')} value={stats.relationships} accent="#7bb3ff" delay={.1} />
        <StatCard icon={Globe2} label={t('dashboard.stat.public')} value={stats.public} accent="#86efac" delay={.15} />
      </div>

      <div className="flex items-center justify-between mb-5">
        <div><h3 className="text-lg font-semibold">{t('dashboard.yourTrees')}</h3><p className="text-xs muted-text">{t('dashboard.yourTreesSub')}</p></div>
        <button type="button" onClick={() => navigate('/trees')} className="btn-ghost !text-xs">{t('common.viewAll')} <ArrowRight size={13} /></button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">{Array.from({ length: 6 }, (_, i) => <TreeCardSkeleton key={i} />)}</div>
      ) : trees.length === 0 ? (
        <EmptyState icon={GitBranch} title={t('dashboard.emptyTitle')} subtitle={t('dashboard.emptySubtitle')} actionLabel={t('dashboard.emptyAction')} onAction={() => setShowCreate(true)} secondaryLabel={t('dashboard.emptySecondary')} onSecondary={() => setShowImport(true)} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {trees.map((tree, i) => (
            <motion.article key={tree.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * .05, .4) }} className="glass-card p-5 cursor-pointer group" onClick={() => navigate(`/trees/${tree.id}`)} onKeyDown={(e) => {
                // Only activate the card itself; let Space/Enter on nested
                // rename/delete buttons keep their native behaviour.
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
                  e.preventDefault();
                  navigate(`/trees/${tree.id}`);
                }
              }} role="button" tabIndex={0} aria-label={t('trees.openAria', { name: tree.title })}>
              <div className="flex items-start justify-between gap-3 mb-4">
                <span className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: 'rgba(59,130,246,.14)', border: '1px solid rgba(59,130,246,.3)' }}><GitBranch size={20} color="#3b82f6" /></span>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button type="button" onClick={() => { setRenaming(tree); setRenameValue(tree.title); }} className="p-2 rounded-xl muted-text hover:text-[var(--text-strong)] hover:bg-[var(--subtle-bg-strong)]" aria-label={t('trees.renameAria', { name: tree.title })}><Pencil size={14} /></button>
                  <button type="button" onClick={() => remove(tree)} className="p-2 rounded-xl muted-text hover:text-[#fca5a5] hover:bg-[var(--subtle-bg-strong)]" aria-label={t('trees.deleteAria', { name: tree.title })}><Trash2 size={14} /></button>
                </div>
              </div>
              <div className="flex items-center gap-2 mb-1"><h4 className="text-base font-semibold truncate flex-1">{tree.title}</h4><span className="pill !text-[9px]" style={tree.visibility === 'public' ? undefined : { background: 'var(--subtle-bg-strong)', color: 'var(--text-muted)', borderColor: 'var(--glass-border)' }}>{tree.visibility || t('common.private')}</span></div>
              {tree.description && <p className="text-xs muted-text truncate-2 min-h-[2.5rem]">{tree.description}</p>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-4 text-[11px] muted-text">
                <span className="flex items-center gap-1"><Users size={12} /> {t('dashboard.peopleCount', { count: tree.memberCount ?? tree.people?.length ?? 0 })}</span>
                <span className="flex items-center gap-1"><Link2 size={12} /> {t('dashboard.linksCount', { count: tree.relationshipCount ?? tree.relationships?.length ?? 0 })}</span>
                <span className="flex items-center gap-1"><Clock size={12} /> {tree.updatedAt ? new Date(tree.updatedAt).toLocaleDateString() : '—'}</span>
              </div>
              {tree.publicSlug && <p className="flex items-center gap-1 text-[10px] mt-2 accent-text"><Eye size={11} /> {t('common.publicLinkReady')}</p>}
              <p className="flex items-center gap-1 text-xs accent-text mt-4 opacity-0 group-hover:opacity-100 transition-opacity">{t('common.openTree')} <ArrowRight size={13} /></p>
            </motion.article>
          ))}
        </div>
      )}

      <AnimatePresence>
        {showCreate && (
          <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.button type="button" aria-label={t('common.closeDialog')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={() => setShowCreate(false)} />
            <motion.form onSubmit={create} role="dialog" aria-modal="true" aria-label={t('dashboard.dialogCreate')} initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} className="relative w-full sm:max-w-md glass-card rounded-t-3xl sm:rounded-3xl p-6 sm:p-7 space-y-4">
              <div className="flex items-center justify-between"><h2 className="text-xl font-semibold text-gradient">{t('dashboard.dialogCreate')}</h2><button type="button" onClick={() => setShowCreate(false)} className="p-2 rounded-xl muted-text hover:text-[var(--text-strong)]" aria-label={t('common.close')}><X size={18} /></button></div>
              <div><label className="label-dark">{t('common.newTreeName')}</label><input autoFocus className="input-dark" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('dialog.treeNamePlaceholder')} required /></div>
              <div><label className="label-dark">{t('dialog.description')}</label><textarea className="input-dark resize-none" rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder={t('dialog.descriptionPlaceholder')} /></div>
              <div className="flex gap-3 pt-2"><button type="button" className="btn-ghost flex-1" onClick={() => setShowCreate(false)}>{t('common.cancel')}</button><button type="submit" className="btn-primary flex-1" disabled={creating}>{creating ? t('common.creating') : t('common.create')}</button></div>
            </motion.form>
          </div>
        )}
        {renaming && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <motion.button type="button" aria-label={t('common.closeDialog')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={() => setRenaming(null)} />
            <motion.form onSubmit={rename} role="dialog" aria-modal="true" aria-label={t('dialog.renameTree')} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="relative w-full max-w-sm glass-card p-6 space-y-4">
              <h2 className="text-lg font-semibold text-gradient">{t('dialog.renameTree')}</h2>
              <input autoFocus className="input-dark" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} aria-label={t('common.newTreeName')} />
              <div className="flex gap-3"><button type="button" className="btn-ghost flex-1" onClick={() => setRenaming(null)}>{t('common.cancel')}</button><button type="submit" className="btn-primary flex-1">{t('common.rename')}</button></div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <ImportDialog isOpen={showImport} onClose={() => setShowImport(false)} />
    </AppShell>
  );
}
