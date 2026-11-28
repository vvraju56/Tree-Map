import { LINEAGE_COLORS } from '../hooks/useReactFlowHelpers';
import { SHARED_GRADIENT_ID, SHARED_NODE_ACCENT } from './routeColors';

const INVERSE = {
  father: 'son/daughter',
  mother: 'son/daughter',
  parent: 'child',
  son: 'parent',
  daughter: 'parent',
  brother: 'sibling',
  sister: 'sibling',
  sibling: 'sibling',
  husband: 'wife',
  wife: 'husband',
  spouse: 'spouse',
  grandfather: 'grandchild',
  grandmother: 'grandchild',
  uncle: 'nephew/niece',
  aunt: 'nephew/niece',
  cousin: 'cousin',
  other: 'related',
};

const VALUE_COLORS = {
  start: LINEAGE_COLORS.maternal,
  middle: '#3b82f6',
  end: LINEAGE_COLORS.other,
  paternal: LINEAGE_COLORS.paternal,
  maternal: LINEAGE_COLORS.maternal,
  other: LINEAGE_COLORS.other,
};

export function displayName(person) {
  if (!person) return 'Unknown';
  return person.originalName || person.nickname || person.displayName || 'Unnamed';
}

/** Lightweight local helper for a person's direct connections (no backend inference). */
export function getPersonRelationships(people = [], relationships = [], id) {
  if (!id) return [];
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const result = [];
  relationships.forEach((rel) => {
    const a = rel.personA || rel.source;
    const b = rel.personB || rel.target;
    if (a !== id && b !== id) return;
    const otherId = a === id ? b : a;
    const other = peopleById.get(otherId);
    if (!other) return;
    const rawType = rel.relationshipType || rel.relationType || 'other';
    const type = a === id ? rawType : (INVERSE[rawType] || rawType);
    result.push({
      person: other,
      personId: otherId,
      type,
      rawType,
      relId: rel.id,
      verified: Boolean(rel.verified),
      lineage: rel.lineage || (rel.parentRole === 'father' ? 'paternal' : rel.parentRole === 'mother' ? 'maternal' : 'other'),
      direction: a === id ? 'outgoing' : 'incoming',
    });
  });
  return result;
}

/**
 * Applies route metadata to React Flow nodes/edges:
 * - connected nodes glow, unrelated nodes fade to .25 opacity
 * - edges on the route are animated and coloured by lineage
 */
export function applyHighlight(nodes = [], edges = [], result = null, selectedIds = []) {
  if (!result || result.found === false || (!result.primary && !(result.allRoutes || []).length)) {
    const selected = new Set(Array.isArray(selectedIds) ? selectedIds.filter(Boolean) : []);
    if (!selected.size) return { nodes, edges };
    return {
      nodes: nodes.map((n) => ({
        ...n,
        data: { ...n.data, highlight: selected.has(n.id) ? 'start' : null, dimmed: !selected.has(n.id) },
        style: { ...n.style, opacity: selected.has(n.id) ? 1 : 0.25 },
      })),
      edges: edges.map((e) => ({ ...e, style: { ...e.style, opacity: 0.25 }, data: { ...e.data, dimmed: true } })),
    };
  }

  const routes = result.allRoutes?.length ? result.allRoutes : [result.primary].filter(Boolean);
  const primary = result.primary || routes[0];
  const comparisonMode = Boolean(result.comparisonMode || (result.paternal && result.maternal));
  const personColors = new Map();
  const personLineages = new Map();
  const edgeLineages = new Map();

  const colorForLineage = (lineage) =>
    LINEAGE_COLORS[lineage] || VALUE_COLORS[lineage] || VALUE_COLORS.other;

  const addLineage = (map, key, lineage) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(lineage || 'other');
  };

  const assign = (route) => {
    if (!route) return;
    const lineage = comparisonMode ? (route.lineage || 'other') : null;
    const path = route.path || [];
    path.forEach((pid, index) => {
      if (comparisonMode) {
        addLineage(personLineages, pid, lineage);
        return;
      }
      const value = index === 0 ? 'start' : index === path.length - 1 ? 'end' : 'middle';
      const order = { start: 0, end: 0, middle: 1, paternal: 1, maternal: 1, other: 1 };
      const current = personColors.get(pid);
      if (!current || order[value] < order[current]) personColors.set(pid, value);
    });
    (route.edges || []).forEach((edge) => {
      addLineage(edgeLineages, edge.id || `${edge.from}-${edge.to}`, lineage || 'single');
    });
  };

  if (comparisonMode) {
    [result.paternal, result.maternal, ...(result.additional || [])].forEach(assign);
  } else {
    assign(primary);
  }

  const highlightedNodes = nodes.map((node) => {
    let highlight = null;
    let sharedRoute = false;
    if (comparisonMode) {
      const lineages = personLineages.get(node.id);
      if (lineages?.size) {
        sharedRoute = lineages.size > 1;
        highlight = sharedRoute ? SHARED_NODE_ACCENT : colorForLineage([...lineages][0]);
      }
    } else {
      highlight = personColors.get(node.id) || null;
    }
    return {
      ...node,
      data: { ...node.data, highlight, dimmed: !highlight, sharedRoute },
      style: { ...node.style, opacity: highlight ? 1 : 0.25 },
    };
  });

  const highlightedEdges = edges.map((edge) => {
    const lineages = edgeLineages.get(edge.id) ||
      edgeLineages.get(`${edge.source}-${edge.target}`) || new Set();
    const active = lineages.size > 0;
    const sharedRoute = comparisonMode && lineages.size > 1;
    const lineage = [...lineages][0];
    const color = comparisonMode
      ? (sharedRoute ? `url(#${SHARED_GRADIENT_ID})` : colorForLineage(lineage))
      : VALUE_COLORS.middle;
    return {
      ...edge,
      animated: active ? true : edge.animated,
      className: active ? (sharedRoute ? 'km-highlight km-shared-route' : 'km-highlight') : '',
      style: {
        ...edge.style,
        stroke: active ? color : '#5b5570',
        strokeWidth: active ? 3 : (edge.style?.strokeWidth || 2),
        opacity: active ? 1 : 0.25,
      },
      markerEnd: {
        ...edge.markerEnd,
        color: active ? (sharedRoute ? SHARED_NODE_ACCENT : (comparisonMode ? color : VALUE_COLORS.middle)) : '#5b5570',
      },
      data: { ...edge.data, highlighted: active, sharedRoute },
    };
  });

  return { nodes: highlightedNodes, edges: highlightedEdges };
}

export default { getPersonRelationships, applyHighlight, displayName };
