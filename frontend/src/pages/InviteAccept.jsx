import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { GitBranch, Mail, ShieldCheck, Clock3, ArrowRight, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';

import BackgroundBlobs from '../components/BackgroundBlobs';
import useAuthStore from '../store/authStore';
import useTreeStore from '../store/treeStore';
import { apiErrorMessage } from '../services/api';

const ROLE_INFO = {
  viewer: 'Can view the tree and discover relationships.',
  editor: 'Can add and edit people, relationships and layout.',
  'co-owner': 'Can also share the tree and invite others.',
};

export default function InviteAccept() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuthStore();
  const previewInvitation = useTreeStore((s) => s.previewInvitation);
  const acceptInvitation = useTreeStore((s) => s.acceptInvitation);

  const [invite, setInvite] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await previewInvitation(token);
        if (active) setInvite(data);
      } catch (err) {
        if (active) setError(apiErrorMessage(err, 'This invitation link is not valid'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [token, previewInvitation]);

  const accept = async () => {
    if (!isAuthenticated) {
      navigate(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
      return;
    }
    setAccepting(true);
    setError('');
    try {
      const result = await acceptInvitation(token);
      toast.success('You now have access to this family tree');
      navigate(`/trees/${result.treeId}`, { replace: true });
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not accept this invitation'));
    } finally {
      setAccepting(false);
    }
  };

  const emailMatches = Boolean(
    invite?.email && user?.email && String(invite.email).toLowerCase() === String(user.email).toLowerCase()
  );

  return (
    <div className="min-h-screen relative flex items-center justify-center px-4 py-12">
      <BackgroundBlobs />
      <motion.div
        initial={{ opacity: 0, y: 24, scale: .97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className="relative z-10 w-full max-w-lg glass-card rounded-3xl p-7 sm:p-9"
      >
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#93c5fd,#c084fc)' }}>
            <GitBranch size={21} color="#061024" />
          </div>
          <div>
            <p className="text-lg font-semibold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</p>
            <p className="text-[10px] muted-text">Family tree collaboration</p>
          </div>
        </div>

        {loading && (
          <div className="flex items-center gap-2 text-sm muted-text py-8 justify-center">
            <Loader2 size={16} className="animate-spin" /> Checking invitation…
          </div>
        )}

        {!loading && error && (
          <div className="text-center py-6">
            <p className="text-sm text-[#fca5a5] font-semibold">{error}</p>
            <Link to="/dashboard" className="btn-ghost mt-5 inline-flex">Go to dashboard</Link>
          </div>
        )}

        {!loading && invite && !error && (
          <>
            <h1 className="text-2xl font-semibold mb-2">You’re invited to collaborate</h1>
            <p className="text-sm muted-text mb-6">
              <span className="text-white font-semibold">{invite.invitedByName}</span> invited you to help build
              <span className="text-white font-semibold"> {invite.treeTitle}</span>.
            </p>

            <div className="space-y-3">
              <div className="flex items-start gap-3 p-3.5 rounded-2xl" style={{ background: 'rgba(255,255,255,.04)' }}>
                <ShieldCheck size={17} color="#c084fc" className="mt-0.5" />
                <div>
                  <p className="text-xs font-semibold capitalize">{invite.role}</p>
                  <p className="text-[11px] muted-text">{ROLE_INFO[invite.role] || 'Tree access granted.'}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3.5 rounded-2xl" style={{ background: 'rgba(255,255,255,.04)' }}>
                <Mail size={17} color="#3b82f6" className="mt-0.5" />
                <div>
                  <p className="text-xs font-semibold">{invite.email}</p>
                  <p className="text-[11px] muted-text">
                    {isAuthenticated
                      ? (emailMatches ? 'Signed in with the invited email.' : `Sign in with ${invite.email} to accept.`)
                      : 'Sign in or create an account with this email to accept.'}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3.5 rounded-2xl" style={{ background: 'rgba(255,255,255,.04)' }}>
                <Clock3 size={17} color="#86efac" className="mt-0.5" />
                <div>
                  <p className="text-xs font-semibold">Limited-time link</p>
                  <p className="text-[11px] muted-text">Expires {new Date(invite.expiresAt).toLocaleDateString()}</p>
                </div>
              </div>
            </div>

            {invite.message && (
              <blockquote className="mt-5 p-4 rounded-2xl text-xs italic" style={{ background: 'rgba(59,130,246,.08)', borderLeft: '2px solid #3b82f6' }}>
                “{invite.message}”
              </blockquote>
            )}

            <button type="button" onClick={accept} disabled={accepting || (isAuthenticated && !emailMatches)} className="btn-primary w-full mt-6 !text-sm">
              {accepting
                ? 'Joining tree…'
                : isAuthenticated ? 'Accept invitation' : 'Sign in to accept'}
              {!accepting && <ArrowRight size={15} className="ml-2 inline" />}
            </button>
            {isAuthenticated && !emailMatches && (
              <p className="text-[11px] text-[#fca5a5] text-center mt-3">
                You are signed in as {user?.email}. Switch accounts to accept this invite.
              </p>
            )}
          </>
        )}
      </motion.div>
    </div>
  );
}
