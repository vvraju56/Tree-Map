-- Track issued JWT IDs so a credential change can revoke every other session.
-- Only a SHA-256 hash of the random jti is stored; the signed token itself is
-- never persisted. Rows are removed by the bounded Neon-only cleanup sweep
-- after the token's natural expiry.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_active
  ON auth_sessions (user_id, expires_at)
  WHERE revoked_at IS NULL;
