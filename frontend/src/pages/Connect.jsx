import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { GitBranch, Info } from 'lucide-react';
import AppShell from '../components/AppShell';
import ConnectionSearch from '../components/ConnectionSearch';
import RelationshipResult from '../components/RelationshipResult';
import RouteComparison from '../components/RouteComparison';
import RouteLegend from '../components/RouteLegend';
import useTreeStore from '../store/treeStore';
import useAuthStore from '../store/authStore';
import { useT } from '../i18n';

export default function Connect() {
  const t = useT();
  const location = useLocation();
  const sharedParams = new URLSearchParams(location.search);
  const { trees, fetchTrees, currentTree, fetchTree } = useTreeStore();
  const language = useAuthStore((s) => s.language || 'all');
  const [treeId, setTreeId] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => { fetchTrees(); }, [fetchTrees]);

  useEffect(() => {
    if (!treeId || !currentTree || currentTree.id !== treeId) {
      if (treeId) fetchTree(treeId);
    }
  }, [treeId, currentTree, fetchTree]);

  return (
    <AppShell title={t('title.connect')} subtitle={t('subtitle.connect')}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3 glass-card p-4">
          <div className="flex items-center gap-2"><GitBranch size={16} color="var(--accent)" /><span className="text-sm font-semibold">{t('connect.scope')}</span></div>
          <select className="input-dark !w-auto min-w-[220px]" value={treeId} onChange={(e) => { setTreeId(e.target.value); setResult(null); }} aria-label={t('connect.chooseAria')}>
            <option value="">{t('connect.allTrees')}</option>
            {trees.map((tree) => <option key={tree.id} value={tree.id}>{tree.title}</option>)}
          </select>
          <p className="flex items-center gap-1.5 text-[11px] muted-text"><Info size={13} /> {t('connect.hint')}</p>
        </div>

        <ConnectionSearch
          people={currentTree?.people || []}
          treeId={treeId || undefined}
          onResult={(r) => setResult(r)}
          autoFocusPrimary={Boolean(location.state?.focusConnectionSearch)}
          initialIds={{ a: sharedParams.get('a') || undefined, b: sharedParams.get('b') || undefined }}
        />

        {result && (
          <>
            <RelationshipResult result={result} people={currentTree?.people || []} language={language} />
            <RouteComparison result={result} people={currentTree?.people || []} language={language} />
            <RouteLegend />
          </>
        )}
      </div>
    </AppShell>
  );
}
