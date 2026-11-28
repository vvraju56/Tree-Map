import { useMemo } from 'react';
import { Sparkles, UserRound, Cake, LayoutGrid, Network, ClipboardCheck } from 'lucide-react';
import { displayName } from '../utils/relationshipEngine';

/**
 * Deterministic, privacy-safe "AI-style" nudges. Nothing is inferred from
 * private data; every suggestion comes from the tree the user already has.
 */
export default function SuggestionsPanel({ people = [], relationships = [], onAction }) {
  const suggestions = useMemo(() => {
    const out = [];
    const unknown = people.find((p) => p.isUnknown || /^unknown/i.test(p.originalName || ''));
    if (unknown) {
      out.push({
        key: 'identify',
        icon: UserRound,
        title: `Identify ${displayName(unknown)}`,
        detail: 'Replace an unknown placeholder with a real name when you know it.',
        action: () => onAction?.('edit', unknown),
      });
    }
    const missingDate = people.find((p) => !p.isUnknown && !p.birthDate);
    if (missingDate) {
      out.push({
        key: 'birthdate',
        icon: Cake,
        title: `Add a birth year for ${displayName(missingDate)}`,
        detail: 'Birth dates unlock the timeline view and clearer generation layout.',
        action: () => onAction?.('edit', missingDate),
      });
    }
    const unverified = relationships.filter((r) => !r.verified).length;
    if (unverified) {
      out.push({
        key: 'review',
        icon: ClipboardCheck,
        title: `Review ${unverified} unverified ${unverified === 1 ? 'link' : 'links'}`,
        detail: 'Confirm relationships you are sure about to strengthen your tree.',
        action: () => onAction?.('review'),
      });
    }
    if (people.length > 2) {
      out.push({
        key: 'connect',
        icon: Network,
        title: 'Discover a family connection',
        detail: 'Find the shortest path between two people in this tree.',
        action: () => onAction?.('connect'),
      });
    }
    if (people.length > 1) {
      out.push({
        key: 'arrange',
        icon: LayoutGrid,
        title: 'Tidy the canvas',
        detail: 'Arrange everyone by generation in one click.',
        action: () => onAction?.('arrange'),
      });
    }
    return out;
  }, [people, relationships, onAction]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles size={15} color="#3b82f6" />
        <h2 className="text-sm font-semibold text-gradient">Smart suggestions</h2>
      </div>
      <p className="text-[11px] muted-text">Gentle next steps based only on the information already in this tree.</p>
      {suggestions.length === 0 ? (
        <div className="glass-card p-4 text-xs muted-text">Nothing to suggest yet. Add a few people to get started.</div>
      ) : suggestions.map(({ key, icon: Icon, title, detail, action }) => (
        <button
          key={key}
          type="button"
          onClick={action}
          className="w-full text-left p-3 rounded-2xl transition-all hover:bg-white/[.07]"
          style={{ border: '1px solid rgba(59,130,246,.15)' }}
        >
          <div className="flex items-start gap-3">
            <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(59,130,246,.12)' }}>
              <Icon size={15} color="#3b82f6" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white leading-snug">{title}</p>
              <p className="text-[11px] muted-text mt-1 leading-relaxed">{detail}</p>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}
