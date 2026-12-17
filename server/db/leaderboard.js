const RANKED_CTE = `
  WITH ranked AS (
    SELECT
      id,
      username AS handle,
      display_name,
      elo,
      created_at,
      ROW_NUMBER() OVER (
        ORDER BY elo DESC, lower(display_name) ASC, id ASC
      ) AS rank
    FROM users
    WHERE is_group_only = 0
      AND COALESCE(leaderboard_hidden, 0) = 0
  ),
  stats AS (
    SELECT
      user_id,
      SUM(won) AS wins,
      SUM(draw) AS draws,
      SUM(lost) AS losses
    FROM (
      SELECT
        white_user_id AS user_id,
        CASE WHEN result = '1-0' THEN 1 ELSE 0 END AS won,
        CASE WHEN result = '1/2-1/2' THEN 1 ELSE 0 END AS draw,
        CASE WHEN result = '0-1' THEN 1 ELSE 0 END AS lost
      FROM games
      WHERE mode = 'ranked'
        AND group_id IS NULL
        AND status = 'finished'
        AND elo_applied = 1
        AND white_user_id IS NOT NULL
      UNION ALL
      SELECT
        black_user_id AS user_id,
        CASE WHEN result = '0-1' THEN 1 ELSE 0 END AS won,
        CASE WHEN result = '1/2-1/2' THEN 1 ELSE 0 END AS draw,
        CASE WHEN result = '1-0' THEN 1 ELSE 0 END AS lost
      FROM games
      WHERE mode = 'ranked'
        AND group_id IS NULL
        AND status = 'finished'
        AND elo_applied = 1
        AND black_user_id IS NOT NULL
    )
    GROUP BY user_id
  )
`;

const PLAYER_COLUMNS = `
  r.id,
  r.rank,
  r.handle,
  r.display_name,
  r.elo,
  r.created_at,
  COALESCE(s.wins, 0) AS wins,
  COALESCE(s.draws, 0) AS draws,
  COALESCE(s.losses, 0) AS losses
`;

function mapPlayer(row) {
  if (!row) return null;
  const wins = row.wins ?? 0;
  const draws = row.draws ?? 0;
  const losses = row.losses ?? 0;
  const games = wins + draws + losses;

  return {
    id: row.id,
    rank: row.rank ?? null,
    handle: row.handle,
    displayName: row.display_name,
    elo: row.elo,
    wins,
    draws,
    losses,
    games,
    winRate: games === 0 ? 0 : Math.round((wins / games) * 100),
    createdAt: row.created_at
  };
}

export function createLeaderboardRepository(db) {
  const listTop = db.prepare(
    `${RANKED_CTE}
     SELECT ${PLAYER_COLUMNS}
     FROM ranked r
     LEFT JOIN stats s ON s.user_id = r.id
     ORDER BY r.rank
     LIMIT @limit`
  );
  const searchPlayers = db.prepare(
    `${RANKED_CTE}
     SELECT ${PLAYER_COLUMNS}
     FROM ranked r
     LEFT JOIN stats s ON s.user_id = r.id
     WHERE instr(lower(r.display_name), @term) > 0
        OR instr(lower(r.handle), @term) > 0
     ORDER BY r.rank
     LIMIT @limit`
  );
  const findPlayer = db.prepare(
    `${RANKED_CTE}
     SELECT ${PLAYER_COLUMNS}
     FROM ranked r
     LEFT JOIN stats s ON s.user_id = r.id
     WHERE r.id = @id`
  );
  const findPlayerProfile = db.prepare(
    `${RANKED_CTE}
     SELECT
       u.id,
       (SELECT ranked.rank FROM ranked WHERE ranked.id = u.id) AS rank,
       u.username AS handle,
       u.display_name,
       u.elo,
       u.created_at,
       COALESCE(s.wins, 0) AS wins,
       COALESCE(s.draws, 0) AS draws,
       COALESCE(s.losses, 0) AS losses
     FROM users u
     LEFT JOIN stats s ON s.user_id = u.id
     WHERE u.id = @id AND u.is_group_only = 0`
  );
  const countSearchPlayers = db.prepare(
    `${RANKED_CTE}
     SELECT COUNT(*) AS total
     FROM ranked r
     WHERE instr(lower(r.display_name), @term) > 0
        OR instr(lower(r.handle), @term) > 0`
  );
  const countUsers = db.prepare(
    'SELECT COUNT(*) AS total FROM users WHERE is_group_only = 0 AND COALESCE(leaderboard_hidden, 0) = 0'
  );
  const recentRanked = db.prepare(
    `SELECT
       g.id,
       g.result,
       g.result_reason,
       g.ended_at,
       g.elo_white_delta,
       g.elo_black_delta,
       g.white_name,
       g.black_name,
       opp.username AS opponent_handle,
       opp.id AS opponent_id,
       CASE WHEN g.white_user_id = @id THEN 'w' ELSE 'b' END AS color
     FROM games g
     LEFT JOIN users opp ON opp.id = CASE
       WHEN g.white_user_id = @id THEN g.black_user_id
       ELSE g.white_user_id
     END
     WHERE g.mode = 'ranked'
       AND g.group_id IS NULL
       AND g.status = 'finished'
       AND g.elo_applied = 1
       AND (g.white_user_id = @id OR g.black_user_id = @id)
     ORDER BY COALESCE(g.ended_at, g.updated_at) DESC, g.id DESC
     LIMIT @limit`
  );

  function mapRecent(row) {
    const color = row.color;
    const isDraw = row.result === '1/2-1/2';
    const isWin = isDraw
      ? false
      : (color === 'w' && row.result === '1-0') ||
        (color === 'b' && row.result === '0-1');

    return {
      id: row.id,
      color,
      outcome: isDraw ? 'draw' : isWin ? 'win' : 'loss',
      result: row.result,
      resultReason: row.result_reason,
      endedAt: row.ended_at,
      eloDelta: color === 'w' ? row.elo_white_delta : row.elo_black_delta,
      opponent: {
        id: row.opponent_id,
        handle: row.opponent_handle,
        name: color === 'w' ? row.black_name : row.white_name
      }
    };
  }

  return {
    top(limit = 100) {
      return listTop.all({ limit }).map(mapPlayer);
    },

    search(term, limit = 50) {
      return searchPlayers
        .all({ term: term.toLowerCase(), limit })
        .map(mapPlayer);
    },

    countSearch(term) {
      return countSearchPlayers.get({ term: term.toLowerCase() }).total;
    },

    forUser(userId) {
      return mapPlayer(findPlayer.get({ id: userId }));
    },

    forProfile(userId) {
      return mapPlayer(findPlayerProfile.get({ id: userId }));
    },

    count() {
      return countUsers.get().total;
    },

    recentRanked(userId, limit = 10) {
      return recentRanked.all({ id: userId, limit }).map(mapRecent);
    }
  };
}