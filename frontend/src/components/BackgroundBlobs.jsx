import { useMemo } from 'react';

const PARTICLES = Array.from({ length: 14 }, (_, i) => ({
  id: i,
  left: `${(i * 37 + 7) % 100}%`,
  top: `${(i * 53 + 11) % 100}%`,
  size: 2 + (i % 3),
  delay: `${(i % 7) * 0.9}s`,
  duration: `${7 + (i % 5)}s`,
}));

export default function BackgroundBlobs() {
  const particles = useMemo(() => PARTICLES, []);
  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none z-0" aria-hidden="true">
      <div className="blob w-[30rem] h-[30rem] -top-40 -left-32" style={{ background: '#3b82f6', opacity: .19 }} />
      <div className="blob w-[28rem] h-[28rem] bottom-[-12rem] right-[-8rem]" style={{ background: '#7c3aed', opacity: .2, animationDelay: '4s', animationDuration: '22s' }} />
      <div className="blob w-[24rem] h-[24rem] top-[38%] right-[8%]" style={{ background: '#3b82f6', opacity: .11, animationDelay: '8s', animationDuration: '26s' }} />
      <div className="blob w-[18rem] h-[18rem] bottom-[18%] left-[22%]" style={{ background: '#93c5fd', opacity: .09, animationDelay: '12s', animationDuration: '20s' }} />

      <div
        className="absolute inset-0 opacity-[0.055]"
        style={{
          backgroundImage: 'linear-gradient(rgba(255,255,255,.55) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.55) 1px, transparent 1px)',
          backgroundSize: '52px 52px',
          maskImage: 'radial-gradient(ellipse at center, #000 20%, transparent 85%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, #000 20%, transparent 85%)',
        }}
      />

      {particles.map((p) => (
        <span
          key={p.id}
          className="absolute rounded-full bg-white/40 float"
          style={{
            left: p.left,
            top: p.top,
            width: p.size,
            height: p.size,
            animationDelay: p.delay,
            animationDuration: p.duration,
            boxShadow: '0 0 8px rgba(59,130,246,.8)',
          }}
        />
      ))}

      <div className="absolute inset-x-0 bottom-0 h-40" style={{ background: 'linear-gradient(0deg, rgba(7,7,15,.85), transparent)' }} />
    </div>
  );
}
