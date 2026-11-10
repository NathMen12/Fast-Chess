function parseMoves(value) {
  try {
    const moves = JSON.parse(value ?? '[]');
    return Array.isArray(moves) ? moves : [];
  } catch {
    return [];
  }
}

function mapGame(row) {
  if (!row) return null;
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    roomCode: row.room_code,
    title: row.title,
    createdByUserId: row.created_by_user_id,
    whiteUserId: row.white_user_id,
    blackUserId: row.black_user_id,
    whiteGuestId: row.white_guest_id,
    blackGuestId: row.black_guest_id,
    whiteName: row.white_name,
    blackName: row.black_name,
    botId: row.bot_id,
    botColor: row.bot_color,
    clockInitialMs: row.clock_initial_ms,
    clockIncrementMs: row.clock_increment_ms,
    whiteMs: row.white_ms,
    blackMs: row.black_ms,
    turn: row.turn,
    fen: row.fen,
    pgn: row.pgn,
    moves: parseMoves(row.moves_json),
    result: row.result,
    resultReason: row.result_reason,
    eloApplied: Boolean(row.elo_applied),
    eloWhiteBefore: row.elo_white_before,
    eloBlackBefore: row.elo_black_before,
    eloWhiteDelta: row.elo_white_delta,
    eloBlackDelta: row.elo_black_delta,
    seedGameId: row.seed_game_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    endedAt: row.ended_at
  };
}

export function createGamesRepository(db) {
  const selectById = db.prepare('SELECT * FROM games WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO games (
       id, mode, status, room_code, title, created_by_user_id,
       white_user_id, black_user_id, white_guest_id, black_guest_id,
       white_name, black_name, bot_id, bot_color,
       clock_initial_ms, clock_increment_ms, white_ms, black_ms,
       turn, fen, pgn, moves_json, result, result_reason, seed_game_id,
       created_at, updated_at, started_at
     ) VALUES (
       @id, @mode, @status, @roomCode, @title, @createdByUserId,
       @whiteUserId, @blackUserId, @whiteGuestId, @blackGuestId,
       @whiteName, @blackName, @botId, @botColor,
       @clockInitialMs, @clockIncrementMs, @whiteMs, @blackMs,
       @turn, @fen, @pgn, @movesJson, @result, @resultReason, @seedGameId,
       @createdAt, @updatedAt, @startedAt
     )`
  );
  const saveState = db.prepare(
    `UPDATE games SET
       status = @status,
       fen = @fen,
       pgn = @pgn,
       moves_json = @movesJson,
       turn = @turn,
       white_ms = @whiteMs,
       black_ms = @blackMs,
       result = @result,
       result_reason = @resultReason,
       updated_at = @updatedAt,
       ended_at = @endedAt
     WHERE id = @id`
  );
  const updateStatus = db.prepare(
    'UPDATE games SET status = @status, updated_at = @updatedAt WHERE id = @id'
  );
  const updateTitle = db.prepare(
    'UPDATE games SET title = @title, updated_at = @updatedAt WHERE id = @id'
  );
  const deleteById = db.prepare('DELETE FROM games WHERE id = ?');
  const listSavedBot = db.prepare(
    `SELECT * FROM games
     WHERE mode = 'bot'
       AND created_by_user_id = ?
       AND status IN ('active', 'paused')
     ORDER BY updated_at DESC`
  );
  const listHistory = db.prepare(
    `SELECT * FROM games
     WHERE (white_user_id = @userId OR black_user_id = @userId)
       AND status IN ('finished', 'aborted')
     ORDER BY COALESCE(ended_at, updated_at) DESC
     LIMIT @limit OFFSET @offset`
  );
  const countHistory = db.prepare(
    `SELECT COUNT(*) AS total FROM games
     WHERE (white_user_id = ? OR black_user_id = ?)
       AND status IN ('finished', 'aborted')`
  );
  const pauseActiveBotGames = db.prepare(
    `UPDATE games
     SET status = 'paused', updated_at = ?
     WHERE mode = 'bot' AND status = 'active'`
  );
  const abortUnfinishedHumanGames = db.prepare(
    `UPDATE games
     SET status = 'aborted', result_reason = 'server_restart', updated_at = ?, ended_at = ?
     WHERE mode <> 'bot' AND status IN ('waiting', 'starting', 'active')`
  );
  const updateUserElo = db.prepare(
    'UPDATE users SET elo = @elo, updated_at = @updatedAt WHERE id = @id'
  );
  const updateGameElo = db.prepare(
    `UPDATE games SET
       elo_applied = 1,
       elo_white_before = @whiteBefore,
       elo_black_before = @blackBefore,
       elo_white_delta = @whiteDelta,
       elo_black_delta = @blackDelta,
       updated_at = @updatedAt
     WHERE id = @gameId`
  );
  const applyEloTransaction = db.transaction((data) => {
    updateUserElo.run({ id: data.whiteUserId, elo: data.whiteAfter, updatedAt: data.updatedAt });
    updateUserElo.run({ id: data.blackUserId, elo: data.blackAfter, updatedAt: data.updatedAt });
    updateGameElo.run(data);
  });

  return {
    create(data) {
      insert.run({
        id: data.id,
        mode: data.mode,
        status: data.status,
        roomCode: data.roomCode ?? null,
        title: data.title ?? null,
        createdByUserId: data.createdByUserId ?? null,
        whiteUserId: data.whiteUserId ?? null,
        blackUserId: data.blackUserId ?? null,
        whiteGuestId: data.whiteGuestId ?? null,
        blackGuestId: data.blackGuestId ?? null,
        whiteName: data.whiteName,
        blackName: data.blackName,
        botId: data.botId ?? null,
        botColor: data.botColor ?? null,
        clockInitialMs: data.clockInitialMs ?? null,
        clockIncrementMs: data.clockIncrementMs ?? 0,
        whiteMs: data.whiteMs ?? null,
        blackMs: data.blackMs ?? null,
        turn: data.turn,
        fen: data.fen,
        pgn: data.pgn,
        movesJson: JSON.stringify(data.moves ?? []),
        result: data.result ?? '*',
        resultReason: data.resultReason ?? null,
        seedGameId: data.seedGameId ?? null,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        startedAt: data.startedAt ?? null
      });
      return mapGame(selectById.get(data.id));
    },

    findById(id) {
      return mapGame(selectById.get(id));
    },

    saveState(id, data) {
      saveState.run({
        id,
        status: data.status,
        fen: data.fen,
        pgn: data.pgn,
        movesJson: JSON.stringify(data.moves ?? []),
        turn: data.turn,
        whiteMs: data.whiteMs ?? null,
        blackMs: data.blackMs ?? null,
        result: data.result ?? '*',
        resultReason: data.resultReason ?? null,
        updatedAt: data.updatedAt,
        endedAt: data.endedAt ?? null
      });
      return mapGame(selectById.get(id));
    },

    setStatus(id, status, updatedAt = new Date().toISOString()) {
      updateStatus.run({ id, status, updatedAt });
      return mapGame(selectById.get(id));
    },

    setTitle(id, title, updatedAt = new Date().toISOString()) {
      updateTitle.run({ id, title, updatedAt });
      return mapGame(selectById.get(id));
    },

    delete(id) {
      return deleteById.run(id).changes > 0;
    },

    listSavedBotGames(userId) {
      return listSavedBot.all(userId).map(mapGame);
    },

    listHistory(userId, { limit = 20, offset = 0 } = {}) {
      return listHistory.all({ userId, limit, offset }).map(mapGame);
    },

    countHistory(userId) {
      return countHistory.get(userId, userId).total;
    },

    pauseActiveBotGames(now = new Date().toISOString()) {
      return pauseActiveBotGames.run(now).changes;
    },

    abortUnfinishedHumanGames(now = new Date().toISOString()) {
      return abortUnfinishedHumanGames.run(now, now).changes;
    },

    applyElo(data) {
      applyEloTransaction(data);
      return mapGame(selectById.get(data.gameId));
    }
  };
}