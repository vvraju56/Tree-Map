import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, GitBranch, Users, X } from 'lucide-react';
import TREE_TEMPLATES from '../utils/treeTemplates';

export default function TreeTemplatesDialog({ isOpen, onClose, onApply, currentPeopleCount = 0, currentRelationshipsCount = 0 }) {
  const [selected, setSelected] = useState(null);

  const cancelSelection = () => setSelected(null);
  const close = () => { setSelected(null); onClose(); };
  const confirmApply = () => {
    if (!selected) return;
    onApply(selected);
    close();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[82] flex items-center justify-center p-4">
          <motion.button type="button" aria-label="Close templates" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={close} />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            className="relative w-full max-w-3xl glass-card p-6"
            role="dialog"
            aria-modal="true"
            aria-label={selected ? 'Confirm tree template replacement' : 'Tree templates'}
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <h2 className="text-lg font-semibold text-gradient">{selected ? 'Replace the current tree?' : 'Start from a template'}</h2>
                <p className="text-xs muted-text mt-1">
                  {selected
                    ? 'This needs explicit confirmation. No template is applied until you confirm below.'
                    : 'Templates replace the current canvas, not just the on-screen layout. Choose one to review what changes.'}
                </p>
              </div>
              <button type="button" onClick={close} className="p-2 rounded-xl muted-text hover:text-white" aria-label="Close"><X size={17} /></button>
            </div>

            {!selected ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {TREE_TEMPLATES.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => setSelected(template)}
                    className="text-left p-4 rounded-2xl transition-all hover:-translate-y-0.5"
                    style={{ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(59,130,246,.18)' }}
                  >
                    <span className="w-10 h-10 rounded-2xl flex items-center justify-center mb-3" style={{ background: 'linear-gradient(135deg,rgba(59,130,246,.22),rgba(167,139,250,.22))' }}>
                      {template.id === 'three-generations' ? <GitBranch size={18} color="#3b82f6" /> : <Users size={18} color="#3b82f6" />}
                    </span>
                    <p className="text-sm font-semibold">{template.label}</p>
                    <p className="text-[11px] muted-text mt-1 leading-relaxed">{template.description}</p>
                    <p className="text-[10px] muted-text mt-3">{template.people.length} people · {template.relationships.length} links</p>
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-3 p-4 rounded-2xl" style={{ background: 'rgba(251,191,36,.08)', border: '1px solid rgba(251,191,36,.3)' }} role="alert">
                  <AlertTriangle size={18} color="#fbbf24" className="shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-[#fbbf24]">This replaces {currentPeopleCount} people and {currentRelationshipsCount} relationships on this tree.</p>
                    <p className="muted-text">The “{selected.label}” template will add {selected.people.length} people and {selected.relationships.length} links. The previous canvas stays in undo history, but the replacement is saved to this tree by autosave if you confirm.</p>
                  </div>
                </div>
                <div className="flex justify-end gap-3">
                  <button type="button" className="btn-ghost !text-xs" onClick={cancelSelection}>Keep my tree</button>
                  <button type="button" className="btn-primary !text-xs" onClick={confirmApply}>Replace with “{selected.label}”</button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
