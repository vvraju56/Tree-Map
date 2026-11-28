import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugify(value = 'kinmap-tree') {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'kinmap-tree';
}

export function buildKinmapPayload(tree = {}, people = [], relationships = [], layout = {}) {
  const generatedLayout = Object.fromEntries(people.map((p) => [p.id, p.position || layout?.[p.id] || { x: 0, y: 0 }]));
  return {
    format: 'kinmap',
    schemaVersion: 1,
    exportDate: new Date().toISOString(),
    tree: {
      title: tree.title || 'Untitled Tree',
      description: tree.description || '',
      visibility: tree.visibility || 'private',
      settings: tree.settings || {},
      sourceTreeId: tree.sourceTreeId || null,
      importedFrom: tree.importedFrom || null,
    },
    people,
    relationships,
    layout: generatedLayout,
    metadata: {
      exportedBy: tree.owner?.name || tree.ownerName || 'KinMap user',
      generatedBy: 'KinMap',
      peopleCount: people.length,
      relationshipCount: relationships.length,
    },
  };
}

export function downloadJson(data, filename = 'kinmap-tree.json') {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  downloadBlob(blob, filename);
}

export async function exportElementAsPNG(element, filename = 'kinmap-tree.png') {
  if (!element) throw new Error('Nothing to export');
  const canvas = await html2canvas(element, {
    backgroundColor: '#0a0a14',
    scale: Math.min(window.devicePixelRatio || 1, 2),
    useCORS: true,
    logging: false,
  });
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('The browser could not create the PNG file'))), 'image/png');
  });
  downloadBlob(blob, filename);
  return canvas;
}

export async function exportElementAsPDF(element, filename = 'kinmap-tree.pdf') {
  if (!element) throw new Error('Nothing to export');
  const canvas = await html2canvas(element, {
    backgroundColor: '#0a0a14',
    scale: Math.min(window.devicePixelRatio || 1, 2),
    useCORS: true,
    logging: false,
  });
  const image = canvas.toDataURL('image/png');
  const pdf = new jsPDF({
    orientation: canvas.width >= canvas.height ? 'landscape' : 'portrait',
    unit: 'px',
    format: [canvas.width, canvas.height],
  });
  pdf.addImage(image, 'PNG', 0, 0, canvas.width, canvas.height);
  pdf.save(filename);
  return pdf;
}

/** Downloads a server-generated export (json / kinmap / pdf) using the auth token. */
export async function downloadServerExport(url, filename) {
  const raw = localStorage.getItem('kinmap-auth');
  let token = null;
  try { token = JSON.parse(raw || '{}')?.state?.token || null; } catch { /* no token */ }
  const response = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new Error(`Export failed (${response.status})`);
  const blob = await response.blob();
  downloadBlob(blob, filename || url.split('/').pop() || 'kinmap-export');
}

export default {
  downloadBlob,
  buildKinmapPayload,
  exportElementAsPNG,
  exportElementAsPDF,
  downloadServerExport,
};
