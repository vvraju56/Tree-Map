'use strict';

/**
 * Idempotent KinMap demo seed (Neon-authoritative).
 *   npm run seed
 * Creates the env-configured main admin, a demo account, the kinship
 * dictionary and one rich sample tree containing the classic Raju / Arun
 * first-cousin example. Re-running updates the same rows instead of
 * duplicating them.
 */

require('dotenv').config();

const bcrypt = require('bcryptjs');
const neon = require('./db/neon');
const repo = require('./repositories/NeonRepository');
const dictionaryController = require('./controllers/dictionaryController');

// Development-only demo identity. Production never creates this account.
const DEMO_EMAIL = process.env.DEMO_EMAIL || 'demo@kinmap.app';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'demo123456';
const TREE_TITLE = 'Raju Family Tree';
const TREE_SEED_KEY = 'demo-raju-tree';

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function displayNameFor(spec) {
  if (spec.isUnknown) return `Unknown ${spec.unknownKind || 'Person'}`;
  const original = spec.originalName || '';
  const nickname = spec.nickname || '';
  if (original && nickname && normalizeText(original) !== normalizeText(nickname)) {
    return `${original} (${nickname})`;
  }
  return original || nickname;
}

const peopleSpecs = [
  { seedKey: 'grandfather', originalName: 'Murugan', nickname: 'Thatha', gender: 'male', birthDate: '1940-04-12', notes: 'Family patriarch — paternal grandfather', position: { x: 500, y: 40 } },
  { seedKey: 'grandmother', originalName: 'Kannamma', nickname: 'Paati', gender: 'female', birthDate: '1945-08-03', notes: 'Family matriarch — paternal grandmother', position: { x: 760, y: 40 } },
  { seedKey: 'father', originalName: 'Ravi', nickname: 'Appa', gender: 'male', birthDate: '1968-02-15', birthOrder: 1, notes: 'Raju’s father', position: { x: 330, y: 240 } },
  { seedKey: 'uncle', originalName: 'Sekar', nickname: 'Chithappa', gender: 'male', birthDate: '1971-06-21', birthOrder: 2, notes: 'Raju’s younger paternal uncle — Arun’s father', position: { x: 930, y: 240 } },
  { seedKey: 'mother', originalName: 'Lakshmi', nickname: 'Amma', gender: 'female', birthDate: '1970-11-09', notes: 'Raju’s mother', position: { x: 540, y: 240 } },
  { seedKey: 'aunt', originalName: 'Meena', nickname: 'Chithi', gender: 'female', birthDate: '1974-01-27', notes: 'Arun’s mother', position: { x: 1140, y: 240 } },
  { seedKey: 'raju', originalName: 'Raju', nickname: 'Raju', gender: 'male', birthDate: '1995-05-10', birthOrder: 1, notes: 'First cousin of Arun (paternal line)', position: { x: 330, y: 460 } },
  { seedKey: 'priya', originalName: 'Priya', nickname: 'Akka', gender: 'female', birthDate: '1998-09-18', birthOrder: 2, notes: 'Raju’s younger sister', position: { x: 560, y: 460 } },
  { seedKey: 'arun', originalName: 'Arun', nickname: 'Thambi', gender: 'male', birthDate: '1996-12-02', birthOrder: 1, notes: 'First cousin of Raju (paternal line)', position: { x: 930, y: 460 } },
  { seedKey: 'divya', originalName: 'Divya', nickname: 'Thangai', gender: 'female', birthDate: '1999-03-30', birthOrder: 2, notes: 'Arun’s younger sister', position: { x: 1140, y: 460 } },
];

// [parentKey, childKey, relationshipType, parentRole, lineage]
const relationshipSpecs = [
  ['grandfather', 'father', 'father', 'father', 'paternal'],
  ['grandmother', 'father', 'mother', 'mother', 'maternal'],
  ['grandfather', 'uncle', 'father', 'father', 'paternal'],
  ['grandmother', 'uncle', 'mother', 'mother', 'maternal'],
  ['father', 'raju', 'father', 'father', 'paternal'],
  ['mother', 'raju', 'mother', 'mother', 'maternal'],
  ['father', 'priya', 'father', 'father', 'paternal'],
  ['mother', 'priya', 'mother', 'mother', 'maternal'],
  ['uncle', 'arun', 'father', 'father', 'paternal'],
  ['aunt', 'arun', 'mother', 'mother', 'maternal'],
  ['uncle', 'divya', 'father', 'father', 'paternal'],
  ['aunt', 'divya', 'mother', 'mother', 'maternal'],
  ['raju', 'priya', 'brother', null, 'paternal'],
  ['arun', 'divya', 'brother', null, 'paternal'],
  ['father', 'mother', 'husband', null, 'paternal'],
  ['uncle', 'aunt', 'husband', null, 'paternal'],
];

function personPatch(spec, treeId, createdBy) {
  return {
    treeId,
    createdBy,
    originalName: spec.originalName || '',
    nickname: spec.nickname || '',
    displayName: displayNameFor(spec),
    gender: spec.gender || null,
    birthDate: spec.birthDate || null,
    birthOrder: spec.birthOrder ?? null,
    isUnknown: Boolean(spec.isUnknown),
    unknownKind: spec.unknownKind || null,
    notes: spec.notes || '',
    photo: null,
    position: spec.position || { x: 0, y: 0 },
    verified: spec.verified !== undefined ? spec.verified : !spec.isUnknown,
    seedKey: spec.seedKey,
  };
}

async function ensureUser({ email, name, password, role, seedKey = null, resetPassword = false }) {
  let user = await repo.findUserByEmail(email);
  const passwordHash = await bcrypt.hash(password, 12);
  if (!user) {
    user = await repo.createUser({ name, email, passwordHash, role, seedKey });
    return { user, created: true };
  }
  const patch = { role, status: 'active' };
  if (resetPassword) patch.password_hash = passwordHash;
  if (seedKey && !user.seedKey) patch.seed_key = seedKey;
  user = await repo.updateUser(user.id, patch);
  return { user, created: false };
}

async function seed() {
  if (process.env.NODE_ENV === 'production' && (!process.env.MAIN_ADMIN_EMAIL || !process.env.MAIN_ADMIN_PASSWORD)) {
    throw new Error('MAIN_ADMIN_EMAIL and MAIN_ADMIN_PASSWORD are required in production');
  }
  if (process.env.NODE_ENV !== 'production') {
    process.env.MAIN_ADMIN_EMAIL = process.env.MAIN_ADMIN_EMAIL || 'admin@kinmap.app';
    process.env.MAIN_ADMIN_PASSWORD = process.env.MAIN_ADMIN_PASSWORD || 'admin123456';
  }

  console.log('🌱 KinMap seed starting…');
  await neon.migrate();

  await ensureUser({
    email: process.env.MAIN_ADMIN_EMAIL,
    name: 'KinMap Main Admin',
    password: process.env.MAIN_ADMIN_PASSWORD,
    role: 'main_admin',
    seedKey: 'main-admin',
  });
  await dictionaryController.ensureSeeded();

  // Demo users and sample trees are development-only. Production seeds only
  // the environment-configured main admin and the reference dictionary.
  if (process.env.NODE_ENV !== 'production' && process.env.SEED_DEMO_DATA !== 'false') {
    const { user: demo } = await ensureUser({
      email: DEMO_EMAIL,
      name: 'Demo User',
      password: DEMO_PASSWORD,
      role: 'user',
      seedKey: 'demo-user',
      resetPassword: true,
    });

    let tree = await repo.findTreeBySeedKey(TREE_SEED_KEY);
    const treeData = {
      title: TREE_TITLE,
      description: 'A four-generation Tamil family tree demonstrating the Raju–Arun cousin relationship.',
      visibility: 'public',
      publicSlug: 'raju-family-tree',
      settings: {
        showBirthDate: true,
        showPhoto: true,
        showContact: false,
        allowDownload: true,
        allowPublicRelationshipSearch: true,
      },
      seedKey: TREE_SEED_KEY,
    };
    if (!tree) {
      tree = await repo.createTree({ ...treeData, ownerId: demo.id });
    } else {
      tree = await repo.updateTree(tree.id, treeData);
    }

    const peopleByKey = new Map();
    for (const spec of peopleSpecs) {
      const patch = personPatch(spec, tree.id, demo.id);
      let person = await repo.findPersonBySeedKey(tree.id, spec.seedKey);
      person = person ? await repo.updatePerson(person.id, patch) : await repo.createPerson(patch);
      peopleByKey.set(spec.seedKey, person);
    }

    for (const [fromKey, toKey, relationshipType, parentRole, lineage] of relationshipSpecs) {
      const personA = peopleByKey.get(fromKey);
      const personB = peopleByKey.get(toKey);
      await repo.createRelationship({
        treeId: tree.id,
        personA: personA.id,
        personB: personB.id,
        relationshipType,
        parentRole: parentRole || null,
        lineage: lineage || null,
        kind: ['husband', 'wife', 'spouse'].includes(relationshipType) ? 'marriage' : 'blood',
        verified: true,
        createdBy: demo.id,
      });
    }

    console.log('\n✅ Development seed complete!');
    console.log(`   Demo login:  ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
    console.log(`   Shared link: /shared/${tree.publicSlug}`);
    console.log(`   People: ${peopleSpecs.length} · Relationships: ${relationshipSpecs.length}`);
  } else {
    console.log('\n✅ Production seed complete (no demo data created).');
  }
  if (process.env.NODE_ENV !== 'production') {
    console.log(`   Admin login: ${process.env.MAIN_ADMIN_EMAIL} / ${process.env.MAIN_ADMIN_PASSWORD}`);
  }
}

seed()
  .catch((error) => {
    console.error('❌ Seed failed:', error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await neon.close().catch(() => {});
  });
