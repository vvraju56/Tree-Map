'use strict';

const repo = require('../repositories/NeonRepository');
const { buildBackup, streamPdf, renderPng, safeFileName } = require('../utils/exporter');
const { assertTreePermissionAsync, idOf } = require('../utils/access');
const { audit, writeAudit } = require('../middleware/auth');
const { notFound } = require('../utils/errors');

async function loadTreeForExport(req) {
  const tree = await repo.getTree(req.params.id);
  await assertTreePermissionAsync(req.user, tree, 'tree.download');
  if (!tree) throw notFound('Tree not found');
  const treeId = idOf(tree);
  const [people, relationships] = await Promise.all([
    repo.listPeople(treeId),
    repo.listRelationships(treeId),
  ]);
  return { tree, people, relationships };
}

/** GET /api/trees/:id/export?format=json|kinmap */
exports.downloadTree = async (req, res) => {
  const { tree, people, relationships } = await loadTreeForExport(req);
  const payload = buildBackup(tree, people, relationships, req.user);
  const format = String(req.query.format || 'json').toLowerCase() === 'kinmap' ? 'kinmap' : 'json';
  const filename = `${safeFileName(tree.title)}.${format}`;
  const treeId = idOf(tree);
  const userId = idOf(req.user);

  await writeAudit(userId, 'tree.downloaded', {
    treeId, ip: req.ip, details: { format },
  });
  await repo.appendExportHistory({ userId, treeId, format });

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/json').send(JSON.stringify(payload, null, 2));
};

exports.downloadPdf = async (req, res) => {
  const { tree, people, relationships } = await loadTreeForExport(req);
  const treeId = idOf(tree);
  const userId = idOf(req.user);
  await writeAudit(userId, 'tree.downloaded', {
    treeId, ip: req.ip, details: { format: 'pdf' },
  });
  await repo.appendExportHistory({ userId, treeId, format: 'pdf' });
  streamPdf(res, tree, people, relationships, req.user);
};

exports.downloadPng = async (req, res) => {
  const { tree, people, relationships } = await loadTreeForExport(req);
  const treeId = idOf(tree);
  const userId = idOf(req.user);
  await writeAudit(userId, 'tree.downloaded', {
    treeId, ip: req.ip, details: { format: 'png' },
  });
  await repo.appendExportHistory({ userId, treeId, format: 'png' });

  const image = await renderPng(tree, people, relationships);
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Disposition', `attachment; filename="${safeFileName(tree.title)}.png"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(image);
};
