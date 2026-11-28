import { useCallback } from 'react';
import { MarkerType } from '@xyflow/react';

export const LINEAGE_COLORS = {
  paternal: '#EF4444',
  maternal: '#3B82F6',
  other: '#A78BFA',
  unclassified: '#A78BFA',
  unknown: '#A78BFA',
};

export function edgeStyleFor(rel) {
  const lineage = rel.lineage || (rel.parentRole === 'father' ? 'paternal' : rel.parentRole === 'mother' ? 'maternal' : 'other');
  const color = LINEAGE_COLORS[lineage] || LINEAGE_COLORS.other;
  return {
    id: rel.id,
    source: rel.personA || rel.source,
    target: rel.personB || rel.target,
    sourceHandle: rel.sourceHandle || 'bottom',
    targetHandle: rel.targetHandle || 'top',
    type: 'smoothstep',
    animated: true,
    label: rel.label || rel.displayLabel || rel.relationshipType || rel.relationType || '',
    labelStyle: { fill: '#bfdbfe', fontSize: 10, fontWeight: 600 },
    labelBgStyle: { fill: '#171126', fillOpacity: 0.92 },
    labelBgPadding: [5, 3],
    labelBgBorderRadius: 6,
    style: { stroke: color, strokeWidth: 2 },
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
    data: { lineage, color },
  };
}

/** Simple layered layout: root ancestors at the top, children below their parents. */
export function autoArrange(people, relationships) {
  if (!people.length) return {};
  const byId = new Map(people.map((p) => [p.id, p]));
  const parentOf = new Map();
  relationships.forEach((r) => {
    const a = r.personA || r.source;
    const b = r.personB || r.target;
    if (!byId.has(a) || !byId.has(b)) return;
    const isParent = ['father', 'mother', 'parent', 'grandfather', 'grandmother'].includes(r.relationshipType || r.relationType);
    if (isParent && !parentOf.has(b)) parentOf.set(b, a);
  });

  const depth = new Map();
  const resolveDepth = (id, seen = new Set()) => {
    if (depth.has(id)) return depth.get(id);
    if (seen.has(id)) return 0;
    seen.add(id);
    const parent = parentOf.get(id);
    const d = parent ? resolveDepth(parent, seen) + 1 : 0;
    depth.set(id, d);
    return d;
  };
  people.forEach((p) => resolveDepth(p.id));

  const rows = new Map();
  people.forEach((p) => {
    const d = depth.get(p.id) || 0;
    if (!rows.has(d)) rows.set(d, []);
    rows.get(d).push(p);
  });

  const layout = {};
  [...rows.keys()].sort((a, b) => a - b).forEach((d) => {
    const row = rows.get(d);
    row.forEach((p, i) => {
      layout[p.id] = {
        x: Math.round((i - (row.length - 1) / 2) * 260 + 500),
        y: Math.round(d * 200 + 60),
      };
    });
  });
  return layout;
}

export default function useReactFlowHelpers() {
  const layout = useCallback((people, relationships) => autoArrange(people, relationships), []);
  return { layout, edgeStyleFor, LINEAGE_COLORS };
}
