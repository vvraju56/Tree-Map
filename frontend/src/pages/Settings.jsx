import { useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { UserRound, Lock, Palette, Languages, Bell, Save, ShieldCheck, Monitor, Smartphone, CheckCircle2, ImagePlus, Check, LogOut } from 'lucide-react';
import toast from 'react-hot-toast';
import AppShell from '../components/AppShell';
import LanguageSelector from '../components/LanguageSelector';
import useAuthStore from '../store/authStore';
import useUiStore, { THEME_OPTIONS } from '../store/uiStore';
import api, { apiErrorMessage } from '../services/api';
import { isFirebaseMessagingConfigured, requestFcmToken, uploadProfilePhoto } from '../services/firebase';
import { useT } from '../i18n';

const TABS = [
  { key: 'profile', labelKey: 'settings.tab.profile', icon: UserRound },
  { key: 'security', labelKey: 'settings.tab.security', icon: Lock },
  { key: 'appearance', labelKey: 'settings.tab.appearance', icon: Palette },
  { key: 'language', labelKey: 'settings.tab.language', icon: Languages },
  { key: 'notifications', labelKey: 'settings.tab.notifications', icon: Bell },
];

function Panel({ title, subtitle, children }) {
  return (
    <section className="glass-card p-5 sm:p-7 max-w-3xl">
      <h2 className="text-lg font-semibold text-gradient">{title}</h2>
      <p className="text-xs muted-text mt-1 mb-6">{subtitle}</p>
      {children}
    </section>
  );
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export default function Settings() {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab = TABS.some((item) => item.key === tabParam) ? tabParam : 'profile';
  const user = useAuthStore((s) => s.user);
  const settings = useAuthStore((s) => s.settings);
  const language = useAuthStore((s) => s.language || 'all');
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const updateSettings = useAuthStore((s) => s.updateSettings);
  const registerFcmToken = useAuthStore((s) => s.registerFcmToken);
  const unregisterFcmToken = useAuthStore((s) => s.unregisterFcmToken);
  const logout = useAuthStore((s) => s.logout);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const [profile, setProfile] = useState({
    name: user?.name || '',
    email: user?.email || '',
    avatarUrl: user?.avatarUrl || user?.avatar || user?.photoURL || '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' });
  const [savingPassword, setSavingPassword] = useState(false);

  const saveProfile = async (e) => {
    e.preventDefault();
    if (!profile.name.trim()) { toast.error(t('settings.profile.nameRequired')); return; }
    setSavingProfile(true);
    const res = await updateProfile({ name: profile.name.trim(), email: profile.email.trim(), avatarUrl: profile.avatarUrl.trim() });
    setSavingProfile(false);
    toast[res.success ? 'success' : 'error'](res.success ? t('settings.profile.saved') : (res.message || t('settings.profile.failed')));
  };

  const uploadAvatar = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    setUploadingAvatar(true);
    let url = null;
    try {
      // Primary path: upload straight to Firebase Storage under profiles/{uid}.
      url = await uploadProfilePhoto(file);
    } catch {
      // Fallback: the API uploads with the server's Firebase Admin credentials.
      try {
        const dataUrl = await readAsDataUrl(file);
        const { data } = await api.post('/auth/photo', { dataUrl, fileName: file.name });
        if (!data?.success || !data?.url) throw new Error('Upload failed');
        url = data.url;
      } catch (err) {
        toast(err?.response?.status === 501 ? t('settings.profile.avatarMissing') : t('settings.profile.avatarFailed'), { icon: 'ℹ️' });
        setUploadingAvatar(false);
        return;
      }
    }
    try {
      const res = await updateProfile({ avatarUrl: url });
      if (res.success) {
        setProfile((p) => ({ ...p, avatarUrl: url }));
        toast.success(t('settings.profile.avatarDone'));
      } else toast.error(res.message || t('settings.profile.avatarFailed'));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    if (passwords.next.length < 8) { toast.error(t('settings.security.min')); return; }
    if (passwords.next !== passwords.confirm) { toast.error(t('settings.security.mismatch')); return; }
    setSavingPassword(true);
    try {
      await api.post('/auth/password', { currentPassword: passwords.current, newPassword: passwords.next });
      toast.success(t('settings.security.changed'));
      setPasswords({ current: '', next: '', confirm: '' });
    } catch (err) {
      // The endpoint is implemented; a 404/405 is a real integration failure,
      // not an "unavailable feature" that should be presented as informational.
      toast.error(apiErrorMessage(err, t('settings.security.failed')));
    } finally { setSavingPassword(false); }
  };

  const signOutThisBrowser = async () => {
    await logout();
    toast.success(t('common.signedOut'));
    navigate('/');
  };

  const setPreference = async (key, value) => {
    const res = await updateSettings({ [key]: value });
    toast[res.success ? 'success' : 'error'](res.success ? t('settings.notifications.saved') : (res.message || t('settings.notifications.failed')));
    if (!res.success || key !== 'desktopNotifications') return;

    if (!value) {
      await unregisterFcmToken();
      return;
    }
    if (typeof Notification === 'undefined') {
      toast.error(t('settings.notifications.unsupported'));
      await updateSettings({ desktopNotifications: false });
      return;
    }
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') {
      toast.error(t('settings.notifications.permissionDenied'));
      await updateSettings({ desktopNotifications: false });
      return;
    }
    if (!isFirebaseMessagingConfigured) {
      toast(t('settings.notifications.pushUnavailable'), { icon: 'ℹ️' });
      return;
    }
    try {
      const token = await requestFcmToken();
      const registered = await registerFcmToken(token);
      toast[registered.success ? 'success' : 'error'](registered.success ? t('settings.notifications.enabled') : (registered.message || t('settings.notifications.regFailed')));
    } catch (err) {
      toast.error(err.message || t('settings.notifications.regFailed'));
    }
  };

  return (
    <AppShell title={t('title.settings')} subtitle={t('subtitle.settings')}>
      <div className="flex flex-wrap gap-2 mb-6" role="tablist" aria-label={t('settings.tablist')}>
        {TABS.map(({ key, labelKey, icon: Icon }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setParams(key === 'profile' ? {} : { tab: key })} className="btn-ghost !text-xs" style={tab === key ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'rgba(59,130,246,.12)' } : undefined}>
            <Icon size={14} /> {t(labelKey)}
          </button>
        ))}
      </div>

      {tab === 'profile' && (
        <Panel title={t('settings.profile.title')} subtitle={t('settings.profile.subtitle')}>
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div><label className="label-dark">{t('common.fullName')}</label><input className="input-dark" value={profile.name} onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))} aria-label={t('common.fullName')} /></div>
              <div><label className="label-dark">{t('common.emailAddress')}</label><input type="email" className="input-dark" value={profile.email} onChange={(e) => setProfile((p) => ({ ...p, email: e.target.value }))} aria-label={t('common.emailAddress')} /></div>
            </div>
            <div><label className="label-dark">{t('settings.profile.avatarUrl')}</label><input className="input-dark" value={profile.avatarUrl} onChange={(e) => setProfile((p) => ({ ...p, avatarUrl: e.target.value }))} placeholder="https://…" aria-label={t('settings.profile.avatarUrl')} /></div>
            <div className="flex items-center gap-4 p-4 rounded-2xl surface-subtle">
              <div className="w-12 h-12 rounded-full overflow-hidden flex items-center justify-center font-bold" style={{ background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)' }}>
                {profile.avatarUrl ? <img src={profile.avatarUrl} alt={t('settings.avatarPreview')} className="w-full h-full object-cover" /> : profile.name?.[0]?.toUpperCase() || 'K'}
              </div>
              <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{profile.name || t('settings.profile.yourName')}</p><p className="text-[11px] muted-text capitalize">{user?.role?.replace('_', ' ') || t('settings.profile.member')}</p></div>
              <label className="btn-ghost !text-xs cursor-pointer">
                <ImagePlus size={14} /> {uploadingAvatar ? t('settings.profile.avatarUploading') : t('settings.profile.avatarUpload')}
                <input type="file" accept="image/*" className="hidden" onChange={uploadAvatar} disabled={uploadingAvatar} />
              </label>
            </div>
            <button type="submit" className="btn-primary" disabled={savingProfile}><Save size={15} /> {savingProfile ? t('common.saving') : t('settings.profile.save')}</button>
          </form>
        </Panel>
      )}

      {tab === 'security' && (
        <div className="space-y-5">
          <Panel title={t('settings.security.title')} subtitle={t('settings.security.subtitle')}>
            <form onSubmit={changePassword} className="space-y-4 max-w-md">
              <div><label className="label-dark">{t('settings.security.current')}</label><input type="password" className="input-dark" value={passwords.current} onChange={(e) => setPasswords((p) => ({ ...p, current: e.target.value }))} autoComplete="current-password" required /></div>
              <div><label className="label-dark">{t('settings.security.new')}</label><input type="password" className="input-dark" value={passwords.next} onChange={(e) => setPasswords((p) => ({ ...p, next: e.target.value }))} autoComplete="new-password" required /></div>
              <div><label className="label-dark">{t('settings.security.confirm')}</label><input type="password" className="input-dark" value={passwords.confirm} onChange={(e) => setPasswords((p) => ({ ...p, confirm: e.target.value }))} autoComplete="new-password" required /></div>
              <button type="submit" className="btn-primary" disabled={savingPassword}><Lock size={15} /> {savingPassword ? t('settings.security.updating') : t('settings.security.update')}</button>
            </form>
          </Panel>
          <Panel title={t('settings.sessions.title')} subtitle={t('settings.sessions.subtitle')}>
            <div className="space-y-3 max-w-xl">
              <div className="flex items-center gap-3 p-3 rounded-xl surface-subtle">
                {/Mobi/.test(navigator.userAgent) ? <Smartphone size={17} color="var(--accent)" /> : <Monitor size={17} color="var(--accent)" />}
                <div className="flex-1"><p className="text-sm font-medium">{t('common.thisDevice')}</p><p className="text-[11px] muted-text">{t('settings.sessions.device', { language: t(`lang.${language}`) })}</p></div>
                <span className="pill !text-[10px]"><CheckCircle2 size={11} /> {t('common.active')}</span>
              </div>
              <p className="flex items-center gap-2 text-[11px] muted-text"><ShieldCheck size={13} color="#86efac" /> {t('settings.sessions.note')}</p>
              <button type="button" onClick={signOutThisBrowser} className="btn-ghost !text-xs"><LogOut size={14} /> {t('settings.sessions.signOut')}</button>
            </div>
          </Panel>
        </div>
      )}

      {tab === 'appearance' && (
        <Panel title={t('settings.appearance.title')} subtitle={t('settings.appearance.subtitle')}>
          <p className="label-dark">{t('settings.appearance.theme')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {THEME_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setTheme(option.value)}
                className="p-4 rounded-2xl text-left transition-all"
                style={{ background: 'var(--subtle-bg)', border: `1px solid ${theme === option.value ? 'var(--border-strong)' : 'var(--glass-border)'}` }}
                aria-pressed={theme === option.value}
              >
                <span className="flex items-center justify-between"><span className="text-sm font-semibold">{t(option.labelKey)}</span>{theme === option.value && <Check size={14} color="var(--accent)" />}</span>
                <span className="block text-[11px] muted-text mt-1">{t('settings.appearance.themeDesc')}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-5">
            {[
              { label: t('settings.appearance.accent'), value: '#3b82f6', desc: t('settings.appearance.accentDesc') },
              { label: t('settings.appearance.surface'), value: t('settings.appearance.glass'), desc: t('settings.appearance.surfaceDesc') },
            ].map((item) => (
              <div key={item.label} className="p-4 rounded-2xl surface-subtle" style={{ border: '1px solid var(--border)' }}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] uppercase tracking-wider muted-text">{item.label}</p>
                  <span className="pill !text-[9px]">{t('settings.appearance.previewOnly')}</span>
                </div>
                <p className="text-sm font-semibold mt-1 flex items-center gap-2">{item.value === '#3b82f6' && <span className="w-3 h-3 rounded-full" style={{ background: '#3b82f6' }} />}{item.value}</p>
                <p className="text-[11px] muted-text mt-1">{item.desc}</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] muted-text mt-5">{t('settings.appearance.fixedNote')}</p>
          <p className="text-[11px] muted-text mt-1">{t('settings.appearance.motion')}</p>
        </Panel>
      )}

      {tab === 'language' && (
        <Panel title={t('settings.language.title')} subtitle={t('settings.language.subtitle')}>
          <div className="max-w-sm"><LanguageSelector /></div>
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { name: t('lang.english'), desc: t('settings.language.englishDesc') },
              { name: t('lang.tamil'), desc: t('settings.language.tamilDesc') },
              { name: t('lang.tanglish'), desc: t('settings.language.tanglishDesc') },
            ].map((item) => (
              <div key={item.name} className="p-3 rounded-xl surface-subtle"><p className="text-sm font-semibold">{item.name}</p><p className="text-[11px] muted-text">{item.desc}</p></div>
            ))}
          </div>
        </Panel>
      )}

      {tab === 'notifications' && (
        <Panel title={t('settings.notifications.title')} subtitle={t('settings.notifications.subtitle')}>
          <div className="space-y-3 max-w-xl">
            {[
              { key: 'emailNotifications', label: t('settings.notifications.emailLabel'), desc: t('settings.notifications.emailDesc') },
              { key: 'desktopNotifications', label: t('settings.notifications.desktopLabel'), desc: t('settings.notifications.desktopDesc') },
            ].map((item) => (
              <label key={item.key} className="flex items-center gap-3 p-4 rounded-2xl cursor-pointer surface-subtle">
                <input type="checkbox" checked={Boolean(settings[item.key])} onChange={(e) => setPreference(item.key, e.target.checked)} className="accent-[#3b82f6]" />
                <span><span className="block text-sm font-medium">{item.label}</span><span className="block text-[11px] muted-text">{item.desc}</span></span>
              </label>
            ))}
          </div>
        </Panel>
      )}
    </AppShell>
  );
}
