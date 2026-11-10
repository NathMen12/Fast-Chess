function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    elo: row.elo,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toPublic(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    elo: user.elo,
    createdAt: user.createdAt
  };
}

export function createUsersRepository(db) {
  const selectById = db.prepare('SELECT * FROM users WHERE id = ?');
  const selectByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
  const insertUser = db.prepare(
    `INSERT INTO users (username, password_hash, elo, created_at, updated_at)
     VALUES (@username, @passwordHash, @elo, @createdAt, @updatedAt)`
  );
  const updateElo = db.prepare(
    'UPDATE users SET elo = @elo, updated_at = @updatedAt WHERE id = @id'
  );
  const searchUsers = db.prepare(
    `SELECT * FROM users
     WHERE username LIKE @prefix COLLATE NOCASE
       AND id != @excludeId
     ORDER BY username COLLATE NOCASE ASC
     LIMIT @limit`
  );

  return {
    create({ username, passwordHash, elo }) {
      const now = new Date().toISOString();
      const result = insertUser.run({
        username,
        passwordHash,
        elo,
        createdAt: now,
        updatedAt: now
      });
      return mapUser(selectById.get(Number(result.lastInsertRowid)));
    },

    findById(id) {
      return mapUser(selectById.get(id));
    },

    findByUsername(username) {
      return mapUser(selectByUsername.get(username));
    },

    setElo(id, elo) {
      updateElo.run({ id, elo, updatedAt: new Date().toISOString() });
      return this.findById(id);
    },

    search(query, { excludeId = 0, limit = 10 } = {}) {
      const prefix = `${String(query ?? '').trim()}%`;
      return searchUsers
        .all({ prefix, excludeId, limit })
        .map((row) => toPublic(mapUser(row)));
    },

    toPublic
  };
}