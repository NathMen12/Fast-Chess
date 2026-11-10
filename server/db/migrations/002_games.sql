CREATE TABLE games (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('bot', 'training', 'ranked', 'custom')),
  status TEXT NOT NULL CHECK (
    status IN ('waiting', 'starting', 'active', 'paused', 'finished', 'aborted')
  ),
  room_code TEXT UNIQUE,
  title TEXT,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  white_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  black_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  white_guest_id TEXT,
  black_guest_id TEXT,
  white_name TEXT NOT NULL,
  black_name TEXT NOT NULL,
  bot_id TEXT,
  bot_color TEXT CHECK (bot_color IN ('w', 'b') OR bot_color IS NULL),
  clock_initial_ms INTEGER,
  clock_increment_ms INTEGER NOT NULL DEFAULT 0,
  white_ms INTEGER,
  black_ms INTEGER,
  turn TEXT NOT NULL CHECK (turn IN ('w', 'b')),
  fen TEXT NOT NULL,
  pgn TEXT NOT NULL,
  moves_json TEXT NOT NULL DEFAULT '[]',
  result TEXT NOT NULL DEFAULT '*',
  result_reason TEXT,
  elo_applied INTEGER NOT NULL DEFAULT 0,
  elo_white_before INTEGER,
  elo_black_before INTEGER,
  elo_white_delta INTEGER,
  elo_black_delta INTEGER,
  seed_game_id TEXT REFERENCES games(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);

CREATE INDEX idx_games_white_user ON games (white_user_id, updated_at DESC);
CREATE INDEX idx_games_black_user ON games (black_user_id, updated_at DESC);
CREATE INDEX idx_games_saved_bot ON games (created_by_user_id, mode, status, updated_at DESC);
CREATE INDEX idx_games_history ON games (status, ended_at DESC);