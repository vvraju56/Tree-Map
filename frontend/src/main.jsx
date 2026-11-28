import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, toast } from 'react-hot-toast';
import App from './App.jsx';
import useAuthStore from './store/authStore';
import useUiStore, { applyTheme, THEMES } from './store/uiStore';
import { onForegroundMessage } from './services/firebase';
import { t } from './i18n';
import './index.css';

function ThemeBridge() {
  const theme = useUiStore((s) => s.theme);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const remoteTheme = user?.settings?.theme || user?.theme;

  useEffect(() => { applyTheme(theme); }, [theme]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const local = useUiStore.getState().theme;
    if (THEMES.includes(remoteTheme) && remoteTheme !== local) {
      useUiStore.getState().setTheme(remoteTheme, { syncRemote: false });
    }
    // Do not mirror a missing remote theme here. That background PUT can race
    // a user's explicit theme change and overwrite the newer preference.
    // setTheme() already persists every deliberate selection.
  }, [isAuthenticated, remoteTheme]);

  return null;
}

const LANGUAGE_TAGS = {
  all: 'en',
  english: 'en',
  tamil: 'ta',
  tanglish: 'ta-Latn',
};

function LanguageBridge() {
  const language = useAuthStore((s) => s.language || s.user?.language || 'all');

  useEffect(() => {
    document.documentElement.lang = LANGUAGE_TAGS[language] || 'en';
  }, [language]);

  return null;
}

function NotificationBridge() {
  useEffect(() => onForegroundMessage((payload) => {
    const notification = payload?.notification || {};
    toast(notification.title || t('toast.notification'), {
      icon: '🔔',
      description: notification.body || undefined,
    });
  }), []);
  return null;
}

export default function Root() {
  return (
    <StrictMode>
      <ThemeBridge />
      <LanguageBridge />
      <NotificationBridge />
      <App />
      <Toaster
        position="top-right"
        gutter={10}
        containerStyle={{ top: 16, right: 16, left: 16, maxWidth: 420 }}
        toastOptions={{
          duration: 3600,
          style: {
            background: 'var(--toast-bg)',
            border: '1px solid var(--toast-border)',
            color: 'var(--text)',
            borderRadius: '14px',
            fontSize: '13px',
            fontFamily: 'Plus Jakarta Sans, sans-serif',
            boxShadow: 'var(--toast-shadow)',
            backdropFilter: 'blur(18px)',
          },
          success: { iconTheme: { primary: '#3b82f6', secondary: '#17101f' } },
          error: { iconTheme: { primary: '#f87171', secondary: '#17101f' } },
        }}
      />
    </StrictMode>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('KinMap mount container #root was not found');

// Vite re-executes this module on hot updates. Reuse the existing root so React
// never receives a second createRoot() for the same container.
const root = container.__kinmapRoot || createRoot(container);
container.__kinmapRoot = root;
root.render(<Root />);
