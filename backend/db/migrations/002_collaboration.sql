-- Shared collaboration: tokenized invites and explicit tree-scoped grants.
-- Neon remains authoritative; these rows are never projected as family data.

CREATE TABLE IF NOT EXISTS tree_invitations (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'editor', 'co-owner')),
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  invited_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  message TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tree_invitations_pending
  ON tree_invitations (tree_id, lower(email)) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_tree_invitations_tree ON tree_invitations (tree_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tree_invitations_token ON tree_invitations (token_hash);

ALTER TABLE tree_permissions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS idx_tree_permissions_user ON tree_permissions (user_id, tree_id);
