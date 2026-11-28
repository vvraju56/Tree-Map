import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { GitBranch, UserRound, Mail, Lock, Eye, EyeOff, ArrowRight, Check, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import useAuthStore from '../store/authStore';
import { useT } from '../i18n';
import BackgroundBlobs from '../components/BackgroundBlobs';

export default function Register() {
  const t = useT();
  const navigate = useNavigate();
  const register = useAuthStore((s) => s.register);
  const loading = useAuthStore((s) => s.loading);
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { setError(t('register.errName')); return; }
    if (!/^\S+@\S+\.\S+$/.test(form.email)) { setError(t('register.errEmail')); return; }
    if (form.password.length < 8) { setError(t('register.errPassword')); return; }
    if (form.password !== form.confirm) { setError(t('register.errMatch')); return; }
    setError('');
    const res = await register(form.name.trim(), form.email.trim(), form.password);
    if (res.success) {
      toast.success(t('register.toast'));
      navigate('/dashboard', { replace: true });
    } else {
      toast.error(res.message || t('register.failed'));
      setError(res.message || t('register.failed'));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-8 relative">
      <BackgroundBlobs />
      <div className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 gap-0 glass-card overflow-hidden">
        <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} className="p-7 sm:p-10 order-2 lg:order-1">
          <h1 className="text-2xl font-bold text-gradient">{t('register.title')}</h1>
          <p className="text-sm muted-text mt-2">{t('register.subtitle')}</p>

          <form onSubmit={submit} className="mt-7 space-y-4">
            <div>
              <label className="label-dark" htmlFor="reg-name">{t('common.fullName')}</label>
              <div className="relative"><UserRound size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input id="reg-name" className="input-dark !pl-9" value={form.name} onChange={set('name')} placeholder={t('register.namePlaceholder')} autoComplete="name" required /></div>
            </div>
            <div>
              <label className="label-dark" htmlFor="reg-email">{t('common.emailAddress')}</label>
              <div className="relative"><Mail size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input id="reg-email" type="email" className="input-dark !pl-9" value={form.email} onChange={set('email')} placeholder={t('login.emailPlaceholder')} autoComplete="email" required /></div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="label-dark" htmlFor="reg-password">{t('common.password')}</label>
                <div className="relative"><Lock size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input id="reg-password" type={show ? 'text' : 'password'} className="input-dark !pl-9 !pr-10" value={form.password} onChange={set('password')} placeholder={t('register.passwordPlaceholder')} autoComplete="new-password" required /><button type="button" onClick={() => setShow((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 muted-text hover:text-[var(--text-strong)]" aria-label={show ? t('login.hidePassword') : t('login.showPassword')}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button></div>
              </div>
              <div>
                <label className="label-dark" htmlFor="reg-confirm">{t('register.confirmPlaceholder')}</label>
                <div className="relative"><Lock size={15} color="var(--text-muted)" className="absolute left-3 top-1/2 -translate-y-1/2" /><input id="reg-confirm" type={show ? 'text' : 'password'} className="input-dark !pl-9" value={form.confirm} onChange={set('confirm')} placeholder={t('register.confirmPlaceholder')} autoComplete="new-password" required /></div>
              </div>
            </div>
            {error && <p role="alert" className="text-xs text-[#fca5a5]">{error}</p>}
            <button type="submit" className="btn-primary w-full !py-3" disabled={loading}>{loading ? t('register.creating') : <>{t('register.submit')} <ArrowRight size={16} /></>}</button>
          </form>

          <p className="mt-7 text-center text-sm muted-text">{t('register.haveAccount')} <Link to="/login" className="accent-text font-semibold hover:underline">{t('register.signIn')}</Link></p>
          <p className="mt-3 text-center"><Link to="/" className="text-xs muted-text hover:text-[var(--text-strong)]">{t('common.backHome')}</Link></p>
        </motion.div>

        <div className="hidden lg:flex flex-col justify-between p-10 relative overflow-hidden order-1 lg:order-2" style={{ background: 'linear-gradient(155deg, rgba(124,58,237,.18), rgba(59,130,246,.14) 50%, rgba(9,8,18,.65))' }}>
          <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl" style={{ background: '#a78bfa', opacity: .22 }} />
          <Link to="/" className="flex items-center gap-2.5 relative" aria-label="KinMap home">
            <span className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#3b82f6,#a78bfa)' }}><GitBranch size={18} color="#061024" /></span>
            <span className="text-xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</span>
          </Link>
          <div className="relative">
            <Sparkles size={28} color="#3b82f6" className="mb-5" />
            <h2 className="text-3xl font-bold text-gradient leading-tight" style={{ fontFamily: 'Cinzel, serif' }}>{t('register.heroTitle')}</h2>
            <div className="mt-7 space-y-3 text-sm text-white/85">
              {['register.bullet1', 'register.bullet2', 'register.bullet3'].map((key) => (
                <p key={key} className="flex items-center gap-2"><span className="w-5 h-5 rounded-full flex items-center justify-center" style={{ background: 'rgba(59,130,246,.2)' }}><Check size={12} color="#3b82f6" /></span>{t(key)}</p>
              ))}
            </div>
          </div>
          <p className="text-[11px] muted-text relative">{t('register.copyright')}</p>
        </div>
      </div>
    </div>
  );
}
