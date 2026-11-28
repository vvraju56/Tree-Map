'use strict';

const repo = require('../repositories/NeonRepository');
const {
  assertTreePermissionAsync, assertTreeAccessAsync, idOf,
} = require('../utils/access');
const { writeAudit } = require('../middleware/auth');
const { emitTreeChanged } = require('../services/realtime');
const { badRequest, notFound } = require('../utils/errors');

async function loadSource(req) {
  const tree = await repo.getTree(req.params.id);
  if (!tree) throw notFound('Tree not found');
  await assertTreePermissionAsync(req.user, tree, 'tree.publish');
  return tree;
}

exports.list = async (req, res) => {
  const tree = await repo.getTree(req.params.id);
  if (!tree) throw notFound('Tree not found');
  await assertTreePermissionAsync(req.user, tree, 'tree.view');
  const links = await repo.listTreeLinks(idOf(tree));
  res.json({ success: true, links });
};

exports.create = async (req, res) => {
  const tree = await loadSource(req);
  const targetId = idOf(req.body.treeId || req.body.linkedTreeId);
  if (!targetId) throw badRequest('treeId is required');
  if (targetId === idOf(tree)) throw badRequest('A tree cannot be linked to itself');

  const target = await repo.getTree(targetId);
  if (!target) throw notFound('Linked tree not found');
  // Linking is only permitted to trees the caller can already read.
  await assertTreeAccessAsync(req.user, target);

  if (await repo.hasTreeLink(idOf(tree), targetId)) {
    const existing = (await repo.listTreeLinks(idOf(tree))).find((link) => link.treeId === targetId);
    return res.json({
      success: true,
      link: existing || { treeId: targetId },
      alreadyLinked: true,
      message: 'Trees are already linked',
    });
  }

  const link = await repo.createTreeLink({
    treeA: idOf(tree), treeB: targetId, createdBy: idOf(req.user),
  });
  await writeAudit(idOf(req.user), 'tree.linked', {
    treeId: idOf(tree), ip: req.ip,
    details: { linkedTreeId: targetId },
  });
  emitTreeChanged(idOf(tree), 'tree.linked', { linkedTreeId: targetId }, { actorId: idOf(req.user) });
  emitTreeChanged(targetId, 'tree.linked', { linkedTreeId: idOf(tree) }, { actorId: idOf(req.user) });
  return res.status(201).json({ success: true, link });
};

exports.remove = async (req, res) => {
  const tree = await loadSource(req);
  const targetId = idOf(req.params.linkedTreeId || req.body.treeId);
  if (!targetId) throw badRequest('linkedTreeId is required');

  const target = await repo.getTree(targetId);
  if (!target) throw notFound('Linked tree not found');
  // Unlinking must not reveal a tree the caller cannot read.
  await assertTreeAccessAsync(req.user, target);
  if (!(await repo.hasTreeLink(idOf(tree), targetId))) throw notFound('Tree link not found');

  const result = await repo.deleteTreeLink(idOf(tree), targetId);
  if (!result?.deleted) throw notFound('Tree link not found');
  await writeAudit(idOf(req.user), 'tree.unlinked', {
    treeId: idOf(tree), ip: req.ip,
    details: { linkedTreeId: targetId },
  });
  emitTreeChanged(idOf(tree), 'tree.unlinked', { linkedTreeId: targetId }, { actorId: idOf(req.user) });
  emitTreeChanged(targetId, 'tree.unlinked', { linkedTreeId: idOf(tree) }, { actorId: idOf(req.user) });
  res.json({ success: true, message: 'Tree link removed' });
};
