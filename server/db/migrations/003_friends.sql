CREATE TABLE friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at TEXT NOT NULL,
  responded_at TEXT,
  UNIQUE (from_user_id, to_user_id)
);

CREATE INDEX idx_friend_requests_to ON friend_requests (to_user_id, status, created_at DESC);
CREATE INDEX idx_friend_requests_from ON friend_requests (from_user_id, status, created_at DESC);