import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import useAuthStore from './authStore';

export const THEMES = ['dark', 'midnight', 'light'];
export const DEFAULT_THEME = 'dark';

export function normalizeTheme(theme) {
  return THEMES.includes(theme) ? theme : DEFAULT_THEME;
}

/** Applies the theme to the document and returns the normalised value. */
export function applyTheme(theme) {
  const value = normalizeTheme(theme);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = value;
    root.classList.remove(...THEMES.map((name) => `theme-${name}`));
    root.classList.add(`theme-${value}`);
  }
  return value;
}

export const THEME_OPTIONS = [
  { value: 'dark', labelKey: 'theme.dark' },
  { value: 'midnight', labelKey: 'theme.midnight' },
  { value: 'light', labelKey: 'theme.light' },
];

const useUiStore = create(
  persist(
    (set, get) => ({
      theme: DEFAULT_THEME,

      /** Set locally always; mirror to the account when signed in. */
      setTheme: (theme, { syncRemote = true } = {}) => {
        const value = applyTheme(theme);
        if (get().theme === value && !syncRemote) return value;
        set({ theme: value });
        const auth = useAuthStore.getState();
        if (syncRemote && auth?.isAuthenticated && typeof auth.updateSettings === 'function') {
          Promise.resolve(auth.updateSettings({ theme: value })).catch(() => {});
        }
        return value;
      },

      /** Cyclic dark ⇄ light shortcut for the top bar. */
      toggleTheme: () => {
        const current = get().theme === 'light' ? 'dark' : 'light';
        return get().setTheme(current);
      },
    }),
    {
      name: 'kinmap-ui',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ theme: state.theme }),
      onRehydrateStorage: () => (state) => {
        if (state) applyTheme(state.theme);
      },
    }
  )
);

export default useUiStore;
