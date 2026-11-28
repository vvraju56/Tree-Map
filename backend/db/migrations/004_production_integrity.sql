-- Production integrity fixes. Safe to re-run.

-- PostgreSQL treats NULLs as distinct in a UNIQUE constraint, so non-parent
-- edges (marriage, sibling, cousin) could be duplicated. Replace the old
-- constraint with a null-safe unique expression index.
ALTER TABLE relationships DROP CONSTRAINT IF EXISTS uq_relationship;
DELETE FROM relationships a
 USING relationships b
 WHERE a.id > b.id
   AND a.tree_id = b.tree_id
   AND a.person_a = b.person_a
   AND a.person_b = b.person_b
   AND a.relationship_type = b.relationship_type
   AND COALESCE(a.parent_role, '') = COALESCE(b.parent_role, '');
CREATE UNIQUE INDEX IF NOT EXISTS uq_relationship_nullsafe
  ON relationships (tree_id, person_a, person_b, relationship_type, COALESCE(parent_role, ''));

-- Dictionary approvals must be attributable.
ALTER TABLE language_terms ADD COLUMN IF NOT EXISTS reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL;

-- Case-insensitive dictionary keys are enforced in the repository; enforce in SQL too.
CREATE UNIQUE INDEX IF NOT EXISTS uq_language_terms_key_lower ON language_terms (lower(key));

-- Persisted admin announcements and honest delivery bookkeeping.
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience JSONB NOT NULL DEFAULT '{}'::jsonb,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements (created_at DESC);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('sent', 'skipped', 'failed')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user ON notification_deliveries (user_id, created_at DESC);

-- On-demand restore-point registry. Turso still holds the derived archive rows;
-- this table records exactly what was requested and what was actually written.
CREATE TABLE IF NOT EXISTS backup_jobs (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  archive_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_backup_jobs_tree ON backup_jobs (tree_id, created_at DESC);
