import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, FileJson, FileText, FileImage, Archive } from 'lucide-react';
import toast from 'react-hot-toast';
import useTreeStore from '../store/treeStore';
import { buildKinmapPayload, downloadJson, downloadServerExport, exportElementAsPNG, slugify } from '../utils/exportUtils';

const OPTIONS = [
  { key: 'kinmap', label: 'KinMap Backup', ext: '.kinmap', icon: Archive },
  { key: 'json', label: 'JSON', ext: '.json', icon: FileJson },
  { key: 'pdf', label: 'PDF', ext: '.pdf', icon: FileText },
  { key: 'png', label: 'PNG image', ext: '.png', icon: FileImage },
];

export default function ExportMenu({ tree, people = [], relationships = [], publicView = false, buttonClass = 'btn-ghost' }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const ref = useRef(null);
  const exportUrl = useTreeStore((s) => s.exportUrl);
  const exportPdfUrl = useTreeStore((s) => s.exportPdfUrl);
  const publicPdfUrl = useTreeStore((s) => s.publicPdfUrl);
  const exportPngUrl = useTreeStore((s) => s.exportPngUrl);

  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const allowed = !publicView || tree?.settings?.allowDownload !== false;
  const slug = tree?.publicSlug || tree?.slug;
  const name = slugify(tree?.title || 'kinmap-tree');
  const labelFor = (option) => (option.key === 'png' && publicView ? 'PNG of current view' : option.label);

  const handle = async (key) => {
    if (!tree?.id) { toast.error('No tree to export yet'); return; }
    setBusy(key);
    try {
      if (key === 'kinmap') {
        downloadJson(buildKinmapPayload(tree, people, relationships), `${name}.kinmap`);
      } else if (key === 'json') {
        if (publicView) {
          downloadJson(buildKinmapPayload(tree, people, relationships), `${name}.json`);
        } else {
          await downloadServerExport(exportUrl(tree.id, 'json'), `${name}.json`);
        }
      } else if (key === 'pdf') {
        if (publicView) {
          if (!slug) throw new Error('This shared link cannot be exported as PDF');
          await downloadServerExport(publicPdfUrl(slug), `${name}.pdf`);
        } else {
          await downloadServerExport(exportPdfUrl(tree.id), `${name}.pdf`);
        }
      } else if (key === 'png') {
        if (publicView) {
          const element = document.querySelector('.react-flow__viewport') || document.querySelector('.react-flow');
          if (!element) throw new Error('Canvas is not ready');
          await exportElementAsPNG(element, `${name}.png`);
        } else {
          await downloadServerExport(exportPngUrl(tree.id), `${name}.png`);
        }
      }
      const option = OPTIONS.find((o) => o.key === key);
      toast.success(`${option ? labelFor(option) : 'Export'} complete`);
    } catch (err) {
      toast.error(err?.message || 'Export failed');
    } finally {
      setBusy('');
      setOpen(false);
    }
  };

  if (!allowed) return null;

  return (
    <div className="relative" ref={ref}>
      <button type="button" className={buttonClass} onClick={() => setOpen((v) => !v)} aria-label="Export tree" aria-expanded={open}>
        <Download size={16} /> <span className="hidden sm:inline">Export</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} className="absolute right-0 top-full mt-2 w-52 glass-card p-1.5 z-50" role="menu">
            {OPTIONS.map((option) => (
              <button key={option.key} type="button" onClick={() => handle(option.key)} className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs hover:bg-white/10 text-left" role="menuitem" disabled={Boolean(busy)}>
                <option.icon size={15} color="#3b82f6" />
                <span className="flex-1">{labelFor(option)}</span>
                <span className="text-[10px] muted-text">{busy === option.key ? '…' : option.ext}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
