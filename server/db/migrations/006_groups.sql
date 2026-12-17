ALTER TABLE users ADD COLUMN is_group_only INTEGER NOT NULL DEFAULT 0;

CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'knight',
  description TEXT,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  initial_elo INTEGER NOT NULL,
  k_factor INTEGER NOT NULL,
  join_code TEXT NOT NULL UNIQUE,
  icon_mime TEXT,
  icon_data BLOB,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE group_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  group_elo INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  access_code_hash TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(group_id, user_id)
);

CREATE INDEX idx_groups_owner ON groups(owner_user_id, created_at DESC);
CREATE INDEX idx_group_members_group ON group_members(group_id, role);
CREATE INDEX idx_group_members_user ON group_members(user_id, group_id);

ALTER TABLE games ADD COLUMN group_id TEXT REFERENCES groups(id) ON DELETE CASCADE;
ALTER TABLE games ADD COLUMN group_rated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN waiting_expires_at TEXT;

CREATE INDEX idx_games_group ON games(group_id, status, updated_at DESC);