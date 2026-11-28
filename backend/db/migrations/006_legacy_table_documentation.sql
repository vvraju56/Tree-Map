-- Documentation-only migration.
--
-- Two tables from the initial schema are intentionally not part of the
-- authorization path. They are kept for backward compatibility with existing
-- databases, but no API reads or writes them:
--
--   * tree_members describes a person's membership in a tree. Authoritative
--     membership is people.tree_id; user access is tree_permissions (grants).
--   * admin_permissions was superseded by admins.permissions (JSONB) and is
--     never consulted when resolving user.permissions / admin grants.
--
-- Commenting them makes their status explicit without dropping data or
-- changing grant-based access semantics.

COMMENT ON TABLE tree_members IS
  'Legacy person-membership table; not used for authorization. Authoritative membership is people.tree_id and user grants live in tree_permissions.';
COMMENT ON COLUMN tree_members.role_in_tree IS
  'Legacy display label only; never used to authorize a user.';

COMMENT ON TABLE admin_permissions IS
  'Legacy per-admin permission rows; not read by the API. Authoritative admin grants are admins.permissions (JSONB).';
COMMENT ON COLUMN admin_permissions.permission IS
  'Legacy value only; update admins.permissions instead.';
