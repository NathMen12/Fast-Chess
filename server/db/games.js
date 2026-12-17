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
    groupId: row.group_id ?? null,
    groupRated: Boolean(row.group_rated),
    waitingExpiresAt: row.waiting_expires_at ?? null,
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
       group_id, group_rated, waiting_expires_at,
       created_at, updated_at, started_at
     ) VALUES (
       @id, @mode, @status, @roomCode, @title, @createdByUserId,
       @whiteUserId, @blackUserId, @whiteGuestId, @blackGuestId,
       @whiteName, @blackName, @botId, @botColor,
       @clockInitialMs, @clockIncrementMs, @whiteMs, @blackMs,
       @turn, @fen, @pgn, @movesJson, @result, @resultReason, @seedGameId,
       @groupId, @groupRated, @waitingExpiresAt,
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
        ended_at = COALESCE(@endedAt, ended_at)
      WHERE id = @id`
  );
  const updateStatus = db.prepare(
    'UPDATE games SET status = @status, updated_at = @updatedAt WHERE id = @id'
  );
  const updateTitle = db.prepare(
    'UPDATE games SET title = @title, updated_at = @updatedAt WHERE id = @id'
  );
  const insertCursor = db.prepare(
    `INSERT INTO game_cursors (game_id, color, x, y, visible, ply, created_at)
     VALUES (@gameId, @color, @x, @y, @visible, @ply, @createdAt)`
  );
  const listCursors = db.prepare(
    `SELECT color, x, y, visible, ply, created_at
     FROM game_cursors
     WHERE id IN (
       SELECT id FROM game_cursors
       WHERE game_id = @gameId
       ORDER BY id DESC
       LIMIT @limit
     )
     ORDER BY id ASC`
  );
  const roomCodeExists = db.prepare(
    'SELECT 1 AS found FROM games WHERE room_code = @roomCode LIMIT 1'
  );
  const deleteById = db.prepare('DELETE FROM games WHERE id = ?');
  const listSavedBot = db.prepare(
    `SELECT * FROM games
     WHERE mode = 'bot'
       AND group_id IS NULL
       AND created_by_user_id = ?
       AND status IN ('active', 'paused')
     ORDER BY updated_at DESC`
  );
  const listHistory = db.prepare(
    `SELECT * FROM games
     WHERE (white_user_id = @userId OR black_user_id = @userId)
       AND group_id IS NULL
       AND status IN ('finished', 'aborted')
     ORDER BY COALESCE(ended_at, updated_at) DESC
     LIMIT @limit OFFSET @offset`
  );
  const listFinishedForAnalysis = db.prepare(
    `SELECT id, fen, pgn, moves_json, result, result_reason
     FROM games
     WHERE status = 'finished'
       AND result_reason = 'checkmate'
       AND moves_json != '[]'
     ORDER BY COALESCE(ended_at, updated_at) DESC
     LIMIT @limit`
  );
const countHistory = db.prepare(
    `SELECT COUNT(*) AS total FROM games
     WHERE (white_user_id = ? OR black_user_id = ?)
       AND group_id IS NULL
       AND status IN ('finished', 'aborted')`
  );
  const listGroupActive = db.prepare(
    `SELECT * FROM games
     WHERE group_id = @groupId
       AND status IN ('waiting', 'starting', 'active')
     ORDER BY
       (status = 'waiting') DESC,
       updated_at DESC`
  );
  const listGroupWaiting = db.prepare(
    `SELECT * FROM games
     WHERE group_id = @groupId
       AND status = 'waiting'
       AND (waiting_expires_at IS NULL OR waiting_expires_at > @now)
     ORDER BY created_at ASC`
  );
  const listGroupHistory = db.prepare(
    `SELECT * FROM games
     WHERE group_id = @groupId
       AND status IN ('finished', 'aborted')
     ORDER BY COALESCE(ended_at, updated_at) DESC
     LIMIT @limit OFFSET @offset`
  );
  const countGroupHistory = db.prepare(
    `SELECT COUNT(*) AS total FROM games
     WHERE group_id = @groupId
       AND status IN ('finished', 'aborted')`
  );
  const findGroupWaiting = db.prepare(
    `SELECT * FROM games
     WHERE id = @id AND group_id = @groupId AND status = 'waiting'
       AND (waiting_expires_at IS NULL OR waiting_expires_at > @now)`
  );
  const hasWaitingGroupGame = db.prepare(
    `SELECT 1 AS found
     FROM games
     WHERE group_id IS NOT NULL
       AND status = 'waiting'
       AND (waiting_expires_at IS NULL OR waiting_expires_at > @now)
       AND (white_user_id = @userId OR black_user_id = @userId)
     LIMIT 1`
  );
  const listWaitingByGroupCreator = db.prepare(
    `SELECT * FROM games
     WHERE group_id = @groupId
       AND status = 'waiting'
       AND (waiting_expires_at IS NULL OR waiting_expires_at > @now)
       AND created_by_user_id = @userId`
  );
  const setWaitingExpiry = db.prepare(
    'UPDATE games SET waiting_expires_at = @expiresAt, updated_at = @updatedAt WHERE id = @id'
  );
  const joinGroupWaiting = db.prepare(
    `UPDATE games SET
       status = 'active',
       white_user_id = CASE WHEN @joinerColor = 'w' THEN @userId ELSE white_user_id END,
       black_user_id = CASE WHEN @joinerColor = 'b' THEN @userId ELSE black_user_id END,
       white_name = CASE WHEN @joinerColor = 'w' THEN @userName ELSE white_name END,
       black_name = CASE WHEN @joinerColor = 'b' THEN @userName ELSE black_name END,
       started_at = @now,
       waiting_expires_at = NULL,
       updated_at = @now
     WHERE id = @id AND group_id = @groupId AND status = 'waiting'`
  );
  const abortGroupWaiting = db.prepare(
    `UPDATE games SET
       status = 'aborted',
       result_reason = @reason,
       waiting_expires_at = NULL,
       updated_at = @now,
       ended_at = @now
     WHERE id = @id`
  );
  const expireGroupWaiting = db.prepare(
    `UPDATE games
     SET status = 'aborted',
         result_reason = 'waiting_expired',
         waiting_expires_at = NULL,
         updated_at = @now,
         ended_at = @now
     WHERE status = 'waiting'
       AND group_id IS NOT NULL
       AND waiting_expires_at IS NOT NULL
       AND waiting_expires_at <= @now`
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
  const updateGroupMember = db.prepare(
    `UPDATE group_members SET
       group_elo = CASE WHEN @rated THEN @groupElo ELSE group_elo END,
       wins = wins + @wins,
       draws = draws + @draws,
       losses = losses + @losses,
       updated_at = @updatedAt
     WHERE id = @memberId`
  );
  const updateGroupGameResult = db.prepare(
    `UPDATE games SET
       elo_applied = @eloApplied,
       elo_white_before = @whiteBefore,
       elo_black_before = @blackBefore,
       elo_white_delta = @whiteDelta,
       elo_black_delta = @blackDelta,
       updated_at = @updatedAt
     WHERE id = @gameId`
  );
  const recordGroupResultTransaction = db.transaction((data) => {
    if (data.whiteMemberId) {
      updateGroupMember.run({
        memberId: data.whiteMemberId,
        rated: data.rated ? 1 : 0,
        groupElo: data.whiteAfter ?? 0,
        wins: data.whiteOutcome === 'win' ? 1 : 0,
        draws: data.whiteOutcome === 'draw' ? 1 : 0,
        losses: data.whiteOutcome === 'loss' ? 1 : 0,
        updatedAt: data.updatedAt
      });
    }
    if (data.blackMemberId) {
      updateGroupMember.run({
        memberId: data.blackMemberId,
        rated: data.rated ? 1 : 0,
        groupElo: data.blackAfter ?? 0,
        wins: data.blackOutcome === 'win' ? 1 : 0,
        draws: data.blackOutcome === 'draw' ? 1 : 0,
        losses: data.blackOutcome === 'loss' ? 1 : 0,
        updatedAt: data.updatedAt
      });
    }
    updateGroupGameResult.run({
      gameId: data.gameId,
      eloApplied: data.rated ? 1 : 0,
      whiteBefore: data.whiteBefore ?? null,
      blackBefore: data.blackBefore ?? null,
      whiteDelta: data.whiteDelta ?? null,
      blackDelta: data.blackDelta ?? null,
      updatedAt: data.updatedAt
    });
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
        groupId: data.groupId ?? null,
        groupRated: data.groupRated ? 1 : 0,
        waitingExpiresAt: data.waitingExpiresAt ?? null,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        startedAt: data.startedAt ?? null
      });
      return mapGame(selectById.get(data.id));
    },

    findById(id) {
      return mapGame(selectById.get(id));
    },

    roomCodeExists(roomCode) {
      return Boolean(roomCodeExists.get({ roomCode }));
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

    listFinishedForAnalysis(limit = 50) {
      return listFinishedForAnalysis.all({ limit }).map(mapGame);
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
    },

    listGroupActive(groupId) {
      return listGroupActive.all({ groupId }).map(mapGame);
    },

    listGroupWaiting(groupId, now = new Date().toISOString()) {
      return listGroupWaiting.all({ groupId, now }).map(mapGame);
    },

    listGroupHistory(groupId, { limit = 20, offset = 0 } = {}) {
      return listGroupHistory.all({ groupId, limit, offset }).map(mapGame);
    },

    countGroupHistory(groupId) {
      return countGroupHistory.get({ groupId }).total;
    },

    findGroupWaiting(id, groupId, now = new Date().toISOString()) {
      return mapGame(findGroupWaiting.get({ id, groupId, now }));
    },

    hasWaitingGroupGame(userId, now = new Date().toISOString()) {
      return Boolean(hasWaitingGroupGame.get({ userId, now }));
    },

    listWaitingByGroupCreator(groupId, userId, now = new Date().toISOString()) {
      return listWaitingByGroupCreator.all({ groupId, userId, now }).map(mapGame);
    },

    setWaitingExpiry(id, expiresAt, updatedAt = new Date().toISOString()) {
      setWaitingExpiry.run({ id, expiresAt, updatedAt });
      return mapGame(selectById.get(id));
    },

    joinGroupWaiting(id, groupId, { joinerColor, userId, userName, now }) {
      const result = joinGroupWaiting.run({ id, groupId, joinerColor, userId, userName, now });
      if (result.changes === 0) return null;
      return mapGame(selectById.get(id));
    },

    abortGroupWaiting(id, reason, now = new Date().toISOString()) {
      return abortGroupWaiting.run({ id, reason, now }).changes;
    },

    expireGroupWaiting(now = new Date().toISOString()) {
      return expireGroupWaiting.run({ now }).changes;
    },

    recordGroupResult(data) {
      recordGroupResultTransaction(data);
      return mapGame(selectById.get(data.gameId));
    },

    addCursor({ gameId, color, x, y, visible = true, ply = 0, createdAt }) {
      insertCursor.run({
        gameId,
        color,
        x,
        y,
        visible: visible ? 1 : 0,
        ply,
        createdAt
      });
    },

    addCursors(cursors) {
      const insertMany = db.transaction((items) => {
        for (const item of items) {
          insertCursor.run({
            gameId: item.gameId,
            color: item.color,
            x: item.x,
            y: item.y,
            visible: item.visible ? 1 : 0,
            ply: item.ply,
            createdAt: item.createdAt
          });
        }
      });
      insertMany(cursors);
    },

    listCursors(gameId, limit = 6000) {
      return listCursors.all({ gameId, limit });
    }
  };
}