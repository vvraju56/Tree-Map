import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ReactFlowProvider, ReactFlow, Background, Controls, MiniMap, ViewportPortal, useNodesState, useEdgesState, useReactFlow, ConnectionMode } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, X, Users, Link2, Cloud, MousePointer2 } from 'lucide-react';
import toast from 'react-hot-toast';

import api, { apiErrorMessage } from '../services/api';
import { connectSocket, joinTree, leaveTree, onTreeChanged, onTreePresence, onUserEvent, onCursorMove, sendCursor } from '../services/socket';
import useTreeStore from '../store/treeStore';
import useAuthStore, { can } from '../store/authStore';
import useAutoSave from '../hooks/useAutoSave';
import { autoArrange, edgeStyleFor } from '../hooks/useReactFlowHelpers';
import { applyHighlight, displayName } from '../utils/relationshipEngine';

import Sidebar from '../components/Sidebar';
import BackgroundBlobs from '../components/BackgroundBlobs';
import PersonNode from '../components/PersonNode';
import UnionNode from '../components/UnionNode';
import TreeToolbar from '../components/TreeToolbar';
import TreeLinksDialog from '../components/TreeLinksDialog';
import SearchFilterBar from '../components/SearchFilterBar';
import PersonModal from '../components/PersonModal';
import AddRelationshipModal from '../components/AddRelationshipModal';
import RelationshipModal from '../components/RelationshipModal';
import PersonDrawer from '../components/PersonDrawer';
import ShareDialog from '../components/ShareDialog';
import CollaborationDialog from '../components/CollaborationDialog';
import ImportDialog from '../components/ImportDialog';
import ExportMenu from '../components/ExportMenu';
import ConnectionSearch from '../components/ConnectionSearch';
import RelationshipResult from '../components/RelationshipResult';
import RouteComparison from '../components/RouteComparison';
import RouteLegend from '../components/RouteLegend';
import RouteGradientDefs from '../components/RouteGradientDefs';
import TimelineView from '../components/TimelineView';
import TreeTemplatesDialog from '../components/TreeTemplatesDialog';
import SuggestionsPanel from '../components/SuggestionsPanel';
import LanguageSelector from '../components/LanguageSelector';
import { CanvasSkeleton, ResultSkeleton } from '../components/Skeleton';

const nodeTypes = { personNode: PersonNode, unionNode: UnionNode };
const cloneData = (value) => JSON.parse(JSON.stringify(value || []));

function finitePosition(value, index) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  return Number.isFinite(x) && Number.isFinite(y)
    ? { x, y }
    : { x: 120 + (index % 5) * 260, y: 120 + Math.floor(index / 5) * 200 };
}

function descendantsOf(id, relationships) {
  const result = new Set();
  const walk = (current, seen) => {
    relationships.forEach((r) => {
      const a = r.personA || r.source;
      const b = r.personB || r.target;
      if (a === current && b && !seen.has(b)) {
        seen.add(b);
        result.add(b);
        walk(b, seen);
      }
    });
  };
  walk(id, new Set([id]));
  return result;
}

function Editor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { fitView, screenToFlowPosition } = useReactFlow();
  const store = useTreeStore();
  const { currentTree, people, relationships, fetchTree, saveTree, pushHistory, undo, redo, past, future } = store;
  const language = useAuthStore((s) => s.language || 'all');
  const token = useAuthStore((s) => s.token);
  const currentUser = useAuthStore((s) => s.user);
  const currentUserId = currentUser?.id;
  const ownPermissions = Array.isArray(currentTree?.permissions) ? currentTree.permissions : [];
  const isTreeOwner = Boolean(currentTree?.owner && String(currentTree.owner) === String(currentUserId));
  // Only the owner and the main admin have an unconditional bypass. Regular
  // admins need the matching global grant; collaborators need a tree-scoped grant.
  const isPrivileged = isTreeOwner || currentUser?.role === 'main_admin';
  const isRegularAdmin = currentUser?.role === 'admin';
  const hasGlobal = (permission) => can({ user: currentUser }, permission);
  const hasTreeGrant = (permission) => ownPermissions.includes(permission) ||
    (ownPermissions.includes('tree.edit') && /^(person\.|relationship\.|unknown\.)/.test(permission));
  const canEditPeople = Boolean(currentUser && (isPrivileged ||
    hasTreeGrant('person.create') || hasTreeGrant('person.edit') || hasTreeGrant('person.delete') ||
    hasTreeGrant('relationship.edit') || hasTreeGrant('unknown.manage') ||
    (isRegularAdmin && hasGlobal('tree.edit') && (
      hasGlobal('person.create') || hasGlobal('person.edit') || hasGlobal('person.delete') ||
      hasGlobal('relationship.edit') || hasGlobal('unknown.manage')
    ))));
  const canSaveTree = Boolean(currentUser && (isPrivileged || hasTreeGrant('tree.edit') ||
    (isRegularAdmin && hasGlobal('tree.edit'))));
  const canShareTree = Boolean(currentUser && (isPrivileged || hasTreeGrant('tree.publish') ||
    (isRegularAdmin && hasGlobal('tree.publish'))));
  const canLinkTrees = canShareTree;
  const canInviteTree = Boolean(currentUser && (isPrivileged || hasTreeGrant('invite.manage') ||
    (isRegularAdmin && hasGlobal('invite.manage'))));
  const canImport = Boolean(currentUser && (isPrivileged || hasTreeGrant('tree.upload') || hasGlobal('tree.upload')));

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [hidden, setHidden] = useState(() => new Set());
  const [drawerPerson, setDrawerPerson] = useState(null);
  const [personModal, setPersonModal] = useState(null);
  const [relationModal, setRelationModal] = useState(null);
  const [showAddRelative, setShowAddRelative] = useState(false);
  const [connectParams, setConnectParams] = useState(null);
  const [showShare, setShowShare] = useState(false);
  const [showCollaborators, setShowCollaborators] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [timelineView, setTimelineView] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analysisPair, setAnalysisPair] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [query, setQuery] = useState('');
  const [generation, setGeneration] = useState('all');
  const [filterIds, setFilterIds] = useState([]);
  const [savingPerson, setSavingPerson] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [presence, setPresence] = useState([]);
  const [remoteCursors, setRemoteCursors] = useState({});
  const suppressRemoteSaveRef = useRef(false);
  const remoteTimerRef = useRef(null);
  const lastCursorSentRef = useRef(0);

  const handleDeletePeople = useCallback(async (ids) => {
    const unique = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean))];
    if (!canEditPeople || !unique.length) return;
    const labels = unique.map((personId) => {
      const person = people.find((p) => p.id === personId);
      return displayName(person || { displayName: 'this person' });
    });
    const label = labels.length === 1 ? labels[0] : `${labels.length} people`;
    if (!window.confirm(`Delete ${label}? Their relationships will also be removed.`)) return;
    pushHistory();
    const results = await Promise.allSettled(unique.map((personId) => api.delete(`/members/${personId}`)));
    const failed = results.filter((result) => result.status === 'rejected');
    if (failed.length) {
      toast.error(`${failed.length} of ${unique.length} people could not be removed on the server.`);
      return;
    }
    const removed = new Set(unique.map(String));
    store.setPeople(people.filter((p) => !removed.has(String(p.id))));
    store.setRelationships(relationships.filter((r) => !removed.has(String(r.personA || r.source)) && !removed.has(String(r.personB || r.target))));
    setDrawerPerson(null);
    toast.success(labels.length === 1 ? 'Person deleted' : 'People deleted');
  }, [canEditPeople, people, relationships, pushHistory, store]);

  const handleDeletePerson = useCallback((personId) => handleDeletePeople([personId]), [handleDeletePeople]);

  useEffect(() => {
    let active = true;
    (async () => {
      const tree = await fetchTree(id);
      if (!active) return;
      if (!tree) { toast.error('Tree not found'); navigate('/dashboard'); return; }
      setLoaded(true);
    })();
    return () => { active = false; };
  }, [id, fetchTree, navigate]);

  // Collaboration room: REST writes remain authoritative; socket events tell
  // this editor when to refresh from Neon.
  useEffect(() => {
    if (!id || !token) return undefined;
    const socket = connectSocket(token);
    if (!socket) return undefined;

    const join = () => joinTree(id);
    if (socket.connected) join();
    else socket.once('connect', join);

    const offChanged = onTreeChanged((event) => {
      if (String(event?.treeId) !== String(id)) return;
      if (event.actorId && String(event.actorId) === String(currentUserId)) return;

      if (event.action === 'tree.deleted') {
        toast.error('This tree was deleted by its owner');
        navigate('/dashboard');
        return;
      }

      const refreshActions = [
        'tree.updated', 'person.created', 'person.updated', 'person.deleted',
        'relationship.created', 'relationship.deleted', 'invite.accepted',
        'collaborator.joined', 'collaborator.updated', 'collaborator.removed',
      ];
      if (!refreshActions.includes(event.action)) return;

      suppressRemoteSaveRef.current = true;
      clearTimeout(remoteTimerRef.current);
      remoteTimerRef.current = setTimeout(() => { suppressRemoteSaveRef.current = false; }, 3000);
      useTreeStore.getState().fetchTree(id);
      toast('Tree updated by a collaborator', { icon: '🔄' });
    });

    const offPresence = onTreePresence((event) => {
      if (String(event?.treeId) === String(id)) setPresence(event.users || []);
    });

    const offCursor = onCursorMove((event) => {
      if (String(event?.treeId) !== String(id)) return;
      if (event.user?.id && String(event.user.id) === String(currentUserId)) return;
      const position = event?.position;
      if (!position || typeof position.x !== 'number' || typeof position.y !== 'number') return;
      const key = String(event.user?.id || event.user?.email || 'guest');
      setRemoteCursors((prev) => ({
        ...prev,
        [key]: { ...event, key, receivedAt: Date.now() },
      }));
    });

    const offUser = onUserEvent((event) => {
      const payload = event?.payload || {};
      if (String(payload.treeId) !== String(id)) return;
      if (event.type === 'collaborator.removed') {
        toast.error('Your access to this tree was removed');
        navigate('/dashboard');
      } else if (event.type === 'collaborator.updated') {
        toast('Your access level changed', { icon: '🔑' });
        useTreeStore.getState().fetchTree(id);
      } else if (event.type === 'invite.created') {
        toast('Invitation link created', { icon: '✉️' });
      } else if (event.type === 'invite.accepted') {
        toast(`${payload.userName || 'A collaborator'} joined this tree`, { icon: '🎉' });
      }
    });

    return () => {
      socket.off('connect', join);
      offChanged();
      offPresence();
      offCursor();
      offUser();
      leaveTree(id);
      setPresence([]);
      setRemoteCursors({});
    };
  }, [id, token, currentUserId, navigate]);

  useEffect(() => () => clearTimeout(remoteTimerRef.current), []);

  // Remote cursors are ephemeral presence, not persisted data.
  useEffect(() => {
    const timer = setInterval(() => {
      setRemoteCursors((prev) => {
        const now = Date.now();
        const next = {};
        let changed = false;
        Object.entries(prev).forEach(([key, cursor]) => {
          if (now - cursor.receivedAt < 8000) next[key] = cursor;
          else changed = true;
        });
        return changed ? next : prev;
      });
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  const buildNodes = useCallback((list) => list.map((person, index) => ({
    id: person.id,
    type: person.type === 'union' ? 'unionNode' : 'personNode',
    position: finitePosition(person.position, index),
    data: { person },
  })), []);

  // Keep React Flow in sync with persisted people/relationships.
  useEffect(() => {
    if (!loaded) return;
    const hiddenSet = new Set(hidden);
    hidden.forEach((pid) => descendantsOf(pid, relationships).forEach((d) => hiddenSet.add(d)));
    const visible = people.filter((p) => !hiddenSet.has(p.id));
    const baseNodes = buildNodes(visible).map((node) => {
      const childCount = relationships.filter((r) => (r.personA || r.source) === node.id).length;
      return {
        ...node,
        data: {
          ...node.data,
          childCount,
          childrenHidden: hidden.has(node.id),
          canEdit: canEditPeople,
          onEdit: (p) => setPersonModal(p),
          onDelete: (pid) => handleDeletePerson(pid),
          onToggleChildren: (pid) => setHidden((prev) => {
            const next = new Set(prev);
            if (next.has(pid)) next.delete(pid); else next.add(pid);
            return next;
          }),
        },
      };
    });
    setNodes(baseNodes);
    setEdges(relationships
      .filter((r) => !hiddenSet.has(r.personA || r.source) && !hiddenSet.has(r.personB || r.target))
      .map(edgeStyleFor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, relationships, hidden, loaded, buildNodes, canEditPeople, handleDeletePerson]);

  const highlighted = useMemo(() => {
    const hasResult = Boolean(analysis?.found);
    const selected = hasResult ? [] : (filterIds.length ? filterIds : (analysisPair ? [analysisPair.a?.id, analysisPair.b?.id].filter(Boolean) : []));
    return applyHighlight(nodes, edges, hasResult ? analysis : null, selected);
  }, [nodes, edges, analysis, analysisPair, filterIds]);

  const autosavePayload = useMemo(() => ({ people, relationships }), [people, relationships]);
  const { status: saveStatus, saveNow } = useAutoSave(
    autosavePayload,
    async (payload) => {
      // A collaborator's change was just fetched; never echo it back as a save.
      if (suppressRemoteSaveRef.current) {
        suppressRemoteSaveRef.current = false;
        return { success: true, tree: useTreeStore.getState().currentTree };
      }
      const res = await saveTree(id, payload);
      if (!res.success) throw new Error(res.message || 'Save failed');
      return res;
    },
    { delay: 1200, enabled: loaded && canSaveTree }
  );

  const handleSaveNow = async () => {
    if (!canSaveTree) return;
    const ok = await saveNow();
    if (ok) toast.success('Tree saved');
    else toast.error('Could not save tree');
  };

  const handlePersonSave = async (payload) => {
    if (!canEditPeople) return;
    setSavingPerson(true);
    pushHistory();
    try {
      if (payload.id) {
        const { data } = await api.put(`/members/${payload.id}`, payload);
        const updated = data.person || payload;
        store.setPeople(people.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
        toast.success('Person updated');
      } else {
        const { data } = await api.post('/members', { ...payload, treeId: id, position: payload.position || { x: 240 + Math.random() * 300, y: 160 + Math.random() * 220 } });
        const created = data.person || data.data?.person;
        const rels = data.relationships || [];
        store.setPeople([...people, created].filter(Boolean));
        store.setRelationships([...relationships, ...rels]);
        toast.success('Person added to your tree');
      }
      setPersonModal(null);
      setDrawerPerson(null);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save person'));
    } finally { setSavingPerson(false); }
  };

  const handleFamilyRelationshipSave = async (payload) => {
    if (!canEditPeople) return;
    setSavingPerson(true);
    pushHistory();
    try {
      const { data } = await api.post('/relationships/add-family', { ...payload, treeId: id });
      const createdPeople = [...(data.createdPeople || [])];
      if (data.person && !createdPeople.some((p) => String(p.id) === String(data.person.id))) {
        createdPeople.push(data.person);
      }
      const knownPeople = new Set(people.map((p) => String(p.id)));
      const newPeople = createdPeople.filter((p) => !knownPeople.has(String(p.id)));
      if (newPeople.length) store.setPeople([...people, ...newPeople]);

      const knownRelationships = new Set(relationships.map((r) => String(r.id)));
      const newRelationships = (data.relationships || []).filter((r) => !knownRelationships.has(String(r.id)));
      if (newRelationships.length) store.setRelationships([...relationships, ...newRelationships]);

      // Relationship terminology and red/blue routes are derived from the
      // authoritative typed graph, so clear stale analyses after an edit.
      setAnalysis(null);
      setAnalysisPair(null);
      setFilterIds([]);
      toast.success(payload.relation === 'root' ? 'Family member added' : 'Relationship saved');
      setShowAddRelative(false);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save relationship'));
    } finally {
      setSavingPerson(false);
    }
  };

  const handleRelationshipSave = async (payload) => {
    if (!canEditPeople) return;
    try {
      const { data } = await api.post('/relationships', { treeId: id, ...payload });
      const created = data.relationship || data.data?.relationship;
      if (created) {
        pushHistory();
        store.setRelationships([...relationships, created]);
      }
      toast.success('Relationship created');
      setRelationModal(null);
      setConnectParams(null);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not create relationship'));
    }
  };

  const handleEdgeDelete = useCallback(async (removed) => {
    if (!canEditPeople || !removed.length) return;
    const label = removed.length === 1 ? 'this relationship' : `${removed.length} relationships`;
    if (!window.confirm(`Remove ${label}? This will be saved to the tree.`)) return;
    const results = await Promise.allSettled(removed.map((e) => api.delete(`/relationships/${e.id}`)));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length) {
      toast.error(`${failed.length} relationship${failed.length > 1 ? 's' : ''} could not be removed on the server.`);
      return;
    }
    pushHistory();
    store.setRelationships(relationships.filter((r) => !removed.some((e) => e.id === r.id)));
    toast.success('Relationship removed');
  }, [canEditPeople, relationships, pushHistory, store]);

  const handleAutoArrange = () => {
    if (!canSaveTree) return;
    pushHistory();
    const layout = autoArrange(people, relationships);
    store.setPeople(people.map((p) => ({ ...p, position: layout[p.id] || p.position })));
    setTimeout(() => fitView({ padding: .2, duration: 500 }), 120);
    toast.success('Tree arranged by generation');
  };

  const handleApplyTemplate = (template) => {
    if (!canSaveTree) return;
    pushHistory();
    store.setPeople(cloneData(template.people));
    store.setRelationships(cloneData(template.relationships));
    setHidden(new Set());
    setAnalysis(null);
    setAnalysisPair(null);
    setFilterIds([]);
    setTimelineView(false);
    setTimeout(() => fitView({ padding: .25, duration: 500 }), 160);
    toast.success(`${template.label} template applied`);
  };

  const handleSuggestionAction = (action, target) => {
    if (action === 'edit') {
      setPersonModal(target);
      setTimelineView(false);
    } else if (action === 'connect') {
      setShowConnect(true);
    } else if (action === 'arrange') {
      handleAutoArrange();
      setTimelineView(false);
    } else if (action === 'review') {
      toast('Open a relationship to confirm its details', { icon: '🔎' });
    }
  };

  const handleUndo = () => { if (canSaveTree && undo()) setTimeout(() => fitView({ duration: 300 }), 80); };
  const handleRedo = () => { if (canSaveTree && redo()) setTimeout(() => fitView({ duration: 300 }), 80); };

  const handleNodeDragStop = (_event, node) => {
    if (!canSaveTree || !node?.position) return;
    store.setPeople(people.map((p) => (p.id === node.id ? { ...p, position: node.position } : p)));
  };

  const handleCanvasMouseMove = useCallback((event) => {
    if (!id || !loaded || timelineView) return;
    const now = Date.now();
    if (now - lastCursorSentRef.current < 60) return;
    lastCursorSentRef.current = now;
    try {
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      sendCursor(id, { x: position.x, y: position.y });
    } catch {
      // The canvas has not been measured yet; the next move will be sent.
    }
  }, [id, loaded, timelineView, screenToFlowPosition]);

  const handleResult = (result, pair) => {
    setAnalysis(result);
    setAnalysisPair(pair);
    setFilterIds([]);
    setAnalyzing(false);
    if (result?.found) {
      const route = result.primary || result.allRoutes?.[0];
      const ids = route?.path || [result.personA?.id, result.personB?.id].filter(Boolean);
      const present = ids.filter((pid) => nodes.some((n) => n.id === pid));
      if (present.length) setTimeout(() => fitView({ nodes: present.map((pid) => ({ id: pid })), padding: .55, duration: 600, maxZoom: 1.1 }), 180);
    }
  };

  const handleHighlightRoute = (route) => {
    setAnalysis((prev) => prev ? { ...prev, primary: route, comparisonMode: Boolean(prev.paternal && prev.maternal) } : prev);
  };

  const onConnect = (params) => {
    if (!canEditPeople) return;
    setConnectParams(params);
    setRelationModal({ source: params.source, target: params.target });
  };

  const counts = { people: people.length, relationships: relationships.length };

  // React Flow emits local changes before any REST call. Route removals through
  // the confirmed API handlers so the canvas never promises a delete that did
  // not happen, and block layout changes for read-only viewers.
  const applyNodeChanges = useCallback((changes) => {
    const removals = canEditPeople
      ? changes.filter((change) => change.type === 'remove').map((change) => change.id)
      : [];
    if (removals.length) void handleDeletePeople(removals);
    const allowed = changes.filter((change) => (
      change.type !== 'remove' && (canSaveTree || change.type !== 'position')
    ));
    if (allowed.length) onNodesChange(allowed);
  }, [canEditPeople, canSaveTree, handleDeletePeople, onNodesChange]);

  const applyEdgeChanges = useCallback((changes) => {
    const removals = canEditPeople
      ? changes.filter((change) => change.type === 'remove')
      : [];
    if (removals.length) void handleEdgeDelete(removals);
    const allowed = changes.filter((change) => change.type !== 'remove');
    if (allowed.length) onEdgesChange(allowed);
  }, [canEditPeople, handleEdgeDelete, onEdgesChange]);

  return (
    <div className="h-screen flex overflow-hidden relative">
      <BackgroundBlobs />
      <RouteGradientDefs />
      <Sidebar />

      <div className="relative z-10 flex-1 min-w-0 flex flex-col lg:pl-[17rem]">
        {/* Header */}
        <div className="flex items-center gap-3 px-3 sm:px-5 py-2.5 shrink-0" style={{ background: 'rgba(9,8,18,.85)', borderBottom: '1px solid rgba(255,255,255,.07)' }}>
          <button type="button" onClick={() => navigate('/dashboard')} className="btn-ghost !px-2.5 !py-2" aria-label="Back to dashboard"><ArrowLeft size={16} /><span className="hidden sm:inline">Back</span></button>
          <div className="min-w-0 flex-1">
            <h1 className="text-sm sm:text-base font-semibold truncate" style={{ fontFamily: 'Cinzel, serif' }}>{currentTree?.title || 'Loading tree…'}</h1>
            <p className="text-[10px] muted-text flex items-center gap-3"><span className="flex items-center gap-1"><Users size={10} /> {counts.people}</span><span className="flex items-center gap-1"><Link2 size={10} /> {counts.relationships}</span>{presence.length > 1 && <span className="hidden sm:flex items-center gap-1 text-[#86efac]"><span className="w-1.5 h-1.5 rounded-full bg-[#86efac]" /> {presence.length} online</span>}<span className="hidden sm:flex items-center gap-1"><Cloud size={10} /> {canSaveTree ? (saveStatus === 'saving' ? 'Saving…' : saveStatus === 'saved' ? 'Saved' : 'Autosave on') : 'Read only'}</span></p>
          </div>
          <div className="hidden md:block"><LanguageSelector compact /></div>
          {canInviteTree && <button type="button" onClick={() => setShowCollaborators(true)} className="btn-ghost !text-xs" aria-label="Invite collaborators"><Users size={14} /><span className="hidden lg:inline">Invite</span></button>}
          {canShareTree && <button type="button" onClick={() => setShowShare(true)} className="btn-ghost !text-xs"><span className="hidden lg:inline">Share</span></button>}
          <ExportMenu tree={currentTree} people={people} relationships={relationships} buttonClass="btn-ghost !text-xs" />
        </div>

        <TreeToolbar
          canEdit={canEditPeople}
          canEditPeople={canEditPeople}
          canSaveTree={canSaveTree}
          canLinkTrees={canLinkTrees}
          canImport={canImport}
          canInvite={canInviteTree}
          canShare={canShareTree}
          onAddPerson={() => setShowAddRelative(true)}
          onAddRelationship={() => setRelationModal({})}
          onAutoArrange={handleAutoArrange}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onSave={handleSaveNow}
          onShare={() => setShowShare(true)}
          onInvite={() => setShowCollaborators(true)}
          onLinks={() => setShowLinks(true)}
          onImport={() => setShowImport(true)}
          onTemplates={() => setShowTemplates(true)}
          onSuggest={() => setShowSuggestions(true)}
          onTimeline={() => setTimelineView((v) => !v)}
          timelineActive={timelineView}
          onFind={() => setShowConnect((v) => !v)}
          findActive={showConnect}
          saveStatus={canSaveTree ? saveStatus : ''}
        />

        <SearchFilterBar people={people} query={query} onQueryChange={setQuery} generation={generation} onGenerationChange={setGeneration} onHighlight={setFilterIds} onClear={() => setFilterIds([])} />

        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 relative" onMouseMove={handleCanvasMouseMove}>
            {timelineView ? (
              <TimelineView people={people} relationships={relationships} onPersonClick={(p) => setDrawerPerson(p)} />
            ) : !loaded ? (
              <CanvasSkeleton />
            ) : (
              <ReactFlow
                nodes={highlighted.nodes}
                edges={highlighted.edges}
                onNodesChange={applyNodeChanges}
                onEdgesChange={applyEdgeChanges}
                onNodeDragStop={handleNodeDragStop}
                onConnect={onConnect}
                onNodeClick={(_e, node) => { if (node.type !== 'unionNode') setDrawerPerson(node.data.person); }}
                nodeTypes={nodeTypes}
                fitView
                fitViewOptions={{ padding: .25 }}
                nodesDraggable={canSaveTree}
                nodesConnectable={canEditPeople}
                edgesReconnectable={canEditPeople}
                connectionMode={ConnectionMode.Loose}
                connectionLineStyle={{ stroke: '#3b82f6', strokeWidth: 2.5 }}
                defaultEdgeOptions={{ type: 'smoothstep' }}
                deleteKeyCode={canEditPeople ? ['Backspace', 'Delete'] : null}
                proOptions={{ hideAttribution: true }}
                minZoom={.15}
                maxZoom={2}
                style={{ background: 'transparent' }}
              >
                <Background color="#3b82f6" gap={48} size={1} style={{ opacity: .09 }} />
                <Controls position="bottom-left" />
                <MiniMap
                  position="bottom-right"
                  pannable
                  zoomable
                  nodeColor={(node) => node.data?.person?.isUnknown ? '#3b82f6' : node.data?.highlight ? '#a78bfa' : '#4b3b63'}
                  maskColor="rgba(9,8,18,.78)"
                />
                <ViewportPortal>
                  {Object.values(remoteCursors).map((cursor) => (
                    <div
                      key={cursor.key}
                      className="pointer-events-none absolute z-50"
                      style={{ transform: `translate(${cursor.position.x}px, ${cursor.position.y}px)` }}
                    >
                      <MousePointer2 size={20} color="#93c5fd" fill="#3b82f6" aria-hidden="true" />
                      <span
                        className="ml-3 -mt-1 inline-block whitespace-nowrap rounded-lg px-2 py-1 text-[10px] font-medium"
                        style={{ background: '#3b82f6', color: '#061024', boxShadow: '0 4px 14px rgba(59,130,246,.45)' }}
                      >
                        {cursor.user?.name || 'Collaborator'}
                      </span>
                    </div>
                  ))}
                </ViewportPortal>
              </ReactFlow>
            )}
            {!timelineView && loaded && people.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="text-center glass-card px-8 py-7">
                  <p className="text-lg font-semibold text-gradient">Your canvas is ready</p>
                  <p className="text-xs muted-text mt-2">Click “Add Family Member” to begin building your family tree.</p>
                </div>
              </div>
            )}
          </div>

          <AnimatePresence>
            {showConnect && (
              <motion.aside
                initial={{ x: 420, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 420, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 260, damping: 30 }}
                className="absolute sm:relative inset-y-0 right-0 z-40 w-full sm:w-[25rem] lg:w-[28rem] overflow-y-auto p-4 space-y-4"
                style={{ background: 'rgba(11,9,22,.96)', borderLeft: '1px solid rgba(59,130,246,.2)', backdropFilter: 'blur(20px)' }}
                aria-label="Connection finder panel"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-gradient">Find a connection</h2>
                  <button type="button" onClick={() => setShowConnect(false)} className="p-2 rounded-xl muted-text hover:text-white" aria-label="Close connection panel"><X size={17} /></button>
                </div>

                <ConnectionSearch people={people} treeId={id} onResult={handleResult} compact />

                {analyzing && <ResultSkeleton />}
                {analysis && !analyzing && (
                  <>
                    <RelationshipResult result={analysis} people={people} language={language} onHighlightRoute={handleHighlightRoute} onViewTree={() => setShowConnect(false)} />
                    <RouteComparison result={analysis} people={people} language={language} onHighlight={handleHighlightRoute} />
                    <RouteLegend />
                  </>
                )}
              </motion.aside>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {showSuggestions && (
              <motion.aside
                initial={{ x: 420, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 420, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 260, damping: 30 }}
                className="absolute sm:relative inset-y-0 right-0 z-40 w-full sm:w-[22rem] overflow-y-auto p-4"
                style={{ background: 'rgba(11,9,22,.96)', borderLeft: '1px solid rgba(59,130,246,.2)', backdropFilter: 'blur(20px)' }}
                aria-label="Smart suggestions"
              >
                <div className="flex items-center justify-between mb-5">
                  <span className="text-[10px] uppercase tracking-widest muted-text">Assistant</span>
                  <button type="button" onClick={() => setShowSuggestions(false)} className="p-2 rounded-xl muted-text hover:text-white" aria-label="Close suggestions"><X size={17} /></button>
                </div>
                <SuggestionsPanel people={people} relationships={relationships} onAction={handleSuggestionAction} />
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      </div>

      <TreeTemplatesDialog
        key={`templates-${showTemplates}`}
        isOpen={showTemplates}
        onClose={() => setShowTemplates(false)}
        onApply={handleApplyTemplate}
        currentPeopleCount={counts.people}
        currentRelationshipsCount={counts.relationships}
      />
      <PersonModal
        key={`person-${Boolean(personModal)}-${personModal?.id || 'new'}`}
        isOpen={Boolean(personModal)}
        editPerson={personModal?.id ? personModal : null}
        treeId={currentTree?.id}
        onClose={() => setPersonModal(null)}
        onSave={handlePersonSave}
        saving={savingPerson}
      />
      <AddRelationshipModal
        key={`add-relative-${showAddRelative}-${drawerPerson?.id || people[0]?.id || 'none'}`}
        isOpen={showAddRelative}
        onClose={() => setShowAddRelative(false)}
        onSave={handleFamilyRelationshipSave}
        people={people}
        relationships={relationships}
        saving={savingPerson}
        initialSubjectId={drawerPerson?.id || people[0]?.id || null}
      />
      <RelationshipModal
        key={`relation-${Boolean(relationModal)}-${connectParams?.source || relationModal?.source || ''}-${connectParams?.target || relationModal?.target || ''}`}
        isOpen={Boolean(relationModal)}
        people={people}
        connectParams={connectParams || relationModal}
        onClose={() => { setRelationModal(null); setConnectParams(null); }}
        onSave={handleRelationshipSave}
      />
      <PersonDrawer person={drawerPerson} people={people} relationships={relationships} canEdit={canEditPeople} onClose={() => setDrawerPerson(null)} onEdit={(p) => setPersonModal(p)} />
      <ShareDialog key={`share-${showShare}-${currentTree?.id || 'none'}`} isOpen={showShare} onClose={() => setShowShare(false)} tree={currentTree} />
      <CollaborationDialog isOpen={showCollaborators} onClose={() => setShowCollaborators(false)} tree={currentTree} canManage={canInviteTree} />
      <TreeLinksDialog isOpen={showLinks} onClose={() => setShowLinks(false)} tree={currentTree} canManage={canLinkTrees} />
      <ImportDialog isOpen={showImport} onClose={() => setShowImport(false)} />
    </div>
  );
}

export default function TreeEditor() {
  return <ReactFlowProvider><Editor /></ReactFlowProvider>;
}
