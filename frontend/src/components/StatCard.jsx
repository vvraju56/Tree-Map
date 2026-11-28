import { motion } from 'framer-motion';

export default function StatCard({ icon: Icon, label, value, hint, accent = '#3b82f6', delay = 0 }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay }}
      whileHover={{ y: -4 }}
      className="glass-card p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="w-10 h-10 rounded-2xl flex items-center justify-center" style={{ background: `${accent}1c`, border: `1px solid ${accent}44` }}>
          {Icon && <Icon size={18} color={accent} />}
        </div>
        {hint && <span className="text-[11px] muted-text">{hint}</span>}
      </div>
      <p className="text-2xl font-bold mt-4" style={{ color: '#f6f0fb' }}>{value ?? 0}</p>
      <p className="text-xs muted-text mt-1">{label}</p>
    </motion.div>
  );
}
