import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  GitBranch, Network, Languages, ShieldCheck, Sparkles, ArrowRight,
  Users, Link2, Globe2, Star, Play, Check, Heart,
} from 'lucide-react';
import { useT } from '../i18n';
import BackgroundBlobs from '../components/BackgroundBlobs';
import Footer from '../components/Footer';

const features = [
  { icon: GitBranch, titleKey: 'landing.feature.editor.title', descKey: 'landing.feature.editor.desc', tint: '#3b82f6' },
  { icon: Network, titleKey: 'landing.feature.engine.title', descKey: 'landing.feature.engine.desc', tint: '#a78bfa' },
  { icon: Languages, titleKey: 'landing.feature.language.title', descKey: 'landing.feature.language.desc', tint: '#7bb3ff' },
  { icon: ShieldCheck, titleKey: 'landing.feature.privacy.title', descKey: 'landing.feature.privacy.desc', tint: '#86efac' },
];

const previewNodes = [
  { labelKey: 'preview.grandfather', subKey: 'landing.paternal', x: 50, y: 8, color: '#EF4444' },
  { labelKey: 'preview.father', subKey: 'landing.paternal', x: 27, y: 38, color: '#EF4444' },
  { labelKey: 'preview.uncle', subKey: 'landing.paternal', x: 73, y: 38, color: '#EF4444' },
  { labelKey: 'preview.mother', subKey: 'landing.maternal', x: 27, y: 68, color: '#3B82F6' },
  { labelKey: 'preview.you', subKey: 'landing.connected', x: 50, y: 90, color: '#3b82f6' },
];

const fadeUp = { initial: { opacity: 0, y: 28 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-80px' } };

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="KinMap home">
      <span className="w-9 h-9 rounded-2xl flex items-center justify-center" style={{ background: 'linear-gradient(135deg,#3b82f6,#a78bfa)', boxShadow: '0 0 22px rgba(59,130,246,.4)' }}>
        <GitBranch size={18} color="#061024" />
      </span>
      <span className="text-xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</span>
    </Link>
  );
}

export default function Landing() {
  const t = useT();

  return (
    <div className="min-h-screen flex flex-col relative">
      <BackgroundBlobs />

      <header className="relative z-20">
        <nav className="max-w-7xl mx-auto px-5 sm:px-8 h-18 flex items-center justify-between py-5" aria-label="Primary">
          <Logo />
          <div className="hidden md:flex items-center gap-7 text-sm muted-text">
            <a href="#features" className="hover:text-[var(--text-strong)] transition-colors">{t('landing.featuresNav')}</a>
            <a href="#how-it-works" className="hover:text-[var(--text-strong)] transition-colors">{t('landing.howNav')}</a>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link to="/login" className="btn-ghost !text-xs sm:!text-sm">{t('landing.signIn')}</Link>
            <Link to="/register" className="btn-primary !text-xs sm:!text-sm">{t('landing.getStarted')} <ArrowRight size={14} /></Link>
          </div>
        </nav>
      </header>

      <main className="relative z-10 flex-1">
        <section className="max-w-7xl mx-auto px-5 sm:px-8 pt-16 sm:pt-24 pb-16 text-center">
          <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .7 }}>
            <span className="pill mb-7"><Sparkles size={12} /> {t('landing.badge')}</span>
            <h1 className="text-4xl sm:text-6xl lg:text-7xl font-bold leading-[1.08] text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>
              {t('landing.heroTop')}<br /><span className="accent-text">{t('landing.heroBottom')}</span>
            </h1>
            <p className="mt-6 max-w-2xl mx-auto text-base sm:text-lg muted-text">{t('landing.heroDesc')}</p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <Link to="/register" className="btn-primary !px-7 !py-3.5">{t('landing.startFree')} <ArrowRight size={16} /></Link>
              <a href="#how-it-works" className="btn-ghost !px-7 !py-3.5"><Play size={15} /> {t('landing.exploreDemo')}</a>
            </div>
            <p className="mt-4 text-[11px] muted-text flex items-center justify-center gap-1.5"><Check size={12} color="#86efac" /> {t('landing.freeNote')}</p>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 50 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .25, duration: .8 }} className="relative mt-16 max-w-4xl mx-auto rounded-3xl overflow-hidden glass-card" style={{ minHeight: 360 }}>
            <div className="flex items-center gap-2 px-5 py-3 border-b border-[var(--glass-border)]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6]" /><span className="w-2.5 h-2.5 rounded-full bg-[#a78bfa]" /><span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6]" />
              <span className="ml-3 text-[11px] muted-text">{t('landing.canvasPreview')}</span>
            </div>
            <div className="relative h-[310px] sm:h-[340px] overflow-hidden">
              <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {[
                  [50, 18, 27, 45], [50, 18, 73, 45], [27, 55, 27, 72], [73, 55, 50, 85], [27, 84, 50, 92],
                ].map(([x1, y1, x2, y2], i) => (
                  <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#3b82f6" strokeWidth=".35" strokeDasharray="1.6 1.2" opacity=".6" className="float" style={{ animationDelay: `${i * .4}s` }} />
                ))}
              </svg>
              {previewNodes.map((node, i) => (
                <motion.div
                  key={node.labelKey}
                  initial={{ opacity: 0, scale: .8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: .35 + i * .12 }}
                  className="absolute -translate-x-1/2"
                  style={{ left: `${node.x}%`, top: `${node.y}%` }}
                >
                  <div className="px-3 py-2 rounded-xl text-center whitespace-nowrap glass-card !rounded-xl" style={{ borderColor: `${node.color}77`, boxShadow: `0 0 22px ${node.color}33` }}>
                    <p className="text-[11px] font-semibold text-[var(--text-strong)]">{t(node.labelKey)}</p>
                    <p className="text-[9px]" style={{ color: node.color }}>{t(node.subKey)}</p>
                  </div>
                </motion.div>
              ))}
              <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-center gap-2 text-[10px]">
                <span className="px-2 py-1 rounded-full" style={{ background: 'rgba(239,68,68,.18)', color: '#fca5a5' }}>● {t('landing.paternal')}</span>
                <span className="px-2 py-1 rounded-full" style={{ background: 'rgba(59,130,238,.18)', color: '#93c5fd' }}>● {t('landing.maternal')}</span>
                <span className="px-2 py-1 rounded-full" style={{ background: 'rgba(167,139,250,.18)', color: '#c4b5fd' }}>● {t('landing.other')}</span>
              </div>
            </div>
          </motion.div>
        </section>

        <section id="features" className="max-w-7xl mx-auto px-5 sm:px-8 py-20 sm:py-28">
          <motion.div className="text-center mb-12" {...fadeUp}>
            <span className="pill"><Star size={12} /> {t('landing.featuresBadge')}</span>
            <h2 className="text-3xl sm:text-4xl font-bold mt-4 text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>{t('landing.featuresTitle')}</h2>
            <p className="mt-3 muted-text max-w-2xl mx-auto">{t('landing.featuresDesc')}</p>
          </motion.div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {features.map((f, i) => (
              <motion.article key={f.titleKey} {...fadeUp} transition={{ delay: i * .08 }} className="glass-card p-6 group">
                <span className="w-11 h-11 rounded-2xl flex items-center justify-center mb-5" style={{ background: `${f.tint}1e`, border: `1px solid ${f.tint}44` }}>
                  <f.icon size={21} color={f.tint} />
                </span>
                <h3 className="text-base font-semibold mb-2 text-[var(--text-strong)]">{t(f.titleKey)}</h3>
                <p className="text-sm muted-text leading-relaxed">{t(f.descKey)}</p>
              </motion.article>
            ))}
          </div>
        </section>

        <section id="how-it-works" className="max-w-6xl mx-auto px-5 sm:px-8 pb-20">
          <div className="glass-card p-7 sm:p-10 grid grid-cols-1 lg:grid-cols-3 gap-8 items-center">
            <div className="lg:col-span-1">
              <h2 className="text-2xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>{t('landing.stepsTitle')}</h2>
              <p className="text-sm muted-text mt-3">{t('landing.stepsDesc')}</p>
            </div>
            <ol className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { n: '01', titleKey: 'landing.step1.title', textKey: 'landing.step1.text' },
                { n: '02', titleKey: 'landing.step2.title', textKey: 'landing.step2.text' },
                { n: '03', titleKey: 'landing.step3.title', textKey: 'landing.step3.text' },
              ].map((step) => (
                <li key={step.n} className="p-4 rounded-2xl surface-subtle">
                  <span className="text-xs font-bold" style={{ color: 'var(--accent)' }}>{step.n}</span>
                  <p className="text-sm font-semibold mt-2">{t(step.titleKey)}</p>
                  <p className="text-xs muted-text mt-1">{t(step.textKey)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="max-w-7xl mx-auto px-5 sm:px-8 pb-20">
          <motion.div {...fadeUp} className="rounded-3xl p-9 sm:p-14 text-center relative overflow-hidden" style={{ background: 'linear-gradient(135deg, rgba(59,130,246,.16), rgba(124,58,237,.14))', border: '1px solid rgba(59,130,246,.3)' }}>
            <div className="absolute -top-20 -right-20 w-64 h-64 rounded-full blur-3xl" style={{ background: '#3b82f6', opacity: .14 }} />
            <Users size={28} color="#3b82f6" className="mx-auto mb-4" />
            <h2 className="text-3xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>{t('landing.ctaTitle')}</h2>
            <p className="text-sm muted-text mt-3 mb-7">{t('landing.ctaDesc')}</p>
            <Link to="/register" className="btn-primary !px-8 !py-3.5">{t('landing.ctaButton')} <ArrowRight size={16} /></Link>
          </motion.div>
        </section>
      </main>

      <div className="max-w-7xl mx-auto px-5 sm:px-8 pb-8 flex flex-wrap items-center justify-center gap-6 text-[11px] muted-text relative z-10">
        <span className="flex items-center gap-1.5"><Link2 size={12} color="var(--accent)" /> {t('landing.footer.typed')}</span>
        <span className="flex items-center gap-1.5"><Globe2 size={12} color="var(--violet)" /> {t('landing.footer.share')}</span>
        <span className="flex items-center gap-1.5"><Heart size={12} color="var(--accent)" /> {t('landing.footer.made')}</span>
      </div>

      <Footer />
    </div>
  );
}
