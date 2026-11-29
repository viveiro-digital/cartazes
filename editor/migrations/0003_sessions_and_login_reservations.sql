CREATE TABLE editor_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX editor_sessions_expiry ON editor_sessions(expires_at);

ALTER TABLE login_attempts ADD COLUMN generation TEXT NOT NULL DEFAULT '';
ALTER TABLE login_attempts ADD COLUMN reset_through INTEGER NOT NULL DEFAULT 0;
