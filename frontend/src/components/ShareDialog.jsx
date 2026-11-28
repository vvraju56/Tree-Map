import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import QRCode from 'qrcode';
import { X, Globe, Link2, Lock, Copy, Check, Send, MessageCircle, Camera, Settings2 } from 'lucide-react';
import toast from 'react-hot-toast';
import useTreeStore from '../store/treeStore';

const VISIBILITY = [
  { value: 'public', label: 'Public', icon: Globe, desc: 'Discoverable and viewable by anyone.' },
  { value: 'unlisted', label: 'Unlisted', icon: Link2, desc: 'Only people with the link can view.' },
  { value: 'private', label: 'Private', icon: Lock, desc: 'Only you and invited collaborators.' },
];

const TOGGLES = [
  { key: 'showBirthDate', label: 'Show birth dates' },
  { key: 'showPhoto', label: 'Show photos' },
  { key: 'showContact', label: 'Show contact details' },
  { key: 'allowDownload', label: 'Allow downloads' },
  { key: 'allowPublicRelationshipSearch', label: 'Allow public relationship search' },
];

function settingsFromTree(tree) {
  return {
    showBirthDate: tree?.settings?.showBirthDate !== false,
    showPhoto: tree?.settings?.showPhoto !== false,
    showContact: Boolean(tree?.settings?.showContact),
    allowDownload: tree?.settings?.allowDownload !== false,
    allowPublicRelationshipSearch: tree?.settings?.allowPublicRelationshipSearch !== false,
  };
}

export default function ShareDialog({ isOpen, onClose, tree, readOnly = false }) {
  const shareTree = useTreeStore((s) => s.shareTree);
  const [visibility, setVisibility] = useState(tree?.visibility || 'private');
  const [settings, setSettings] = useState(() => settingsFromTree(tree));
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const url = useMemo(() => {
    if (!tree?.publicSlug) return '';
    return `${window.location.origin}/public/${tree.publicSlug}`;
  }, [tree?.publicSlug]);

  useEffect(() => {
    let active = true;
    const generate = async () => {
      const value = url
        ? await QRCode.toDataURL(url, { width: 180, margin: 1, color: { dark: '#0b1730', light: '#ffffff' } }).catch(() => '')
        : '';
      if (active) setQr(value);
    };
    generate();
    return () => { active = false; };
  }, [url]);

  const copy = async () => {
    if (!url) { toast.error('Save sharing settings first to create a link'); return; }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success('Share link copied');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Clipboard access was denied — copy the link manually.');
    }
  };

  const save = async () => {
    if (!tree?.id) return;
    setSaving(true);
    const res = await shareTree(tree.id, { visibility, settings });
    setSaving(false);
    if (res.success) toast.success('Sharing settings updated');
    else toast.error(res.message || 'Could not update sharing');
  };

  const shareText = `Explore this family tree on KinMap: ${url}`;
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const telegram = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent('Family tree on KinMap')}`;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button type="button" aria-label="Close dialog" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label="Share tree" initial={{ opacity: 0, y: 34, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: .98 }} className="relative w-full sm:max-w-xl max-h-[94vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-semibold text-gradient">Share “{tree?.title || 'tree'}”</h2>
                <p className="text-xs muted-text mt-1">{readOnly ? 'Copy or scan the public link to share this tree.' : 'Choose who can see this tree and what they can access.'}</p>
              </div>
              <button type="button" onClick={onClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            {!readOnly && <div className="space-y-2">
              {VISIBILITY.map(({ value, label, icon: Icon, desc }) => (
                <button key={value} type="button" onClick={() => setVisibility(value)} className="w-full text-left p-3.5 rounded-2xl transition-all flex items-start gap-3" style={visibility === value ? { background: 'rgba(59,130,246,.13)', border: '1px solid rgba(59,130,246,.5)' } : { background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)' }} aria-pressed={visibility === value}>
                  <Icon size={18} color={visibility === value ? '#3b82f6' : '#a09bb5'} className="mt-0.5" />
                  <span><span className="block text-sm font-semibold">{label}</span><span className="block text-[11px] muted-text">{desc}</span></span>
                </button>
              ))}
            </div>}

            {!readOnly && <div className="mt-5">
              <p className="label-dark flex items-center gap-2"><Settings2 size={13} /> Visitor permissions</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {TOGGLES.map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 text-xs p-2.5 rounded-xl cursor-pointer" style={{ background: 'rgba(255,255,255,.04)' }}>
                    <input type="checkbox" checked={Boolean(settings[key])} onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.checked }))} className="accent-[#3b82f6]" />
                    {label}
                  </label>
                ))}
              </div>
            </div>}

            {!readOnly && <button type="button" onClick={save} className="btn-primary w-full mt-5" disabled={saving}>{saving ? 'Saving…' : 'Save sharing settings'}</button>}

            <div className="divider my-5" />

            <div>
              <p className="label-dark">Public link</p>
              <div className="flex gap-2">
                <input readOnly value={url || 'Save settings to generate a link'} className="input-dark !text-xs" aria-label="Public link" onFocus={(e) => e.target.select()} />
                <button type="button" onClick={copy} className="btn-ghost !px-3" aria-label="Copy link">{copied ? <Check size={16} color="#86efac" /> : <Copy size={16} />}</button>
              </div>
            </div>

            {qr && (
              <div className="mt-5 flex items-center gap-4 p-3 rounded-2xl" style={{ background: 'rgba(255,255,255,.05)' }}>
                <img src={qr} alt="QR code for the public tree link" className="w-24 h-24 rounded-xl bg-white p-1" />
                <div>
                  <p className="text-sm font-semibold">Scan to open</p>
                  <p className="text-[11px] muted-text">Point a phone camera at the code to share instantly.</p>
                </div>
              </div>
            )}

            <div className="mt-5 grid grid-cols-3 gap-2">
              <button type="button" disabled={!url} onClick={() => window.open(whatsapp, '_blank', 'noopener,noreferrer')} className="btn-ghost !text-xs !px-2 disabled:opacity-40" aria-label="Share on WhatsApp" title={url ? undefined : 'Save settings to generate a public link first'}><MessageCircle size={15} /> WhatsApp</button>
              <button type="button" disabled={!url} onClick={() => window.open(telegram, '_blank', 'noopener,noreferrer')} className="btn-ghost !text-xs !px-2 disabled:opacity-40" aria-label="Share on Telegram" title={url ? undefined : 'Save settings to generate a public link first'}><Send size={15} /> Telegram</button>
              <button type="button" onClick={async () => {
                if (!url) { toast.error('Save settings first'); return; }
                try {
                  await navigator.clipboard.writeText(shareText);
                  toast.success('Caption copied — paste it on Instagram');
                } catch {
                  toast.error('Clipboard access was denied — the caption was not copied.');
                }
                window.open('https://www.instagram.com/', '_blank', 'noopener,noreferrer');
              }} className="btn-ghost !text-xs !px-2" aria-label="Share on Instagram"><Camera size={15} /> Instagram</button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
