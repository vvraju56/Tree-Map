import { motion } from 'framer-motion';

export default function EmptyState({ icon: Icon, title, subtitle, actionLabel, onAction, secondaryLabel, onSecondary, compact = false }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex flex-col items-center justify-center text-center glass-card ${compact ? 'px-5 py-10' : 'px-6 py-16'}`}
    >
      {Icon && (
        <div className="w-16 h-16 rounded-3xl flex items-center justify-center mb-5" style={{ background: 'rgba(59,130,246,.11)', border: '1px solid rgba(59,130,246,.25)' }}>
          <Icon size={28} color="#3b82f6" />
        </div>
      )}
      <h3 className="text-lg font-semibold text-gradient mb-2">{title}</h3>
      {subtitle && <p className="text-sm muted-text max-w-md mb-6">{subtitle}</p>}
      {(actionLabel || secondaryLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {actionLabel && <button type="button" className="btn-primary" onClick={onAction}>{actionLabel}</button>}
          {secondaryLabel && <button type="button" className="btn-ghost" onClick={onSecondary}>{secondaryLabel}</button>}
        </div>
      )}
    </motion.div>
  );
}
