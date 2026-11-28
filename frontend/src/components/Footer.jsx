import { Link } from 'react-router-dom';
import { Globe, Monitor, Link2, Heart, GitBranch } from 'lucide-react';

const socialLinks = [
  { label: 'Website', handle: '🌐 https://vvraju.netlify.app/', href: 'https://vvraju.netlify.app/', icon: Globe },
  { label: 'GitHub', handle: '💻 https://github.com/vvraju56', href: 'https://github.com/vvraju56', icon: Monitor },
  { label: 'LinkedIn', handle: '🔗 https://www.linkedin.com/in/vishnuraju-v-757b9929b', href: 'https://www.linkedin.com/in/vishnuraju-v-757b9929b', icon: Link2 },
];

const REPO_URL = 'https://github.com/vvraju56/Tree-Map';

const columns = [
  {
    title: 'Features',
    links: [
      { label: 'Visual family tree', href: '/#features' },
      { label: 'Relationship engine', href: '/#features' },
      { label: 'Find a connection', to: '/connect' },
      { label: 'Private & shareable', href: '/#features' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'How it works', href: '/#how-it-works' },
      { label: 'API reference', href: `${REPO_URL}/blob/main/docs/KINMAP_CONTRACT.md`, external: true },
      { label: 'KinMap backup format', href: `${REPO_URL}/blob/main/docs/KINMAP_CONTRACT.md`, external: true },
      { label: 'Relationship language', to: '/settings?tab=language' },
    ],
  },
  {
    title: 'Support',
    links: [
      { label: 'Questions & help', href: `${REPO_URL}/issues`, external: true },
      { label: 'Report a problem', href: `${REPO_URL}/issues/new`, external: true },
      { label: 'Contact us', href: 'mailto:hello@kinmap.app' },
    ],
  },
];

export default function Footer() {
  return (
    <footer className="relative z-10 mt-auto" style={{ background: 'linear-gradient(180deg, rgba(9,8,18,.5), rgba(9,8,18,.96))', borderTop: '1px solid rgba(59,130,246,.14)' }}>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10">
          <div className="lg:col-span-2">
            <Link to="/" className="flex items-center gap-3 w-fit group" aria-label="KinMap home">
              <span className="w-10 h-10 rounded-2xl flex items-center justify-center pulse-glow" style={{ background: 'linear-gradient(135deg, #3b82f6, #a78bfa)' }}>
                <GitBranch size={20} color="#061024" />
              </span>
              <span className="text-2xl font-bold text-gradient" style={{ fontFamily: 'Cinzel, serif' }}>KinMap</span>
            </Link>
            <p className="mt-4 max-w-sm text-sm muted-text">
              Your family, beautifully connected. Map generations, discover relationships, and preserve your heritage in one premium visual workspace.
            </p>

            <div className="mt-6 flex flex-wrap gap-3">
              {socialLinks.map(({ label, handle, href, icon: Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  title={handle}
                  aria-label={`${label}: ${handle}`}
                  className="group w-11 h-11 rounded-2xl flex items-center justify-center transition-all duration-300 glass hover:scale-110 hover:border-[rgba(59,130,246,.55)]"
                  style={{ color: '#b9b2c8' }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = '#3b82f6'; e.currentTarget.style.boxShadow = '0 0 22px rgba(59,130,246,.35)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = '#b9b2c8'; e.currentTarget.style.boxShadow = 'none'; }}
                >
                  <Icon size={18} />
                </a>
              ))}
            </div>
            <div className="mt-5 space-y-1 text-[11px] muted-text break-all">
              {socialLinks.map((s) => <p key={s.label}>{s.handle}</p>)}
            </div>
          </div>

          {columns.map((col) => (
            <div key={col.title}>
              <h4 className="text-sm font-semibold mb-4 text-gradient">{col.title}</h4>
              <ul className="space-y-2.5">
                {col.links.map((link) => (
                  <li key={link.label}>
                    {link.to ? (
                      <Link to={link.to} className="text-sm muted-text hover:text-[#3b82f6] transition-colors">{link.label}</Link>
                    ) : (
                      <a
                        href={link.href}
                        className="text-sm muted-text hover:text-[#3b82f6] transition-colors"
                        {...(link.external ? { target: '_blank', rel: 'noreferrer' } : {})}
                      >
                        {link.label}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="divider mt-12" />
        <div className="mt-6 flex flex-col md:flex-row items-center justify-between gap-3 text-xs muted-text">
          <p>© 2026 KinMap. All rights reserved. Made with ❤️ by VV.</p>
          <p className="flex items-center gap-1.5">
            Crafted with <Heart size={13} fill="#3b82f6" color="#3b82f6" /> for families everywhere
          </p>
        </div>
      </div>
    </footer>
  );
}
