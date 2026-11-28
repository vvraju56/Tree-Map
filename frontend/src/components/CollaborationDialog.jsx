import { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, UserPlus, Users, Clock3, Copy, Check, Trash2, Mail, ShieldCheck, RefreshCw, Crown,
} from 'lucide-react';
import toast from 'react-hot-toast';

import useTreeStore from '../store/treeStore';
import useAuthStore from '../store/authStore';

const ROLES = [
  { value: 'viewer', label: 'Viewer', desc: 'View the tree and find connections.' },
  { value: 'editor', label: 'Editor', desc: 'Edit people, relationships and layout.' },
  { value: 'co-owner', label: 'Co-owner', desc: 'Also manage sharing and invitations.' },
];

const roleLabel = (value) => ROLES.find((r) => r.value === value)?.label || value || 'Custom';

function statusLabel(status) {
  return String(status || 'pending').replace(/^./, (c) => c.toUpperCase());
}

export default function CollaborationDialog({ isOpen, onClose, tree, canManage = false }) {
  const user = useAuthStore((s) => s.user);
  const {
    listCollaborators, listInvitations, inviteCollaborator, revokeInvitation,
    updateCollaborator, removeCollaborator,
  } = useTreeStore();

  const [collaborators, setCollaborators] = useState([]);
  const [invites, setInvites] = useState([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('editor');
  const [message, setMessage] = useState('');
  const [createdUrl, setCreatedUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const isOwner = Boolean(tree?.owner && user?.id && String(tree.owner) === String(user.id));

  const refresh = useCallback(async () => {
    if (!tree?.id || !isOpen) return;
    setLoading(true);
    const [people, pending] = await Promise.all([
      listCollaborators(tree.id),
      listInvitations(tree.id),
    ]);
    if (people.success) setCollaborators(people.collaborators);
    if (pending.success) setInvites(pending.invites);
    setLoading(false);
  }, [tree, isOpen, listCollaborators, listInvitations]);

  useEffect(() => {
    const timer = setTimeout(() => { void refresh(); }, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  const handleClose = () => {
    setCreatedUrl(''); setEmail(''); setMessage(''); setCopied(false);
    onClose?.();
  };

  const submitInvite = async (event) => {
    event.preventDefault();
    if (!tree?.id || !email.trim()) return;
    setBusy(true);
    const result = await inviteCollaborator(tree.id, {
      email: email.trim(), role, message: message.trim(),
    });
    setBusy(false);
    if (!result.success) { toast.error(result.message); return; }
    setCreatedUrl(result.inviteUrl || '');
    setEmail('');
    setMessage('');
    toast.success(result.emailDelivered
      ? 'Invitation emailed and link ready'
      : 'Invitation created — copy the link to share it');
    refresh();
  };

  const copy = async (value) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success('Invite link copied');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Clipboard access was denied — copy the link manually.');
    }
  };

  const handleRole = async (userId, nextRole) => {
    const result = await updateCollaborator(tree.id, userId, nextRole);
    if (!result.success) { toast.error(result.message); return; }
    toast.success('Collaborator role updated');
    refresh();
  };

  const handleRemove = async (userId) => {
    if (!window.confirm('Remove this collaborator’s access to the tree?')) return;
    const result = await removeCollaborator(tree.id, userId);
    if (!result.success) { toast.error(result.message); return; }
    toast.success('Collaborator removed');
    refresh();
  };

  const handleRevoke = async (id) => {
    const result = await revokeInvitation(id);
    if (!result.success) { toast.error(result.message); return; }
    toast.success('Invitation revoked');
    refresh();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.button
            type="button"
            aria-label="Close collaboration dialog"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/75 backdrop-blur-md"
            onClick={handleClose}
          />
          <motion.div
            role="dialog" aria-modal="true" aria-label="Collaborators"
            initial={{ opacity: 0, y: 34, scale: .97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: .98 }}
            className="relative w-full sm:max-w-2xl max-h-[94vh] overflow-y-auto glass-card rounded-t-3xl sm:rounded-3xl p-5 sm:p-7"
          >
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-semibold text-gradient">Collaborate on “{tree?.title || 'this tree'}”</h2>
                <p className="text-xs muted-text mt-1">
                  Invite family members with a link. Accepting adds their account to this tree instantly.
                </p>
              </div>
              <button type="button" onClick={handleClose} className="p-2 rounded-xl muted-text hover:text-white hover:bg-white/10" aria-label="Close"><X size={18} /></button>
            </div>

            {!canManage && (
              <div className="mb-4 flex items-center gap-2 text-xs p-3 rounded-2xl" style={{ background: 'rgba(167,139,250,.1)', border: '1px solid rgba(167,139,250,.25)' }}>
                <ShieldCheck size={15} /> You can view this tree, but invite access on this tree is required to manage collaborators.
              </div>
            )}

            {canManage && (
              <form onSubmit={submitInvite} className="space-y-3 p-4 rounded-2xl" style={{ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)' }}>
                <p className="label-dark flex items-center gap-2"><UserPlus size={14} /> Invite a family member</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] muted-text">Email address</span>
                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="family@example.com" className="input-dark !text-xs mt-1" />
                  </label>
                  <label className="block">
                    <span className="text-[11px] muted-text">Access level</span>
                    <select value={role} onChange={(e) => setRole(e.target.value)} className="input-dark !text-xs mt-1">
                      {ROLES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </label>
                </div>
                <p className="text-[10px] muted-text">{ROLES.find((r) => r.value === role)?.desc}</p>
                <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Optional note (max 500 characters)" maxLength={500} className="input-dark !text-xs w-full" />
                <button type="submit" disabled={busy || !email.trim()} className="btn-primary w-full !text-xs">
                  {busy ? 'Creating invite…' : <span className="flex items-center justify-center gap-2"><Mail size={14} /> Create invitation link</span>}
                </button>
                {createdUrl && (
                  <div className="p-3 rounded-xl" style={{ background: 'rgba(134,239,172,.08)', border: '1px solid rgba(134,239,172,.25)' }}>
                    <p className="text-[11px] text-[#86efac] font-semibold mb-2">Invite link ready</p>
                    <div className="flex gap-2">
                      <input readOnly value={createdUrl} className="input-dark !text-[11px]" onFocus={(e) => e.target.select()} aria-label="Invite link" />
                      <button type="button" onClick={() => copy(createdUrl)} className="btn-ghost !px-3" aria-label="Copy invite link">
                        {copied ? <Check size={15} color="#86efac" /> : <Copy size={15} />}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}

            <div className="mt-6">
              <div className="flex items-center justify-between">
                <p className="label-dark flex items-center gap-2"><Users size={14} /> People with access</p>
                <button type="button" onClick={refresh} className="p-1.5 rounded-lg muted-text hover:text-white" aria-label="Refresh collaborators" disabled={loading}>
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
              </div>

              <div className="mt-2 space-y-2">
                {isOwner && (
                  <div className="flex items-center gap-3 p-3 rounded-xl" style={{ background: 'rgba(59,130,246,.08)' }}>
                    <Crown size={15} color="#3b82f6" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{user?.name || 'You'} <span className="muted-text font-normal">(owner)</span></p>
                      <p className="text-[10px] muted-text truncate">{user?.email}</p>
                    </div>
                    <span className="text-[10px] muted-text">Full access</span>
                  </div>
                )}
                {collaborators.map((person) => (
                  <div key={person.id} className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-3 rounded-xl" style={{ background: 'rgba(255,255,255,.035)' }}>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{person.name}</p>
                      <p className="text-[10px] muted-text truncate">{person.email}</p>
                    </div>
                    {canManage ? (
                      <select
                        value={person.permissions?.includes('invite.manage') ? 'co-owner' : person.permissions?.includes('tree.edit') ? 'editor' : 'viewer'}
                        onChange={(e) => handleRole(person.id, e.target.value)}
                        className="input-dark !text-[10px] !w-auto !py-1.5"
                        aria-label={`Role for ${person.name}`}
                      >
                        {ROLES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    ) : (
                      <span className="text-[10px] muted-text">{roleLabel(person.permissions?.includes('invite.manage') ? 'co-owner' : person.permissions?.includes('tree.edit') ? 'editor' : 'viewer')}</span>
                    )}
                    {canManage && (
                      <button type="button" onClick={() => handleRemove(person.id)} className="p-1.5 rounded-lg text-[#fca5a5] hover:bg-white/10" aria-label={`Remove ${person.name}`}><Trash2 size={14} /></button>
                    )}
                  </div>
                ))}
                {!isOwner && collaborators.length === 0 && (
                  <p className="text-xs muted-text py-3 text-center">No other collaborators yet.</p>
                )}
              </div>
            </div>

            {canManage && (
              <div className="mt-6">
                <p className="label-dark flex items-center gap-2"><Clock3 size={14} /> Pending invitations</p>
                <div className="mt-2 space-y-2">
                  {invites.filter((invite) => invite.status === 'pending').map((invite) => (
                    <div key={invite.id} className="flex items-center gap-3 p-3 rounded-xl" style={{ background: 'rgba(255,255,255,.035)' }}>
                      <Mail size={14} color="#c084fc" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold truncate">{invite.email}</p>
                        <p className="text-[10px] muted-text">{roleLabel(invite.role)} · {statusLabel(invite.status)}</p>
                      </div>
                      <button type="button" onClick={() => handleRevoke(invite.id)} className="text-[10px] text-[#fca5a5] hover:underline">Revoke</button>
                    </div>
                  ))}
                  {!invites.some((invite) => invite.status === 'pending') && (
                    <p className="text-xs muted-text py-3 text-center">No pending invitations.</p>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
