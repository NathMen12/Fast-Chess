ALTER TABLE puzzles ADD COLUMN generated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE puzzles ADD COLUMN kind TEXT;
ALTER TABLE puzzles ADD COLUMN mate_in INTEGER;
ALTER TABLE puzzles ADD COLUMN external_id TEXT;
ALTER TABLE puzzles ADD COLUMN rating INTEGER;
ALTER TABLE puzzles ADD COLUMN signature TEXT;

CREATE UNIQUE INDEX idx_puzzles_external_id ON puzzles(external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_puzzles_generated_level_created ON puzzles(generated, level, created_at ASC, id ASC);
CREATE INDEX idx_puzzles_kind_level ON puzzles(kind, level);
