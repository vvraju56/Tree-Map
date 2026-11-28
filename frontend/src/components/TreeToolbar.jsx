import { useEffect, useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { UserPlus, Users, Link2, LayoutGrid, ZoomIn, ZoomOut, Maximize2, Undo2, Redo2, Save, Share2, Download, Upload, Network, MoreHorizontal, Check, Cloud, CalendarRange, LayoutTemplate, Sparkles } from 'lucide-react';

function ToolButton({ icon: Icon, label, onClick, disabled, primary, active }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-2.5 sm:px-3 py-2 rounded-xl text-[10px] sm:text-xs font-medium whitespace-nowrap transition-all disabled:opacity-40"
      style={primary ? { background: 'linear-gradient(135deg,#93c5fd,#c084fc)', color: '#061024' } : active ? { background: 'rgba(59,130,246,.2)', color: '#3b82f6', border: '1px solid rgba(59,130,246,.45)' } : { color: '#cfc8dd' }}
    >
      <Icon size={16} /> <span>{label}</span>
    </button>
  );
}

export default function TreeToolbar({ canEdit = false, canEditPeople = canEdit, canSaveTree = canEdit, canLinkTrees = canEdit, canImport = canEdit, canInvite = false, canShare = false, onAddPerson, onAddRelationship, onAutoArrange, onUndo, onRedo, onSave, onShare, onInvite, onLinks, onImport, onFind, onExport, onTimeline, timelineActive = false, onTemplates, onSuggest, saving = false, saveStatus = 'idle', findActive = false }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const [more, setMore] = useState(false);
  const moreRef = useRef(null);

  useEffect(() => {
    if (!more) return undefined;
    const closeOnOutside = (event) => {
      if (moreRef.current && !moreRef.current.contains(event.target)) setMore(false);
    };
    const closeOnEscape = (event) => { if (event.key === 'Escape') setMore(false); };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [more]);

  const editTools = [
    ...(canEditPeople ? [
      { key: 'person', icon: UserPlus, label: 'Add Family Member', onClick: onAddPerson },
      { key: 'relation', icon: Link2, label: 'Add Relationship', onClick: onAddRelationship },
    ] : []),
    ...(canSaveTree ? [
      { key: 'arrange', icon: LayoutGrid, label: 'Auto Arrange', onClick: onAutoArrange },
      { key: 'undo', icon: Undo2, label: 'Undo', onClick: onUndo },
      { key: 'redo', icon: Redo2, label: 'Redo', onClick: onRedo },
      { key: 'save', icon: Save, label: saving ? 'Saving' : 'Save', onClick: onSave },
    ] : []),
  ];

  const viewTools = [
    ...(onTimeline ? [{ key: 'timeline', icon: CalendarRange, label: timelineActive ? 'Canvas View' : 'Timeline', onClick: onTimeline }] : []),
    { key: 'zoomin', icon: ZoomIn, label: 'Zoom In', onClick: () => zoomIn({ duration: 250 }) },
    { key: 'zoomout', icon: ZoomOut, label: 'Zoom Out', onClick: () => zoomOut({ duration: 250 }) },
    { key: 'fit', icon: Maximize2, label: 'Fit View', onClick: () => fitView({ padding: .2, duration: 400 }) },
  ];

  const extraTools = [
    ...(canSaveTree ? [{ key: 'templates', icon: LayoutTemplate, label: 'Templates', onClick: onTemplates }] : []),
    ...(canEditPeople ? [{ key: 'suggest', icon: Sparkles, label: 'Suggestions', onClick: onSuggest }] : []),
    ...(canLinkTrees ? [{ key: 'links', icon: Link2, label: 'Link Trees', onClick: onLinks }] : []),
    ...(canImport ? [{ key: 'import', icon: Upload, label: 'Import', onClick: onImport }] : []),
    ...(canInvite ? [{ key: 'invite', icon: Users, label: 'Invite', onClick: onInvite }] : []),
    ...(canShare ? [{ key: 'share', icon: Share2, label: 'Share', onClick: onShare }] : []),
    ...(onExport ? [{ key: 'export', icon: Download, label: 'Export', onClick: onExport }] : []),
    { key: 'find', icon: Network, label: 'Find Relationship', onClick: onFind },
  ];

  return (
    <div ref={moreRef} className="relative z-30 px-3 py-2" style={{ background: 'rgba(11,9,22,.9)', backdropFilter: 'blur(16px)', borderBottom: '1px solid rgba(59,130,246,.12)' }}>
      <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar-x">
        <div className="hidden sm:flex items-center gap-1">{editTools.map(({ key, ...props }) => <ToolButton key={key} {...props} />)}</div>
        <div className="flex items-center gap-1">{viewTools.map(({ key, ...props }) => <ToolButton key={key} {...props} />)}</div>
        <div className="hidden lg:flex items-center gap-1">{extraTools.map(({ key, ...props }) => <ToolButton key={key} {...props} active={(key === 'find' && findActive) || (key === 'timeline' && timelineActive)} />)}</div>
        {saveStatus && <span className="hidden md:flex items-center gap-1 text-[10px] muted-text ml-1"><Cloud size={12} /> {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'saved' ? <span className="flex items-center gap-1 text-[#86efac]"><Check size={11} /> Saved</span> : saveStatus === 'error' ? 'Save failed' : 'Autosave on'}</span>}
        <button type="button" onClick={() => setMore((v) => !v)} className="lg:hidden p-2 rounded-xl glass" aria-label="More tools" aria-expanded={more}><MoreHorizontal size={17} /></button>
      </div>

      {more && (
        <div className="absolute right-3 top-full mt-1 z-40 w-56 glass-card p-1.5 lg:hidden">
          {[...editTools, ...extraTools].map((t) => (
            <button key={t.key} type="button" onClick={() => { setMore(false); t.onClick?.(); }} className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs hover:bg-white/10 text-left" aria-label={t.label}>
              <t.icon size={14} color="#3b82f6" /> {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
