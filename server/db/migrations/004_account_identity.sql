ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN display_name_changed_at TEXT;
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;

UPDATE users SET display_name = username WHERE display_name IS NULL;
UPDATE users SET username = lower(username);

CREATE UNIQUE INDEX idx_users_handle_lower ON users (lower(username));