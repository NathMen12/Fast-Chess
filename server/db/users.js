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
    isAdmin: Boolean(row.is_admin),
    isGroupOnly: Boolean(row.is_group_only),
    leaderboardHidden: Boolean(row.leaderboard_hidden ?? 0),
    status: row.status ?? 'active',
    suspendedAt: row.suspended_at ?? null,
    suspendedReason: row.suspended_reason ?? null,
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
    isAdmin: user.isAdmin,
    isGroupOnly: user.isGroupOnly,
    createdAt: user.createdAt
  };
}

function toSelf(user) {
  if (!user) return null;
  return {
    ...toPublic(user),
    leaderboardHidden: user.leaderboardHidden ?? false,
    displayNameChangedAt: user.displayNameChangedAt,
    sessionVersion: user.sessionVersion,
    status: user.status,
    suspendedAt: user.suspendedAt,
    suspendedReason: user.suspendedReason
  };
}

export function createUsersRepository(db) {
  const selectById = db.prepare('SELECT * FROM users WHERE id = ?');
  const selectByHandle = db.prepare('SELECT * FROM users WHERE username = ?');
  const insertUser = db.prepare(
    `INSERT INTO users (
       username, display_name, password_hash, elo, is_admin, is_group_only, session_version, created_at, updated_at
     ) VALUES (
       @handle, @displayName, @passwordHash, @elo, @isAdmin, @isGroupOnly, 0, @createdAt, @updatedAt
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
  const updateAdmin = db.prepare(
    'UPDATE users SET is_admin = @isAdmin, updated_at = @updatedAt WHERE id = @id'
  );
  const updateStatus = db.prepare(
    `UPDATE users SET
       status = @status,
       suspended_at = @suspendedAt,
       suspended_reason = @suspendedReason,
       session_version = session_version + 1,
       updated_at = @updatedAt
     WHERE id = @id`
  );
  const updateLeaderboardVisibility = db.prepare(
    `UPDATE users SET leaderboard_hidden = @hidden, updated_at = @updatedAt WHERE id = @id`
  );
  const countActiveAdmins = db.prepare(
    "SELECT COUNT(*) AS total FROM users WHERE is_admin = 1 AND status = 'active'"
  );
  const deleteById = db.prepare('DELETE FROM users WHERE id = ?');
  const searchUsers = db.prepare(
    `SELECT * FROM users
     WHERE (username LIKE @prefix ESCAPE '\\' COLLATE NOCASE
        OR display_name LIKE @prefix ESCAPE '\\' COLLATE NOCASE)
       AND is_group_only = 0
       AND id != @excludeId
     ORDER BY display_name COLLATE NOCASE ASC, username ASC
     LIMIT @limit`
  );

  return {
    create({ handle, displayName, passwordHash, elo, isAdmin = false, isGroupOnly = false }) {
      const now = new Date().toISOString();
      const result = insertUser.run({
        handle,
        displayName: displayName ?? handle,
        passwordHash,
        elo,
isAdmin: isAdmin ? 1 : 0,
        isGroupOnly: isGroupOnly ? 1 : 0,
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

    invalidateSessions(id, updatedAt = new Date().toISOString()) {
      updatePassword.run({
        id,
        passwordHash: this.findById(id)?.passwordHash,
        updatedAt
      });
      return this.findById(id);
    },

    setAdmin(id, isAdmin, updatedAt = new Date().toISOString()) {
      updateAdmin.run({ id, isAdmin: isAdmin ? 1 : 0, updatedAt });
      return this.findById(id);
    },

    setStatus(id, status, { reason = null, updatedAt = new Date().toISOString() } = {}) {
      const suspended = status === 'suspended';
      updateStatus.run({
        id,
        status,
        suspendedAt: suspended ? updatedAt : null,
        suspendedReason: suspended ? (reason ?? null) : null,
        updatedAt
      });
      return this.findById(id);
    },

    setLeaderboardHidden(id, hidden, updatedAt = new Date().toISOString()) {
      updateLeaderboardVisibility.run({
        id,
        hidden: hidden ? 1 : 0,
        updatedAt
      });
      return this.findById(id);
    },

    countActiveAdmins() {
      return countActiveAdmins.get().total;
    },

    delete(id) {
      return deleteById.run(id).changes > 0;
    },

    search(query, { excludeId = 0, limit = 10 } = {}) {
      const escaped = String(query ?? '')
        .trim()
        .replace(/[\\%_]/g, '\\$&');
      const prefix = `${escaped}%`;
      return searchUsers
        .all({ prefix, excludeId, limit })
        .map((row) => toPublic(mapUser(row)));
    },

    toPublic,
    toSelf
  };
}