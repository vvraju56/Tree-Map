export function TreeCardSkeleton() {
  return (
    <div className="glass-card p-5" aria-hidden="true">
      <div className="flex items-start justify-between mb-4">
        <div className="skeleton w-11 h-11 rounded-2xl" />
        <div className="skeleton w-14 h-6 rounded-full" />
      </div>
      <div className="skeleton h-4 w-2/3 rounded-lg mb-3" />
      <div className="skeleton h-3 w-full rounded-lg mb-2" />
      <div className="skeleton h-3 w-4/5 rounded-lg mb-6" />
      <div className="flex gap-3">
        <div className="skeleton h-3 w-20 rounded-lg" />
        <div className="skeleton h-3 w-24 rounded-lg" />
      </div>
    </div>
  );
}

export function CanvasSkeleton() {
  return (
    <div className="absolute inset-0 flex items-center justify-center gap-6" aria-hidden="true">
      {[0, 1, 2].map((col) => (
        <div key={col} className="flex flex-col gap-8">
          {[0, 1].slice(0, col === 1 ? 2 : 1).map((row) => (
            <div key={row} className="skeleton w-44 h-20 rounded-2xl" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function ResultSkeleton() {
  return (
    <div className="glass-card p-6 space-y-5" aria-hidden="true">
      <div className="skeleton h-5 w-48 rounded-lg mx-auto" />
      <div className="grid grid-cols-2 gap-4">
        <div className="skeleton h-24 rounded-2xl" />
        <div className="skeleton h-24 rounded-2xl" />
      </div>
      <div className="skeleton h-10 rounded-xl" />
      <div className="skeleton h-28 rounded-2xl" />
      <div className="skeleton h-4 w-2/3 rounded-lg" />
    </div>
  );
}

export default function PageSkeleton({ cards = 6 }) {
  return (
    <div className="space-y-8 animate-pulse" role="status" aria-label="Loading">
      <div className="skeleton h-8 w-64 rounded-xl" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24 rounded-2xl" />)}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {Array.from({ length: cards }, (_, i) => <TreeCardSkeleton key={i} />)}
      </div>
      <span className="sr-only">Loading KinMap…</span>
    </div>
  );
}
