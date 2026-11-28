import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import api, { apiErrorMessage, AUTH_KEY, setApiToken } from '../services/api';
import { disconnectSocket } from '../services/socket';
import { isFirebaseConfigured, signInWithGoogle, signOutFirebase } from '../services/firebase';

export const DEFAULT_SETTINGS = {
  showBirthDate: true,
  showPhoto: true,
  showContact: false,
  allowDownload: true,
  allowPublicRelationshipSearch: true,
  emailNotifications: true,
  desktopNotifications: false,
};

const withUserSettings = (user) => ({ ...DEFAULT_SETTINGS, ...(user?.settings || {}) });
const preferredLanguage = (user, fallback = 'all') => user?.language || user?.settings?.language || fallback;

const useAuthStore = create(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      loading: false,
      error: null,
      language: 'all',
      settings: { ...DEFAULT_SETTINGS },
      fcmToken: null,

      login: async (email, password) => {
        set({ loading: true, error: null });
        try {
          const { data } = await api.post('/auth/login', { email, password });
          const token = data.token || data.accessToken;
          const user = data.user || data.data?.user;
          setApiToken(token);
          set({
            token,
            user: { ...(user || {}), language: preferredLanguage(user, get().language) },
            isAuthenticated: true,
            language: preferredLanguage(user, get().language),
            settings: withUserSettings(user),
            loading: false,
          });
          return { success: true, user };
        } catch (err) {
          const message = apiErrorMessage(err, 'Login failed');
          set({ error: message, loading: false });
          return { success: false, message };
        }
      },

      firebaseLogin: async () => {
        if (!isFirebaseConfigured) {
          return { success: false, message: 'Google sign-in is not configured for this deployment' };
        }
        set({ loading: true, error: null });
        try {
          const { idToken } = await signInWithGoogle();
          const { data } = await api.post('/auth/firebase', { idToken });
          const token = data.token || data.accessToken;
          const user = data.user || data.data?.user;
          setApiToken(token);
          set({
            token,
            user: { ...(user || {}), language: preferredLanguage(user, get().language) },
            isAuthenticated: true,
            language: preferredLanguage(user, get().language),
            settings: withUserSettings(user),
            loading: false,
          });
          return { success: true, user };
        } catch (err) {
          const message = apiErrorMessage(err, 'Google sign-in failed');
          set({ error: message, loading: false });
          return { success: false, message };
        }
      },

      register: async (name, email, password) => {
        set({ loading: true, error: null });
        try {
          const { data } = await api.post('/auth/register', { name, email, password });
          const token = data.token || data.accessToken;
          const user = data.user || data.data?.user;
          setApiToken(token);
          set({
            token,
            user,
            isAuthenticated: true,
            language: preferredLanguage(user, get().language),
            settings: withUserSettings(user),
            loading: false,
          });
          return { success: true, user };
        } catch (err) {
          const message = apiErrorMessage(err, 'Registration failed');
          set({ error: message, loading: false });
          return { success: false, message };
        }
      },

      logout: async () => {
        try {
          if (get().token) await api.post('/auth/logout');
        } catch {
          // Signing out locally is always allowed.
        }
        setApiToken(null);
        disconnectSocket();
        try { await signOutFirebase(); } catch { /* local sign-out still succeeds */ }
        set({ user: null, token: null, isAuthenticated: false, loading: false, error: null, fcmToken: null });
      },

      initAuth: async () => {
        const token = get().token || (() => {
          try { return JSON.parse(localStorage.getItem(AUTH_KEY) || '{}')?.state?.token || null; } catch { return null; }
        })();
        if (!token) {
          set({ isAuthenticated: false, loading: false });
          return;
        }
        setApiToken(token);
        set({ token, loading: true });
        try {
          const { data } = await api.get('/auth/me');
          const user = data.user || data.data?.user;
          set({
            user,
            isAuthenticated: true,
            language: preferredLanguage(user, get().language),
            settings: withUserSettings(user),
            loading: false,
          });
        } catch {
          set({ loading: false });
        }
      },

      updateProfile: async (updates) => {
        try {
          const { data } = await api.put('/auth/me', updates);
          const user = data.user || data.data?.user || { ...get().user, ...updates };
          set({ user, settings: withUserSettings(user) });
          return { success: true, user };
        } catch (err) {
          // Never claim a local-only change was saved. The API is authoritative.
          return { success: false, message: apiErrorMessage(err, 'Could not update profile') };
        }
      },

      setLanguage: async (language) => {
        const value = ['all', 'english', 'tamil', 'tanglish'].includes(language) ? language : 'all';
        set({ language: value, user: get().user ? { ...get().user, language: value } : get().user });
        await get().updateSettings({ language: value });
        return value;
      },

      /** Merges preferences locally and sends theme/language as top-level fields. */
      updateSettings: async (updates = {}) => {
        const previous = { settings: get().settings, language: get().language, user: get().user };
        const { theme, language, fcmToken, settings: incoming = {}, ...rest } = updates;
        const merged = { ...get().settings, ...incoming, ...rest };
        if (theme !== undefined) merged.theme = theme;
        if (language !== undefined) merged.language = language;
        set({
          settings: merged,
          ...(language !== undefined
            ? { language, user: get().user ? { ...get().user, language } : get().user }
            : {}),
        });

        const payload = { settings: merged };
        if (theme !== undefined) payload.theme = theme;
        if (language !== undefined) payload.language = language;
        if (fcmToken !== undefined) payload.fcmToken = fcmToken;

        try {
          const { data } = await api.put('/auth/settings', payload);
          const serverSettings = data?.settings || data?.user?.settings;
          if (serverSettings && typeof serverSettings === 'object') {
            const settings = { ...get().settings, ...serverSettings };
            set({
              settings,
              ...(data?.user ? { user: { ...(get().user || {}), ...data.user, settings } } : {}),
            });
            return { success: true, settings, user: data?.user };
          }
          return { success: true, settings: get().settings, user: data?.user };
        } catch (err) {
          set(previous);
          return { success: false, message: apiErrorMessage(err, 'Could not save settings'), settings: previous.settings };
        }
      },

      registerFcmToken: async (token) => {
        if (!token) return { success: false, message: 'A device token is required' };
        try {
          const { data } = await api.post('/auth/fcm-token', { token });
          set({
            fcmToken: token,
            settings: { ...get().settings, ...(data?.settings || {}) },
          });
          return { success: true, tokenCount: data?.tokenCount };
        } catch (err) {
          return { success: false, message: apiErrorMessage(err, 'Could not register notifications') };
        }
      },

      unregisterFcmToken: async () => {
        try {
          try {
            // Prefer the dedicated endpoint; older deployments fall back to settings.
            await api.post('/auth/fcm-token', { token: null });
          } catch {
            await api.put('/auth/settings', { settings: { fcmTokens: [] } });
          }
          set({ fcmToken: null, settings: { ...get().settings, fcmTokens: [] } });
          return { success: true };
        } catch (err) {
          return { success: false, message: apiErrorMessage(err, 'Could not remove notifications') };
        }
      },

      clearAuth: () => {
        setApiToken(null);
        disconnectSocket();
        set({ user: null, token: null, isAuthenticated: false, loading: false, fcmToken: null });
      },
    }),
    {
      name: AUTH_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        user: state.user,
        token: state.token,
        isAuthenticated: state.isAuthenticated,
        language: state.language,
        settings: state.settings,
      }),
    }
  )
);

if (typeof window !== 'undefined') {
  window.addEventListener('kinmap:unauthorized', () => useAuthStore.getState().clearAuth());
}

export const isAdmin = (state) => ['admin', 'main_admin'].includes(state?.user?.role);
export const isMainAdmin = (state) => state?.user?.role === 'main_admin';
export const can = (state, permission) => {
  if (!state?.user) return false;
  if (state.user.role === 'main_admin') return true;
  if (state.user.status && state.user.status !== 'active') return false;
  return Boolean(state.user.permissions?.includes(permission));
};

export const selectUser = (state) => state.user;
export const selectLanguage = (state) => state.language;
export default useAuthStore;
