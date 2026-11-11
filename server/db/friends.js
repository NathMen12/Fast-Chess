function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    handle: row.username,
    displayName: row.display_name ?? row.username,
    elo: row.elo,
    createdAt: row.created_at ?? row.user_created ?? null
  };
}

export function createFriendsRepository(db) {
  const selectById = db.prepare('SELECT * FROM friend_requests WHERE id = ?');
  const selectBetween = db.prepare(
    `SELECT * FROM friend_requests
     WHERE (from_user_id = @a AND to_user_id = @b)
        OR (from_user_id = @b AND to_user_id = @a)`
  );
  const insertRequest = db.prepare(
    `INSERT INTO friend_requests (from_user_id, to_user_id, status, created_at)
     VALUES (@fromUserId, @toUserId, 'pending', @createdAt)`
  );
  const acceptRequest = db.prepare(
    `UPDATE friend_requests
     SET status = 'accepted', responded_at = @respondedAt
     WHERE id = @id AND to_user_id = @toUserId AND status = 'pending'`
  );
  const acceptById = db.prepare(
    `UPDATE friend_requests
     SET status = 'accepted', responded_at = @respondedAt
     WHERE id = @id AND status = 'pending'`
  );
  const deleteById = db.prepare('DELETE FROM friend_requests WHERE id = ?');
  const deleteByPair = db.prepare(
    `DELETE FROM friend_requests
     WHERE status = 'accepted'
       AND ((from_user_id = @a AND to_user_id = @b) OR (from_user_id = @b AND to_user_id = @a))`
  );
  const listFriends = db.prepare(
    `SELECT u.id, u.username, u.display_name, u.elo, u.created_at,
            fr.id AS request_id, fr.responded_at
     FROM friend_requests fr
     JOIN users u ON u.id = CASE
       WHEN fr.from_user_id = @userId THEN fr.to_user_id
       ELSE fr.from_user_id
     END
     WHERE fr.status = 'accepted'
       AND (fr.from_user_id = @userId OR fr.to_user_id = @userId)
     ORDER BY u.display_name COLLATE NOCASE ASC, u.username ASC`
  );
  const listIncoming = db.prepare(
    `SELECT fr.id AS request_id, fr.created_at AS request_created_at,
            u.id, u.username, u.display_name, u.elo, u.created_at
     FROM friend_requests fr
     JOIN users u ON u.id = fr.from_user_id
     WHERE fr.to_user_id = ? AND fr.status = 'pending'
     ORDER BY fr.created_at DESC`
  );
  const listOutgoing = db.prepare(
    `SELECT fr.id AS request_id, fr.created_at AS request_created_at,
            u.id, u.username, u.display_name, u.elo, u.created_at
     FROM friend_requests fr
     JOIN users u ON u.id = fr.to_user_id
     WHERE fr.from_user_id = ? AND fr.status = 'pending'
     ORDER BY fr.created_at DESC`
  );
  const selectFriendIds = db.prepare(
    `SELECT CASE
       WHEN from_user_id = @userId THEN to_user_id
       ELSE from_user_id
     END AS friend_id
     FROM friend_requests
     WHERE status = 'accepted'
       AND (from_user_id = @userId OR to_user_id = @userId)`
  );

  function relationBetween(userId, otherId) {
    if (userId === otherId) return 'self';
    const rows = selectBetween.all({ a: userId, b: otherId });
    if (rows.some((row) => row.status === 'accepted')) return 'friends';
    if (rows.some((row) => row.from_user_id === userId)) return 'pending_out';
    if (rows.some((row) => row.to_user_id === userId)) return 'pending_in';
    return 'none';
  }

  return {
    sendRequest(fromUserId, toUserId) {
      if (fromUserId === toUserId) return { status: 'self', requestId: null };

      const rows = selectBetween.all({ a: fromUserId, b: toUserId });
      const accepted = rows.find((row) => row.status === 'accepted');
      if (accepted) return { status: 'friends', requestId: accepted.id, created: false };

      const outgoing = rows.find(
        (row) => row.status === 'pending' && row.from_user_id === fromUserId
      );
      if (outgoing) return { status: 'pending_out', requestId: outgoing.id, created: false };

      const incoming = rows.find(
        (row) => row.status === 'pending' && row.to_user_id === fromUserId
      );
      if (incoming) {
        acceptById.run({
          id: incoming.id,
          respondedAt: new Date().toISOString()
        });
        return { status: 'accepted', requestId: incoming.id, created: false };
      }

      const result = insertRequest.run({
        fromUserId,
        toUserId,
        createdAt: new Date().toISOString()
      });
      return { status: 'pending_out', requestId: Number(result.lastInsertRowid), created: true };
    },

    accept(requestId, toUserId) {
      const row = selectById.get(requestId);
      if (!row || row.status !== 'pending' || row.to_user_id !== toUserId) return null;
      acceptRequest.run({
        id: requestId,
        toUserId,
        respondedAt: new Date().toISOString()
      });
      return selectById.get(requestId);
    },

    decline(requestId, toUserId) {
      const row = selectById.get(requestId);
      if (!row || row.status !== 'pending' || row.to_user_id !== toUserId) return null;
      deleteById.run(requestId);
      return row;
    },

    findById(requestId) {
      return selectById.get(requestId) ?? null;
    },

    removeFriend(userId, otherId) {
      return deleteByPair.run({ a: userId, b: otherId }).changes > 0;
    },

    relationBetween,

    areFriends(userId, otherId) {
      return relationBetween(userId, otherId) === 'friends';
    },

    list(userId) {
      return listFriends.all({ userId }).map((row) => ({
        ...mapUser(row),
        requestId: row.request_id,
        friendsSince: row.responded_at
      }));
    },

    incoming(userId) {
      return listIncoming.all(userId).map((row) => ({
        id: row.request_id,
        createdAt: row.request_created_at,
        user: mapUser(row)
      }));
    },

    outgoing(userId) {
      return listOutgoing.all(userId).map((row) => ({
        id: row.request_id,
        createdAt: row.request_created_at,
        user: mapUser(row)
      }));
    },

    friendIds(userId) {
      return selectFriendIds.all({ userId }).map((row) => row.friend_id);
    }
  };
}