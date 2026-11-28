import { ArrowUpRight, Droplet, Sparkles } from 'lucide-react';

const ITEMS = [
  { key: 'paternal', label: "Father's side", sub: 'Paternal', color: '#EF4444', icon: ArrowUpRight },
  { key: 'maternal', label: "Mother's side", sub: 'Maternal', color: '#3B82F6', icon: Droplet },
  { key: 'other', label: 'Other / Unclassified', sub: 'Other routes', color: '#A78BFA', icon: Sparkles },
];

export default function RouteLegend({ className = '' }) {
  return (
    <div className={`glass-card p-4 ${className}`} aria-label="Route colour legend">
      <p className="label-dark mb-3">Route legend</p>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        {ITEMS.map(({ key, label, sub, color, icon: Icon }) => (
          <div key={key} className="flex items-center gap-2.5" aria-label={`${color} indicates ${label}`}>
            <span className="w-7 h-1.5 rounded-full" style={{ background: color, boxShadow: `0 0 10px ${color}88` }} />
            <Icon size={14} color={color} aria-hidden="true" />
            <span className="text-xs font-medium"><span className="text-white">{label}</span> <span className="muted-text">· {sub}</span></span>
          </div>
        ))}
      </div>
      <p className="text-[10px] muted-text mt-3">Labels are shown as text as well as colour for colour-blind accessibility.</p>
    </div>
  );
}
