function serializeSolution(solution) {
  return JSON.stringify(solution ?? []);
}

export function createPuzzlesRepository(db) {
  const insertPuzzle = db.prepare(
    `INSERT INTO puzzles (
       id, title, fen, solution_json, level, theme, source, creator_user_id,
       group_id, visibility, share_token, generated, kind, mate_in, external_id, rating, signature,
       created_at, updated_at
     ) VALUES (
       @id, @title, @fen, @solutionJson, @level, @theme, @source, @creatorUserId,
       @groupId, @visibility, @shareToken, @generated, @kind, @mateIn, @externalId, @rating, @signature,
       @createdAt, @updatedAt
     )`
  );
  const findById = db.prepare('SELECT * FROM puzzles WHERE id = ?');
  const findByShareToken = db.prepare('SELECT * FROM puzzles WHERE share_token = ?');
  const aggregateAttemptsByPuzzle = db.prepare(
    `SELECT puzzle_id,
            COUNT(*) AS total_attempts,
            SUM(attempts) AS total_moves,
            SUM(CASE WHEN status = 'solved' THEN 1 ELSE 0 END) AS solved,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
            SUM(CASE WHEN status = 'abandoned' THEN 1 ELSE 0 END) AS abandoned,
            SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress
     FROM puzzle_attempts
     WHERE user_id IS NOT NULL
     GROUP BY puzzle_id`
  );
  const listPuzzles = db.prepare(
    `SELECT * FROM puzzles
     WHERE (@level IS NULL OR level = @level)
       AND (@source IS NULL OR source = @source)
       AND (@groupId IS NULL OR group_id = @groupId)
     ORDER BY created_at ASC, id ASC`
  );
  const insertAttempt = db.prepare(
    `INSERT INTO puzzle_attempts (
       puzzle_id, user_id, guest_id, status, attempts, moves_json, created_at, updated_at, completed_at
     ) VALUES (
       @puzzleId, @userId, @guestId, @status, @attempts, @movesJson, @createdAt, @updatedAt, @completedAt
     )`
  );
  const updateAttempt = db.prepare(
    `UPDATE puzzle_attempts SET
       status = @status,
       attempts = @attempts,
       moves_json = @movesJson,
       updated_at = @updatedAt,
       completed_at = @completedAt
     WHERE id = @id`
  );
  const findActiveAttemptForUser = db.prepare(
    `SELECT * FROM puzzle_attempts
     WHERE puzzle_id = @puzzleId AND user_id = @userId AND status = 'in_progress'
     ORDER BY updated_at DESC LIMIT 1`
  );
  const findBestAttemptForUser = db.prepare(
    `SELECT * FROM puzzle_attempts
     WHERE puzzle_id = @puzzleId AND user_id = @userId
     ORDER BY CASE status WHEN 'solved' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
              updated_at DESC
     LIMIT 1`
  );
  const listAttemptsForPuzzle = db.prepare(
    `SELECT * FROM puzzle_attempts WHERE puzzle_id = @puzzleId ORDER BY updated_at DESC`
  );
  const listAttemptsForUser = db.prepare(
    `SELECT * FROM puzzle_attempts WHERE user_id = @userId ORDER BY updated_at DESC`
  );
  const countBuiltinsByLevel = db.prepare(
    `SELECT level, COUNT(*) AS total FROM puzzles WHERE source = 'builtin' GROUP BY level`
  );
  const findByFen = db.prepare('SELECT id FROM puzzles WHERE fen = @fen LIMIT 1');
  const findByExternalId = db.prepare('SELECT * FROM puzzles WHERE external_id = @externalId LIMIT 1');
  const updatePuzzleMetadata = db.prepare(
    `UPDATE puzzles SET kind = @kind, mate_in = @mateIn, theme = COALESCE(@theme, theme), updated_at = @updatedAt
     WHERE id = @id`
  );
  const updatePuzzleContent = db.prepare(
    `UPDATE puzzles SET
       title = @title,
       fen = @fen,
       solution_json = @solutionJson,
       level = @level,
       theme = @theme,
       kind = @kind,
       mate_in = @mateIn,
       updated_at = @updatedAt
     WHERE id = @id`
  );
  const deleteAttemptsByPuzzle = db.prepare('DELETE FROM puzzle_attempts WHERE puzzle_id = @puzzleId');
  const deleteLocalGenerated = db.prepare(
    'DELETE FROM puzzles WHERE generated = 1 AND external_id IS NULL'
  );
  const deleteGeneratedOlderThan = db.prepare(
    `DELETE FROM puzzles
     WHERE id IN (
       SELECT id FROM puzzles
       WHERE generated = 1 AND external_id IS NULL AND level = @level
       ORDER BY created_at ASC, id ASC
       LIMIT @limit
     )`
  );
  const listImported = db.prepare(
    'SELECT * FROM puzzles WHERE external_id IS NOT NULL ORDER BY created_at ASC, id ASC'
  );
  const deleteById = db.prepare('DELETE FROM puzzles WHERE id = @id');
  const countGeneratedByLevel = db.prepare(
    `SELECT level, COUNT(*) AS total FROM puzzles WHERE generated = 1 GROUP BY level`
  );

  function toPuzzleParams(puzzle) {
    return {
      id: puzzle.id,
      title: puzzle.title,
      fen: puzzle.fen,
      solutionJson: serializeSolution(puzzle.solution),
      level: puzzle.level,
      theme: puzzle.theme ?? null,
      source: puzzle.source,
      creatorUserId: puzzle.creatorUserId ?? null,
      groupId: puzzle.groupId ?? null,
      visibility: puzzle.visibility,
      shareToken: puzzle.shareToken ?? null,
      generated: puzzle.generated ? 1 : 0,
      kind: puzzle.kind ?? null,
      mateIn: puzzle.mateIn ?? puzzle.mate_in ?? null,
      externalId: puzzle.externalId ?? puzzle.external_id ?? null,
      rating: puzzle.rating ?? null,
      signature: puzzle.signature ?? null,
      createdAt: puzzle.createdAt,
      updatedAt: puzzle.updatedAt
    };
  }

  function toAttemptParams(attempt) {
    return {
      id: attempt.id,
      status: attempt.status,
      attempts: attempt.attempts ?? 0,
      movesJson: JSON.stringify(attempt.moves ?? []),
      updatedAt: attempt.updatedAt,
      completedAt: attempt.completedAt ?? null
    };
  }

  return {
    insert(puzzle) {
      insertPuzzle.run(toPuzzleParams(puzzle));
      return findById.get(puzzle.id);
    },

    findById(id) {
      return findById.get(id) ?? null;
    },

    findByShareToken(token) {
      return token ? findByShareToken.get(token) ?? null : null;
    },

    list({ level = null, source = null, groupId = null } = {}) {
      return listPuzzles.all({ level, source, groupId });
    },

    insertAttempt(attempt) {
      const result = insertAttempt.run({
        puzzleId: attempt.puzzleId,
        userId: attempt.userId ?? null,
        guestId: attempt.guestId ?? null,
        status: attempt.status,
        attempts: attempt.attempts ?? 0,
        movesJson: JSON.stringify(attempt.moves ?? []),
        createdAt: attempt.createdAt,
        updatedAt: attempt.updatedAt,
        completedAt: attempt.completedAt ?? null
      });
      return db.prepare('SELECT * FROM puzzle_attempts WHERE id = ?').get(Number(result.lastInsertRowid));
    },

    updateAttempt(id, attempt) {
      updateAttempt.run({ id, ...toAttemptParams(attempt) });
      return db.prepare('SELECT * FROM puzzle_attempts WHERE id = ?').get(id);
    },

    findActiveAttemptForUser(puzzleId, userId) {
      return findActiveAttemptForUser.get({ puzzleId, userId }) ?? null;
    },

    findBestAttemptForUser(puzzleId, userId) {
      return findBestAttemptForUser.get({ puzzleId, userId }) ?? null;
    },

    listAttemptsForPuzzle(puzzleId) {
      return listAttemptsForPuzzle.all({ puzzleId });
    },

    listAttemptsForUser(userId) {
      return listAttemptsForUser.all({ userId });
    },

    countBuiltinsByLevel() {
      const counts = {};
      for (const row of countBuiltinsByLevel.all()) counts[row.level] = row.total;
      return counts;
    },

    existsByFen(fen) {
      return Boolean(findByFen.get({ fen }));
    },

    findByExternalId(externalId) {
      return externalId ? findByExternalId.get({ externalId }) ?? null : null;
    },

    listImported() {
      return listImported.all();
    },

    deleteById(id) {
      return deleteById.run({ id }).changes > 0;
    },

    updatePuzzleContent(id, puzzle) {
      return updatePuzzleContent.run({
        id,
        title: puzzle.title,
        fen: puzzle.fen,
        solutionJson: serializeSolution(puzzle.solution),
        level: puzzle.level,
        theme: puzzle.theme ?? null,
        kind: puzzle.kind ?? null,
        mateIn: puzzle.mateIn ?? null,
        updatedAt: puzzle.updatedAt
      }).changes;
    },

    deleteAttemptsForPuzzle(puzzleId) {
      return deleteAttemptsByPuzzle.run({ puzzleId }).changes;
    },

    updateMetadata(id, { kind = null, mateIn = null, theme = null, updatedAt = null } = {}) {
      if (!id) return 0;
      return updatePuzzleMetadata.run({
        id,
        kind: kind ?? null,
        mateIn: mateIn ?? null,
        theme: theme ?? null,
        updatedAt: updatedAt ?? new Date().toISOString()
      }).changes;
    },

    countGeneratedByLevel() {
      const counts = {};
      for (const row of countGeneratedByLevel.all()) counts[row.level] = row.total;
      return counts;
    },

    deleteOldestGenerated(level, limit) {
      if (!level || !Number.isInteger(limit) || limit <= 0) return 0;
      return deleteGeneratedOlderThan.run({ level, limit }).changes;
    },

    deleteLocalGenerated() {
      return deleteLocalGenerated.run().changes;
    },

    aggregateAttemptsByPuzzle() {
      const out = {};
      for (const row of aggregateAttemptsByPuzzle.all()) {
        out[row.puzzle_id] = {
          attempts: row.total_attempts ?? 0,
          moves: row.total_moves ?? 0,
          solved: row.solved ?? 0,
          failed: row.failed ?? 0,
          abandoned: row.abandoned ?? 0,
          inProgress: row.in_progress ?? 0
        };
      }
      return out;
    }
  };
}
