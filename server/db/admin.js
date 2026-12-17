const ADMIN_COLUMNS = `
  id,
  username,
  display_name,
  elo,
  is_admin,
  status,
  suspended_at,
  suspended_reason,
  created_at
`;

const FILTERS = `
  WHERE is_group_only = 0
    AND (@status = 'all' OR status = @status)
    AND (
      @role = 'all'
      OR (@role = 'admin' AND is_admin = 1)
      OR (@role = 'user' AND is_admin = 0)
    )
    AND (
      @term = ''
      OR instr(lower(display_name), @term) > 0
      OR instr(lower(username), @term) > 0
    )
`;

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    handle: row.username,
    displayName: row.display_name,
    elo: row.elo,
    isAdmin: Boolean(row.is_admin),
    status: row.status,
    suspendedAt: row.suspended_at,
    suspendedReason: row.suspended_reason,
    createdAt: row.created_at,
    games: row.games,
    rankedGames: row.ranked_games
  };
}

export function createAdminRepository(db) {
  const listUsers = db.prepare(
    `SELECT ${ADMIN_COLUMNS}
     FROM users
     ${FILTERS}
     ORDER BY
       (status = 'active') DESC,
       is_admin DESC,
       elo DESC,
       lower(display_name) ASC,
       id ASC
     LIMIT @limit OFFSET @offset`
  );

  const countUsers = db.prepare(
    `SELECT COUNT(*) AS total
     FROM users
     ${FILTERS}`
  );

  const findUser = db.prepare(
    `SELECT
       ${ADMIN_COLUMNS},
       (
         SELECT COUNT(*)
         FROM games
         WHERE (white_user_id = @id OR black_user_id = @id)
           AND status IN ('finished', 'aborted')
       ) AS games,
       (
         SELECT COUNT(*)
         FROM games
         WHERE mode = 'ranked'
           AND status = 'finished'
           AND elo_applied = 1
           AND (white_user_id = @id OR black_user_id = @id)
       ) AS ranked_games
     FROM users
     WHERE id = @id`
  );

  const stats = db.prepare(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE is_group_only = 0) AS users,
       (SELECT COUNT(*) FROM users WHERE is_group_only = 0 AND status = 'active') AS active,
       (SELECT COUNT(*) FROM users WHERE is_group_only = 0 AND status = 'suspended') AS suspended,
       (
         SELECT COUNT(*) FROM users
         WHERE is_group_only = 0 AND is_admin = 1 AND status = 'active'
       ) AS admins,
       (
         SELECT COUNT(*) FROM games
         WHERE status = 'finished'
       ) AS finishedGames,
       (
         SELECT COUNT(*) FROM games
         WHERE mode = 'ranked'
           AND status = 'finished'
           AND elo_applied = 1
       ) AS rankedGames`
  );

  function normalizeFilters({ query = '', status = 'all', role = 'all' } = {}) {
    return {
      term: String(query ?? '').trim().toLowerCase().slice(0, 30),
      status: ['active', 'suspended'].includes(status) ? status : 'all',
      role: ['admin', 'user'].includes(role) ? role : 'all'
    };
  }

  return {
    list({ query, status, role, limit = 25, offset = 0 } = {}) {
      const filters = normalizeFilters({ query, status, role });
      return listUsers.all({ ...filters, limit, offset }).map(mapUser);
    },

    count({ query, status, role } = {}) {
      const filters = normalizeFilters({ query, status, role });
      return countUsers.get(filters).total;
    },

    findById(id) {
      return mapUser(findUser.get({ id }));
    },

    stats() {
      return stats.get();
    }
  };
}