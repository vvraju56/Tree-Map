import { useCallback } from 'react';
import useAuthStore from '../store/authStore';
import { dictionaries } from './dictionaries';

export const LANGUAGE_OPTIONS = [
  { value: 'all', labelKey: 'lang.all', shortKey: 'lang.shortAll' },
  { value: 'english', labelKey: 'lang.english', shortKey: 'lang.english' },
  { value: 'tamil', labelKey: 'lang.tamil', shortKey: 'lang.tamil' },
  { value: 'tanglish', labelKey: 'lang.tanglish', shortKey: 'lang.tanglish' },
];

/** Resolve a key without ever throwing: locale → English → the key itself. */
export function translate(key, language = 'all', vars) {
  const dict = dictionaries[language] || dictionaries.all;
  let value = dict[key];
  if (typeof value !== 'string') value = dictionaries.all[key];
  if (typeof value !== 'string') return String(key);
  if (vars) {
    Object.keys(vars).forEach((name) => {
      value = value.replace(new RegExp(`\\{${name}\\}`, 'g'), String(vars[name]));
    });
  }
  return value;
}

/** Non-hook translator, handy inside event handlers. Reads the live store language. */
export function t(key, vars) {
  const state = useAuthStore.getState();
  return translate(key, state?.language || state?.user?.language || 'all', vars);
}

/** Hook for components; re-renders when the stored language changes. */
export function useT() {
  const language = useAuthStore((s) => s.language || s.user?.language || 'all');
  return useCallback((key, vars) => translate(key, language, vars), [language]);
}

export default useT;
