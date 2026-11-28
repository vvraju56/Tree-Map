import { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { GitBranch, LayoutDashboard, Network, Settings, Shield, LogOut, Menu, X, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import useAuthStore, { isAdmin } from '../store/authStore';
import { useT } from '../i18n';

const baseItems = [
  { to: '/dashboard', icon: LayoutDashboard, labelKey: 'nav.dashboard' },
  { to: '/trees', icon: GitBranch, labelKey: 'nav.trees' },
  { to: '/connect', icon: Network, labelKey: 'nav.connect' },
];

export default function Sidebar() {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const toggle = () => setOpen((v) => !v);
    const close = () => setOpen(false);
    window.addEventListener('kinmap:toggle-sidebar', toggle);
    window.addEventListener('kinmap:close-sidebar', close);
    return () => {
      window.removeEventListener('kinmap:toggle-sidebar', toggle);
      window.removeEventListener('kinmap:close-sidebar', close);
    };
  }, []);

  const items = [...baseItems];
  if (isAdmin({ user })) items.push({ to: '/admin', icon: Shield, labelKey: 'nav.admin' });
  items.push({ to: '/settings', icon: Settings, labelKey: 'nav.settings' });

  const handleLogout = async () => {
    await logout();
    toast.success(t('common.signedOut'));
    navigate('/');
    setOpen(false);
  };

  const close = () => setOpen(false);

  return (
    <>
      {/* Mobile overlay */}
      <AnimatePresence>
        {open && (
          <motion.button
            type="button"
            aria-label={t('nav.closeNavigation')}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
            className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm lg:hidden"
          />
        )}
      </AnimatePresence>

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[17rem] flex flex-col transition-transform duration-300 lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}
        style={{ background: 'var(--sidebar-bg)', borderRight: '1px solid var(--sidebar-border)' }}
        aria-label="Main navigation"
      >
        <div className="h-16 flex items-center justify-between px-5 border-b border-[var(--glass-border)]">
          <NavLink to="/dashboard" onClick={close} className="flex items-center gap-3" aria-label={t('nav.dashboardHome')}>
            <span className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #3b82f6, #a78bfa)', boxShadow: '0 0 20px rgba(59,130,246,.35)' }}>
              <GitBranch size={19} color="#061024" />
            </span>
            <span className="text-xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</span>
          </NavLink>
          <button type="button" onClick={close} className="p-2 rounded-xl muted-text hover:text-[var(--text-strong)] lg:hidden" aria-label={t('nav.closeMenu')}>
            <X size={18} />
          </button>
        </div>

        <div className="px-4 mt-5">
          <div className="glass p-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold shrink-0" style={{ background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)', color: '#fff' }}>
              {user?.name?.[0]?.toUpperCase() || 'K'}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{user?.name || t('nav.kinmapUser')}</p>
              <p className="text-[11px] muted-text truncate">{user?.email || t('nav.signedIn')}</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-3 mt-6 space-y-1 overflow-y-auto">
          <p className="px-3 pb-2 text-[10px] uppercase tracking-[.18em] muted-text">{t('nav.workspace')}</p>
          {items.map(({ to, icon: Icon, labelKey }) => {
            const label = t(labelKey);
            return (
              <NavLink key={to} to={to} onClick={close} aria-label={label}>
                {({ isActive }) => (
                  <motion.span
                    whileHover={{ x: 3 }}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${isActive ? 'text-[var(--text-strong)]' : 'muted-text hover:text-[var(--text-strong)]'}`}
                    style={isActive ? { background: 'linear-gradient(90deg, rgba(59,130,246,.2), rgba(167,139,250,.08))', border: '1px solid rgba(59,130,246,.36)', boxShadow: '0 0 20px rgba(59,130,246,.12)' } : { border: '1px solid transparent' }}
                  >
                    <Icon size={17} color={isActive ? '#3b82f6' : undefined} />
                    <span>{label}</span>
                  </motion.span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[var(--glass-border)] space-y-2">
          <div className="glass p-3 flex items-start gap-2">
            <Sparkles size={15} color="var(--accent)" className="mt-0.5 shrink-0" />
            <p className="text-[11px] muted-text">{t('nav.tip')} <strong className="text-[var(--text-strong)]">{t('nav.tipStrong')}</strong> {t('nav.tipRest')}</p>
          </div>
          <button type="button" onClick={handleLogout} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm muted-text hover:text-[var(--text-strong)] hover:bg-[var(--subtle-bg)] transition-colors" aria-label={t('common.signOut')}>
            <LogOut size={17} />
            <span>{t('common.signOut')}</span>
          </button>
        </div>
      </aside>
    </>
  );
}

export function MobileMenuButton() {
  const t = useT();
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event('kinmap:toggle-sidebar'))}
      className="lg:hidden p-2.5 rounded-xl glass text-[var(--text-strong)]"
      aria-label={t('nav.openNavigation')}
    >
      <Menu size={19} />
    </button>
  );
}
