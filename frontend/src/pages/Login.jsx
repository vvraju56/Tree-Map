import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { GitBranch, Mail, Lock, Eye, EyeOff, ArrowRight, Sparkles, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import useAuthStore from '../store/authStore';
import { isFirebaseConfigured } from '../services/firebase';
import { useT } from '../i18n';
import BackgroundBlobs from '../components/BackgroundBlobs';

export default function Login() {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const login = useAuthStore((s) => s.login);
  const firebaseLogin = useAuthStore((s) => s.firebaseLogin);
  const loading = useAuthStore((s) => s.loading);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) { setError(t('login.enterCredentials')); return; }
    setError('');
    const res = await login(email.trim(), password);
    if (res.success) {
      toast.success(t('login.welcomeToast'));
      const next = params.get('next');
      navigate(next && next.startsWith('/') ? next : '/dashboard', { replace: true });
    } else {
      toast.error(res.message || t('login.failed'));
      setError(res.message || t('login.failed'));
    }
  };

  const googleSignIn = async () => {
    setError('');
    const res = await firebaseLogin();
    if (res.success) {
      toast.success(t('login.googleToast'));
      const next = params.get('next');
      navigate(next && next.startsWith('/') ? next : '/dashboard', { replace: true });
    } else {
      setError(res.message || t('login.googleFailed'));
      toast.error(res.message || t('login.googleFailed'));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-8 relative">
      <BackgroundBlobs />
      <div className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 gap-0 glass-card overflow-hidden">
        <div className="hidden lg:flex flex-col justify-between p-10 relative overflow-hidden" style={{ background: 'linear-gradient(155deg, rgba(59,130,246,.2), rgba(124,58,237,.14) 55%, rgba(9,8,18,.6))' }}>
          <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full blur-3xl" style={{ background: '#3b82f6', opacity: .25 }} />
          <Link to="/" className="flex items-center gap-2.5 relative" aria-label="KinMap home">
            <span className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#3b82f6,#a78bfa)' }}><GitBranch size={18} color="#061024" /></span>
            <span className="text-xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</span>
          </Link>
          <div className="relative">
            <Sparkles size={28} color="#3b82f6" className="mb-5" />
            <h2 className="text-3xl font-bold text-gradient leading-tight" style={{ fontFamily: 'Cinzel, serif' }}>{t('login.heroTitle')}</h2>
            <p className="text-sm muted-text mt-4 max-w-sm">{t('login.heroDesc')}</p>
            <div className="mt-8 space-y-3">
              {['login.bullet1', 'login.bullet2', 'login.bullet3'].map((key) => (
                <p key={key} className="flex items-center gap-2 text-xs text-white/80"><ShieldCheck size={14} color="#3b82f6" /> {t(key)}</p>
              ))}
            </div>
          </div>
          <p className="text-[11px] muted-text relative">{t('login.copyright')}</p>
        </div>

        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="p-7 sm:p-10">
          <div className="lg:hidden flex items-center gap-2.5 mb-8">
            <span className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#3b82f6,#a78bfa)' }}><GitBranch size={18} color="#061024" /></span>
            <span className="text-xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</span>
          </div>
          <h1 className="text-2xl font-bold text-gradient">{t('login.title')}</h1>
          <p className="text-sm muted-text mt-2">{t('login.subtitle')}</p>

          <form onSubmit={submit} className="mt-7 space-y-4">
            <div>
              <label className="label-dark" htmlFor="login-email">{t('common.emailAddress')}</label>
              <div className="relative"><Mail size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input id="login-email" type="email" className="input-dark !pl-9" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('login.emailPlaceholder')} autoComplete="email" required /></div>
            </div>
            <div>
              <label className="label-dark" htmlFor="login-password">{t('common.password')}</label>
              <div className="relative"><Lock size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input id="login-password" type={showPassword ? 'text' : 'password'} className="input-dark !pl-9 !pr-10" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('login.passwordPlaceholder')} autoComplete="current-password" required /><button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 muted-text hover:text-[var(--text-strong)]" aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}>{showPassword ? <EyeOff size={15} /> : <Eye size={15} />}</button></div>
            </div>
            {error && <p role="alert" className="text-xs text-[#fca5a5]">{error}</p>}
            <button type="submit" className="btn-primary w-full !py-3" disabled={loading}>{loading ? t('login.signingIn') : <>{t('login.submit')} <ArrowRight size={16} /></>}</button>
          </form>

          {isFirebaseConfigured && (
            <>
              <div className="flex items-center gap-3 my-5">
                <span className="h-px flex-1 bg-[var(--glass-border)]" />
                <span className="text-[11px] muted-text uppercase tracking-wider">{t('login.or')}</span>
                <span className="h-px flex-1 bg-[var(--glass-border)]" />
              </div>
              <button
                type="button"
                onClick={googleSignIn}
                disabled={loading}
                className="w-full !py-3 rounded-xl border border-[var(--input-border)] bg-[var(--subtle-bg)] hover:bg-[var(--subtle-bg-strong)] text-sm text-[var(--text)] flex items-center justify-center gap-3 transition-colors disabled:opacity-60"
              >
                <span className="w-5 h-5 rounded-full bg-white text-[#4285F4] font-bold text-xs flex items-center justify-center">G</span>
                {t('login.google')}
              </button>
            </>
          )}

          <p className="mt-7 text-center text-sm muted-text">{t('login.newHere')} <Link to="/register" className="accent-text font-semibold hover:underline">{t('login.createAccount')}</Link></p>
          <p className="mt-3 text-center"><Link to="/" className="text-xs muted-text hover:text-[var(--text-strong)]">{t('common.backHome')}</Link></p>
        </motion.div>
      </div>
    </div>
  );
}
