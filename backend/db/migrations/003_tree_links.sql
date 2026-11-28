-- Explicit, permissioned links between family trees.
-- Cross-tree relationship discovery is only allowed when such a link exists.
-- Neon remains authoritative; links are never projected as family data.

CREATE TABLE IF NOT EXISTS tree_links (
  id TEXT PRIMARY KEY,
  tree_a TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  tree_b TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  pair_key TEXT NOT NULL UNIQUE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (tree_a <> tree_b)
);

CREATE INDEX IF NOT EXISTS idx_tree_links_a ON tree_links (tree_a);
CREATE INDEX IF NOT EXISTS idx_tree_links_b ON tree_links (tree_b);
