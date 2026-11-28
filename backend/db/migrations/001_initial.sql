-- KinMap authoritative schema (Neon PostgreSQL / any PostgreSQL 14+).
-- Applied in filename order by db/neon.js. Safe to re-run.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  firebase_uid TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('main_admin', 'admin', 'user')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

CREATE TABLE IF NOT EXISTS user_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  avatar_url TEXT,
  language_preference TEXT NOT NULL DEFAULT 'all' CHECK (language_preference IN ('all', 'english', 'tamil', 'tanglish')),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  contact JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS family_trees (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'unlisted', 'private')),
  public_slug TEXT UNIQUE,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_tree_id TEXT,
  imported_from JSONB,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trees_owner ON family_trees (owner_id);
CREATE INDEX IF NOT EXISTS idx_trees_slug ON family_trees (public_slug);

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL DEFAULT '',
  nickname TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL,
  gender TEXT CHECK (gender IS NULL OR gender IN ('male', 'female', 'other')),
  birth_date TEXT,
  birth_order INTEGER,
  instagram_username TEXT,
  photo_url TEXT,
  notes TEXT NOT NULL DEFAULT '',
  contact JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_unknown BOOLEAN NOT NULL DEFAULT false,
  unknown_kind TEXT,
  position JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_people_tree ON people (tree_id);
CREATE INDEX IF NOT EXISTS idx_people_search ON people (tree_id, lower(display_name));
CREATE INDEX IF NOT EXISTS idx_people_instagram ON people (lower(instagram_username)) WHERE instagram_username IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_people_unknown ON people (tree_id, is_unknown);

CREATE TABLE IF NOT EXISTS relationships (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  person_a TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  person_b TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL,
  parent_role TEXT,
  lineage TEXT CHECK (lineage IS NULL OR lineage IN ('paternal', 'maternal', 'other')),
  kind TEXT NOT NULL DEFAULT 'blood',
  verified BOOLEAN NOT NULL DEFAULT true,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_relationship UNIQUE (tree_id, person_a, person_b, relationship_type, parent_role)
);
CREATE INDEX IF NOT EXISTS idx_rel_tree ON relationships (tree_id);
CREATE INDEX IF NOT EXISTS idx_rel_a ON relationships (person_a);
CREATE INDEX IF NOT EXISTS idx_rel_b ON relationships (person_b);

CREATE TABLE IF NOT EXISTS tree_members (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  role_in_tree TEXT NOT NULL DEFAULT 'member',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tree_id, person_id)
);

CREATE TABLE IF NOT EXISTS tree_permissions (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tree_id, user_id, permission)
);

CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_permissions (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (admin_id, permission)
);

CREATE TABLE IF NOT EXISTS public_shares (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL UNIQUE REFERENCES family_trees(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  visibility TEXT NOT NULL DEFAULT 'unlisted' CHECK (visibility IN ('public', 'unlisted', 'private')),
  allow_download BOOLEAN NOT NULL DEFAULT false,
  show_photo BOOLEAN NOT NULL DEFAULT true,
  show_contact BOOLEAN NOT NULL DEFAULT false,
  expires_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  tree_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_tree ON activity_logs (tree_id);

CREATE TABLE IF NOT EXISTS import_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  source_tree_id TEXT,
  filename TEXT NOT NULL DEFAULT '',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS export_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  format TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS relationship_calculation_history (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  person_a TEXT NOT NULL,
  person_b TEXT NOT NULL,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_calc_tree ON relationship_calculation_history (tree_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON sync_outbox (status, next_attempt_at);

CREATE TABLE IF NOT EXISTS sync_status (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL CHECK (target IN ('mongo', 'turso')),
  event_id TEXT NOT NULL REFERENCES sync_outbox(id) ON DELETE CASCADE,
  aggregate_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied', 'skipped', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  applied_version INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (target, event_id)
);
CREATE INDEX IF NOT EXISTS idx_sync_status_aggregate ON sync_status (target, aggregate_id);

CREATE TABLE IF NOT EXISTS language_terms (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  english TEXT NOT NULL,
  tamil TEXT NOT NULL,
  tanglish TEXT NOT NULL,
  alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
  region TEXT NOT NULL DEFAULT '',
  gender_requirement TEXT NOT NULL DEFAULT '',
  age_requirement TEXT NOT NULL DEFAULT '',
  approved BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_language_terms_approved ON language_terms (approved, key);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotent seed markers. They are application metadata only and are never
-- used as authoritative relationship data.
ALTER TABLE users ADD COLUMN IF NOT EXISTS seed_key TEXT;
ALTER TABLE family_trees ADD COLUMN IF NOT EXISTS seed_key TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS seed_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_seed_key ON users (seed_key) WHERE seed_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_trees_seed_key ON family_trees (seed_key) WHERE seed_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_people_seed_key ON people (tree_id, seed_key) WHERE seed_key IS NOT NULL;
