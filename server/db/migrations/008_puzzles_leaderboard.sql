ALTER TABLE users ADD COLUMN leaderboard_hidden INTEGER NOT NULL DEFAULT 0;

CREATE TABLE puzzles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  fen TEXT NOT NULL,
  solution_json TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('very_easy', 'easy', 'medium', 'hard', 'expert')),
  theme TEXT,
  source TEXT NOT NULL CHECK (source IN ('builtin', 'user')),
  creator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'group')),
  share_token TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_puzzles_builtin ON puzzles(source, level, created_at DESC);
CREATE INDEX idx_puzzles_public ON puzzles(visibility, level, created_at DESC);
CREATE INDEX idx_puzzles_creator ON puzzles(creator_user_id, created_at DESC);
CREATE INDEX idx_puzzles_group ON puzzles(group_id, created_at DESC);
CREATE INDEX idx_puzzles_token ON puzzles(share_token);

CREATE TABLE puzzle_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  puzzle_id TEXT NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  guest_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'solved', 'failed', 'abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0,
  moves_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX idx_puzzle_attempts_puzzle ON puzzle_attempts(puzzle_id, status, updated_at DESC);
CREATE INDEX idx_puzzle_attempts_user ON puzzle_attempts(user_id, puzzle_id, updated_at DESC);
CREATE UNIQUE INDEX idx_puzzle_attempts_active_user
  ON puzzle_attempts(puzzle_id, user_id)
  WHERE status = 'in_progress' AND user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_puzzle_attempts_solved_user
  ON puzzle_attempts(puzzle_id, user_id)
  WHERE status = 'solved' AND user_id IS NOT NULL;
