CREATE TABLE game_cursors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  color TEXT NOT NULL CHECK (color IN ('w', 'b')),
  x REAL NOT NULL,
  y REAL NOT NULL,
  visible INTEGER NOT NULL DEFAULT 1,
  ply INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_game_cursors_game ON game_cursors(game_id, ply, id);
CREATE INDEX idx_game_cursors_game_color ON game_cursors(game_id, color, ply);