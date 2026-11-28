import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, Settings, LogOut, UserRound, ChevronDown, Command, Moon, Sun } from 'lucide-react';
import toast from 'react-hot-toast';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { useT } from '../i18n';
import LanguageSelector from './LanguageSelector';
import { MobileMenuButton } from './Sidebar';

const SHORTCUT_IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const titles = {
  '/dashboard': ['title.dashboard', 'subtitle.dashboard'],
  '/trees': ['title.trees', 'subtitle.trees'],
  '/connect': ['title.connect', 'subtitle.connect'],
  '/admin': ['title.admin', 'subtitle.admin'],
  '/settings': ['title.settings', 'subtitle.settings'],
};

export default function Topbar({ title, subtitle }) {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef(null);

  const route = Object.keys(titles).find((path) => location.pathname.startsWith(path));
  const [titleKey, subtitleKey] = route ? titles[route] : ['title.kinmap', ''];
  const derivedTitle = t(titleKey);
  const derivedSubtitle = subtitleKey ? t(subtitleKey) : '';

  useEffect(() => {
    const onClick = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    const onShortcut = (event) => {
      if (event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
      if (String(event.key).toLowerCase() !== 'k') return;
      event.preventDefault();
      if (location.pathname === '/connect') {
        document.querySelector('[data-connection-search-primary]')?.focus();
      } else {
        navigate('/connect', { state: { focusConnectionSearch: true } });
      }
    };
    document.addEventListener('keydown', onShortcut);
    return () => document.removeEventListener('keydown', onShortcut);
  }, [location.pathname, navigate]);

  const handleLogout = async () => {
    await logout();
    toast.success(t('common.signedOut'));
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-30 h-16 flex items-center gap-3 px-4 sm:px-6" style={{ background: 'var(--header-bg)', backdropFilter: 'blur(18px)', borderBottom: '1px solid var(--header-border)' }}>
      <MobileMenuButton />

      <div className="min-w-0 flex-1">
        <h1 className="text-base sm:text-lg font-semibold truncate" style={{ fontFamily: 'Cinzel, serif' }}>{title || derivedTitle}</h1>
        {(subtitle || derivedSubtitle) && <p className="text-[11px] muted-text truncate hidden sm:block">{subtitle || derivedSubtitle}</p>}
      </div>

      <button
        type="button"
        onClick={() => navigate('/connect')}
        className="hidden md:flex items-center gap-2 px-3 py-2 rounded-xl text-xs muted-text hover:text-[var(--text-strong)] transition-colors glass"
        aria-label={t('nav.searchConnections')}
        title={`${t('nav.findConnection')} (${SHORTCUT_IS_MAC ? '⌘K' : 'Ctrl+K'})`}
      >
        <Search size={15} />
        <span>{t('nav.findConnection')}</span>
        <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px]" style={{ background: 'var(--subtle-bg-strong)' }}>{SHORTCUT_IS_MAC ? <><Command size={10} /> K</> : 'Ctrl+K'}</span>
      </button>

      <button
        type="button"
        onClick={toggleTheme}
        className="p-2 rounded-xl glass muted-text hover:text-[var(--text-strong)] transition-colors"
        aria-label={t('theme.toggle')}
        title={theme === 'light' ? t('theme.dark') : t('theme.light')}
      >
        {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
      </button>

      <div className="hidden xl:block"><LanguageSelector compact /></div>

      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenu((v) => !v)}
          className="flex items-center gap-2 p-1 pr-2 rounded-xl glass hover:border-[var(--border-strong)] transition-colors"
          aria-label={t('nav.accountMenu')}
          aria-expanded={menu}
        >
          <span className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold" style={{ background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)' }}>
            {user?.name?.[0]?.toUpperCase() || 'K'}
          </span>
          <ChevronDown size={14} className="muted-text hidden sm:block" />
        </button>
        <AnimatePresence>
          {menu && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: .97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: .97 }}
              className="absolute right-0 top-full mt-2 w-56 glass-card p-2 z-50"
              role="menu"
            >
              <div className="px-3 py-2 border-b border-[var(--glass-border)] mb-1">
                <p className="text-sm font-semibold truncate">{user?.name}</p>
                <p className="text-[11px] muted-text truncate">{user?.email}</p>
              </div>
              <Link to="/settings" onClick={() => setMenu(false)} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-[var(--subtle-bg)]" role="menuitem">
                <UserRound size={15} color="var(--accent)" /> {t('nav.profileSettings')}
              </Link>
              <Link to="/settings?tab=language" onClick={() => setMenu(false)} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-[var(--subtle-bg)]" role="menuitem">
                <Settings size={15} color="var(--violet)" /> {t('nav.languageMenu')}
              </Link>
              <button type="button" onClick={handleLogout} className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-[#f87171] hover:bg-[var(--subtle-bg)]" role="menuitem">
                <LogOut size={15} /> {t('common.signOut')}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </header>
  );
}
