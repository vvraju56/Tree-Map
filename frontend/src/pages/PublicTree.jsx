import { useEffect, useMemo, useState } from 'react';
import { useParams, useLocation, Link } from 'react-router-dom';
import { ReactFlow, Background, Controls, MiniMap } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { motion } from 'framer-motion';
import { GitBranch, Lock, Share2, ArrowLeft, Users, Link2, Eye } from 'lucide-react';
import toast from 'react-hot-toast';

import BackgroundBlobs from '../components/BackgroundBlobs';
import PersonNode from '../components/PersonNode';
import UnionNode from '../components/UnionNode';
import ConnectionSearch from '../components/ConnectionSearch';
import RelationshipResult from '../components/RelationshipResult';
import RouteComparison from '../components/RouteComparison';
import RouteLegend from '../components/RouteLegend';
import RouteGradientDefs from '../components/RouteGradientDefs';
import ShareDialog from '../components/ShareDialog';
import ExportMenu from '../components/ExportMenu';
import PersonDrawer from '../components/PersonDrawer';
import LanguageSelector from '../components/LanguageSelector';
import EmptyState from '../components/EmptyState';
import { CanvasSkeleton } from '../components/Skeleton';
import useTreeStore from '../store/treeStore';
import useAuthStore from '../store/authStore';
import { edgeStyleFor } from '../hooks/useReactFlowHelpers';
import { applyHighlight } from '../utils/relationshipEngine';

const nodeTypes = { personNode: PersonNode, unionNode: UnionNode };
const EMPTY_PEOPLE = [];
const EMPTY_RELATIONSHIPS = [];

export default function PublicTree({ preview = false }) {
  const { slug } = useParams();
  const location = useLocation();
  const sharedParams = new URLSearchParams(location.search);
  const { publicTree, fetchPublicTree, loading } = useTreeStore();
  const language = useAuthStore((s) => s.language || 'all');
  const [result, setResult] = useState(null);
  const [drawerPerson, setDrawerPerson] = useState(null);
  const [showShare, setShowShare] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      fetchPublicTree(slug);
      setResult(null);
    });
    return () => { active = false; };
  }, [slug, fetchPublicTree]);

  useEffect(() => {
    if (!showShare || !publicTree || publicTree.publicSlug) return;
    toast('Copy the current link to share this tree', { id: 'public-share-hint' });
  }, [showShare, publicTree]);

  const people = publicTree?.people || EMPTY_PEOPLE;
  const relationships = publicTree?.relationships || EMPTY_RELATIONSHIPS;

  const { nodes, edges } = useMemo(() => {
    const baseNodes = people.map((p, index) => ({
      id: p.id,
      type: p.type === 'union' ? 'unionNode' : 'personNode',
      position: p.position || { x: 100 + (index % 5) * 240, y: 100 + Math.floor(index / 5) * 200 },
      data: { person: p, canEdit: false, childCount: relationships.filter((r) => (r.personA || r.source) === p.id).length },
    }));
    const baseEdges = relationships.map(edgeStyleFor);
    return applyHighlight(baseNodes, baseEdges, result, null);
  }, [people, relationships, result]);

  if (loading && !publicTree) {
    return <div className="min-h-screen relative p-8"><BackgroundBlobs /><div className="relative z-10 max-w-6xl mx-auto"><CanvasSkeleton /></div></div>;
  }

  if (!publicTree) {
    return (
      <div className="min-h-screen relative p-6 flex flex-col">
        <BackgroundBlobs />
        <div className="relative z-10 max-w-2xl mx-auto w-full mt-16">
          <EmptyState icon={Lock} title="This tree is not available" subtitle="The link may be private, expired, or incorrect." actionLabel="Go to KinMap" onAction={() => window.location.assign('/')} />
        </div>
      </div>
    );
  }

  const canSearch = publicTree.settings?.allowPublicRelationshipSearch !== false && people.length >= 2;

  return (
    <div className="min-h-screen flex flex-col relative">
      <BackgroundBlobs />
      <RouteGradientDefs />
      <header className="relative z-10 px-4 sm:px-7 py-4 flex flex-wrap items-center gap-3" style={{ background: 'rgba(9,8,18,.82)', backdropFilter: 'blur(16px)', borderBottom: '1px solid rgba(59,130,246,.14)' }}>
        <Link to="/" className="btn-ghost !px-2.5" aria-label="KinMap home"><ArrowLeft size={16} /><span className="hidden sm:inline">KinMap</span></Link>
        <span className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#3b82f6,#a78bfa)' }}><GitBranch size={17} color="#061024" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-base sm:text-lg font-semibold truncate text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>{publicTree.title}</h1>
          <p className="text-[10px] muted-text flex flex-wrap gap-3"><span className="flex items-center gap-1"><Eye size={10} /> Public view · read only</span><span className="flex items-center gap-1"><Users size={10} /> {people.length}</span><span className="flex items-center gap-1"><Link2 size={10} /> {relationships.length}</span></p>
        </div>
        <div className="hidden md:block"><LanguageSelector compact /></div>
        <button type="button" onClick={() => setShowShare(true)} className="btn-ghost !text-xs"><Share2 size={14} /> Share</button>
        <ExportMenu tree={publicTree} people={people} relationships={relationships} publicView buttonClass="btn-ghost !text-xs" />
      </header>

      {preview && (
        <div
          className="relative z-10 px-4 sm:px-7 py-2 text-[11px] flex flex-wrap items-center gap-2"
          style={{ background: 'rgba(59,130,246,.1)', borderBottom: '1px solid rgba(59,130,246,.2)' }}
          role="status"
        >
          <Eye size={12} /> Read-only preview.
          <Link to={`/public/${slug}`} className="underline hover:text-white">Open the full shared tree</Link>
        </div>
      )}

      <div className="relative z-10 flex-1 flex flex-col xl:flex-row min-h-0">
        <div className="flex-1 min-w-0 h-[52vh] xl:h-auto relative">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: .25 }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            onNodeClick={(_e, node) => setDrawerPerson(node.data.person)}
            proOptions={{ hideAttribution: true }}
            minZoom={.15}
            style={{ background: 'transparent' }}
          >
            <Background color="#3b82f6" gap={48} size={1} style={{ opacity: .08 }} />
            <Controls position="bottom-left" />
            <MiniMap position="bottom-right" pannable zoomable nodeColor="#a78bfa" maskColor="rgba(9,8,18,.78)" />
          </ReactFlow>
          {!people.length && <div className="absolute inset-0 flex items-center justify-center pointer-events-none"><p className="glass-card px-6 py-4 text-sm muted-text">This tree has no visible members yet.</p></div>}
        </div>

        <aside className="w-full xl:w-[27rem] shrink-0 p-4 space-y-4 overflow-y-auto" style={{ background: 'rgba(11,9,22,.72)', borderTop: '1px solid rgba(59,130,246,.14)' }} aria-label="Public relationship explorer">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            {canSearch ? (
              <ConnectionSearch
                people={people}
                slug={slug}
                onResult={setResult}
                compact
                initialIds={{ a: sharedParams.get('a') || undefined, b: sharedParams.get('b') || undefined }}
              />
            ) : (
              <div className="glass-card p-5">
                <h2 className="text-base font-semibold text-gradient">Relationship search</h2>
                <p className="text-xs muted-text mt-2">
                  {people.length < 2
                    ? 'Add at least two visible people to this tree before relationship search can be used.'
                    : 'The tree owner has disabled public relationship search for this tree.'}
                </p>
              </div>
            )}
          </motion.div>
          {result && (
            <>
              <RelationshipResult result={result} people={people} language={language} slug={slug} />
              <RouteComparison result={result} people={people} language={language} />
              <RouteLegend />
            </>
          )}
          {publicTree.description && (
            <div className="glass-card p-4">
              <p className="label-dark">About this tree</p>
              <p className="text-xs muted-text whitespace-pre-wrap">{publicTree.description}</p>
            </div>
          )}
        </aside>
      </div>

      <PersonDrawer person={drawerPerson} people={people} relationships={relationships} onClose={() => setDrawerPerson(null)} canEdit={false} />
      <ShareDialog key={`share-${showShare}-${publicTree.id || slug}`} isOpen={showShare} onClose={() => setShowShare(false)} tree={publicTree} readOnly />
    </div>
  );
}
