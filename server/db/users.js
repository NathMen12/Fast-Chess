function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    handle: row.username,
    displayName: row.display_name ?? row.username,
    passwordHash: row.password_hash,
    elo: row.elo,
    sessionVersion: row.session_version ?? 0,
    displayNameChangedAt: row.display_name_changed_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toPublic(user) {
  if (!user) return null;
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.displayName,
    elo: user.elo,
    createdAt: user.createdAt
  };
}

function toSelf(user) {
  if (!user) return null;
  return {
    ...toPublic(user),
    displayNameChangedAt: user.displayNameChangedAt,
    sessionVersion: user.sessionVersion
  };
}

export function createUsersRepository(db) {
  const selectById = db.prepare('SELECT * FROM users WHERE id = ?');
  const selectByHandle = db.prepare('SELECT * FROM users WHERE username = ?');
  const insertUser = db.prepare(
    `INSERT INTO users (
       username, display_name, password_hash, elo, session_version, created_at, updated_at
     ) VALUES (
       @handle, @displayName, @passwordHash, @elo, 0, @createdAt, @updatedAt
     )`
  );
  const updateElo = db.prepare(
    'UPDATE users SET elo = @elo, updated_at = @updatedAt WHERE id = @id'
  );
  const updateDisplayName = db.prepare(
    `UPDATE users SET
       display_name = @displayName,
       display_name_changed_at = @changedAt,
       updated_at = @changedAt
     WHERE id = @id`
  );
  const updatePassword = db.prepare(
    `UPDATE users SET
       password_hash = @passwordHash,
       session_version = session_version + 1,
       updated_at = @updatedAt
     WHERE id = @id`
  );
  const searchUsers = db.prepare(
    `SELECT * FROM users
     WHERE (username LIKE @prefix COLLATE NOCASE
        OR display_name LIKE @prefix COLLATE NOCASE)
       AND id != @excludeId
     ORDER BY display_name COLLATE NOCASE ASC, username ASC
     LIMIT @limit`
  );

  return {
    create({ handle, displayName, passwordHash, elo }) {
      const now = new Date().toISOString();
      const result = insertUser.run({
        handle,
        displayName: displayName ?? handle,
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

    findByHandle(handle) {
      return mapUser(selectByHandle.get(handle));
    },

    setElo(id, elo) {
      updateElo.run({ id, elo, updatedAt: new Date().toISOString() });
      return this.findById(id);
    },

    setDisplayName(id, displayName, changedAt = new Date().toISOString()) {
      updateDisplayName.run({ id, displayName, changedAt });
      return this.findById(id);
    },

    updatePassword(id, passwordHash, updatedAt = new Date().toISOString()) {
      updatePassword.run({ id, passwordHash, updatedAt });
      return this.findById(id);
    },

    search(query, { excludeId = 0, limit = 10 } = {}) {
      const prefix = `${String(query ?? '').trim()}%`;
      return searchUsers
        .all({ prefix, excludeId, limit })
        .map((row) => toPublic(mapUser(row)));
    },

    toPublic,
    toSelf
  };
}