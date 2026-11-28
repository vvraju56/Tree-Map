import { Languages } from 'lucide-react';
import useAuthStore from '../store/authStore';
import { LANGUAGE_OPTIONS, useT } from '../i18n';

export default function LanguageSelector({ compact = false, className = '' }) {
  const t = useT();
  const language = useAuthStore((s) => s.language || s.user?.language || 'all');
  const setLanguage = useAuthStore((s) => s.setLanguage);

  return (
    <label className={`relative inline-flex items-center ${className}`} aria-label={t('lang.relationship')}>
      {!compact && <Languages size={16} color="var(--accent)" className="absolute left-3 pointer-events-none" />}
      <select
        value={language}
        onChange={(e) => setLanguage(e.target.value)}
        className={`input-dark appearance-none cursor-pointer ${compact ? '!w-auto !py-2 !pl-8 !pr-8 !text-xs' : '!pl-10 !pr-9'}`}
        aria-label={t('lang.choose')}
      >
        {LANGUAGE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
        ))}
      </select>
      <span className="absolute right-3 text-[10px] muted-text pointer-events-none">▼</span>
    </label>
  );
}
