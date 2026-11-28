import { memo, useState } from 'react';
import { Handle, Position } from '@xyflow/react';
import { motion, AnimatePresence } from 'framer-motion';
import { Cake, ChevronDown, ChevronRight, Edit2, Trash2, Mars, Venus, UserRound } from 'lucide-react';
import Instagram from './InstagramIcon';

const HIGHLIGHT_COLORS = {
  start: '#3B82F6',
  middle: '#3b82f6',
  end: '#A78BFA',
  paternal: '#EF4444',
  maternal: '#3B82F6',
  other: '#A78BFA',
  shared: '#A78BFA',
};

const GENDER_ICONS = { male: Mars, female: Venus, other: UserRound };
const PLACEHOLDERS = {
  male: 'linear-gradient(135deg,#4f8dff,#2563eb)',
  female: 'linear-gradient(135deg,#7dd3fc,#2563eb)',
  other: 'linear-gradient(135deg,#c4a4ff,#7c3aed)',
};

function initialsFor(person) {
  const name = person?.originalName || person?.nickname || person?.displayName || '?';
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

function PersonNode({ data = {}, selected }) {
  const person = data.person || {};
  const [hovered, setHovered] = useState(false);
  const highlight = data.highlight || null;
  const accent = HIGHLIGHT_COLORS[highlight] || '#3b82f6';
  const GenderIcon = GENDER_ICONS[person.gender] || UserRound;
  const dimmed = data.dimmed;
  const primaryName = person.originalName || person.nickname || person.displayName || 'Unnamed';
  const nickname = person.nickname && person.nickname !== primaryName ? person.nickname : null;
  const birthYear = person.birthDate ? String(person.birthDate).slice(0, 4) : null;
  const canEdit = data.canEdit !== false;
  const sharedGlow = data.sharedRoute
    ? '0 0 18px rgba(239,68,68,.75), 0 0 34px rgba(59,130,246,.7)'
    : null;

  const handleStyle = (position) => ({
    width: 9,
    height: 9,
    background: accent,
    border: '2px solid #1b1028',
    zIndex: 12,
    [position]: -5,
  });

  return (
    <div
      className="relative"
      style={{ width: 196, opacity: dimmed ? 0.25 : 1, transition: 'opacity .3s ease' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <motion.div
        initial={{ scale: .86, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 22 }}
        className="relative rounded-2xl px-3 py-2.5 cursor-pointer"
        style={{
          background: 'linear-gradient(150deg, rgba(29,22,48,.97), rgba(13,11,25,.97))',
          borderWidth: selected || highlight ? 2 : 1,
          borderColor: selected ? '#ffffff' : highlight ? accent : person.isUnknown ? '#3b82f6' : 'rgba(59,130,246,.28)',
          borderStyle: person.isUnknown ? 'dashed' : 'solid',
          boxShadow: selected || highlight
            ? `${sharedGlow ? `${sharedGlow}, ` : ''}0 0 28px ${accent}66, inset 0 1px 0 rgba(255,255,255,.12)`
            : hovered ? '0 0 22px rgba(59,130,246,.42)' : '0 12px 30px rgba(0,0,0,.45)',
          backdropFilter: 'blur(14px)',
          minHeight: 82,
        }}
      >
        <div className="flex items-center gap-2.5">
          <div className="relative w-10 h-10 rounded-full shrink-0 overflow-hidden flex items-center justify-center text-xs font-bold text-white" style={{ background: person.photo ? 'transparent' : (PLACEHOLDERS[person.gender] || PLACEHOLDERS.other) }}>
            {person.photo ? (
              <img src={person.photo} alt={primaryName} className="w-full h-full object-cover" />
            ) : (
              <span>{initialsFor(person)}</span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-semibold truncate" style={{ color: '#f8f4fc' }}>{primaryName}</p>
            {nickname && <p className="text-[10.5px] truncate" style={{ color: '#b9c9e0' }}>“{nickname}”</p>}
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              {data.relationshipLabel && <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md" style={{ background: `${accent}22`, color: accent }}>{data.relationshipLabel}</span>}
              {birthYear && <span className="flex items-center gap-0.5 text-[9.5px] muted-text"><Cake size={9} /> {birthYear}</span>}
              <GenderIcon size={11} color={person.gender === 'female' ? '#7dd3fc' : person.gender === 'male' ? '#7bb3ff' : '#c4a4ff'} aria-label={person.gender || 'unknown gender'} />
              {person.instagramUsername && <Instagram size={10} color="#b9c9e0" aria-label="Instagram" />}
            </div>
          </div>
        </div>

        {person.isUnknown && (
          <span className="absolute -top-2 right-2 px-1.5 py-0.5 rounded-md text-[8px] font-bold uppercase tracking-wider" style={{ background: '#3b82f6', color: '#1a071d' }}>
            Unknown
          </span>
        )}

        {/* Child collapse toggle */}
        {data.childCount > 0 && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); data.onToggleChildren?.(person.id); }}
            className="absolute -bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold"
            style={{ background: '#1a1229', border: `1px solid ${accent}`, color: accent }}
            aria-label={data.childrenHidden ? `Show children of ${primaryName}` : `Hide children of ${primaryName}`}
            title={data.childrenHidden ? 'Show children' : 'Hide children'}
          >
            {data.childrenHidden ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
            {data.childCount}
          </button>
        )}

        <AnimatePresence>
          {(hovered || selected) && canEdit && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 rounded-2xl flex items-center justify-center gap-2"
              style={{ background: 'rgba(10,7,20,.82)', backdropFilter: 'blur(4px)' }}
            >
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); data.onEdit?.(person); }}
                className="p-2 rounded-xl transition-colors hover:scale-110"
                style={{ background: 'rgba(59,130,246,.18)', border: '1px solid rgba(59,130,246,.45)', color: '#93c5fd' }}
                aria-label={`Edit ${primaryName}`}
                title="Edit person"
              >
                <Edit2 size={14} />
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); data.onDelete?.(person.id); }}
                className="p-2 rounded-xl transition-colors hover:scale-110"
                style={{ background: 'rgba(239,68,68,.18)', border: '1px solid rgba(239,68,68,.45)', color: '#fca5a5' }}
                aria-label={`Delete ${primaryName}`}
                title="Delete person"
              >
                <Trash2 size={14} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      <Handle type="target" position={Position.Top} id="top" style={handleStyle('top')} />
      <Handle type="source" position={Position.Top} id="top" style={{ ...handleStyle('top'), opacity: .35 }} />
      <Handle type="target" position={Position.Bottom} id="bottom" style={{ ...handleStyle('bottom'), opacity: .35 }} />
      <Handle type="source" position={Position.Bottom} id="bottom" style={handleStyle('bottom')} />
      <Handle type="target" position={Position.Left} id="left" style={handleStyle('left')} />
      <Handle type="source" position={Position.Left} id="left" style={{ ...handleStyle('left'), opacity: .35 }} />
      <Handle type="target" position={Position.Right} id="right" style={{ ...handleStyle('right'), opacity: .35 }} />
      <Handle type="source" position={Position.Right} id="right" style={handleStyle('right')} />
    </div>
  );
}

export default memo(PersonNode);
