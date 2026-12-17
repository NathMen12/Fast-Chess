const GROUP_COLUMNS = `
  id,
  name,
  icon,
  description,
  owner_user_id,
  initial_elo,
  k_factor,
  join_code,
  icon_mime,
  allow_public_puzzles,
  created_at,
  updated_at
`;

function mapGroup(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    description: row.description ?? '',
    ownerUserId: row.owner_user_id,
    initialElo: row.initial_elo,
    kFactor: row.k_factor,
    joinCode: row.join_code,
    iconMime: row.icon_mime ?? null,
    hasCustomIcon: Boolean(row.icon_mime),
    allowPublicPuzzles: Boolean(row.allow_public_puzzles ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapMember(row) {
  if (!row) return null;
  return {
    memberId: row.member_id,
    userId: row.user_id,
    groupId: row.group_id,
    role: row.role,
    groupElo: row.group_elo,
    wins: row.wins ?? 0,
    draws: row.draws ?? 0,
    losses: row.losses ?? 0,
    accessCodeHash: row.access_code_hash ?? null,
    createdAt: row.member_created_at ?? row.created_at ?? null,
    handle: row.username,
    displayName: row.display_name ?? row.username,
    globalElo: row.elo,
    isGroupOnly: Boolean(row.is_group_only)
  };
}

export function createGroupsRepository(db) {
  const selectById = db.prepare(
    `SELECT ${GROUP_COLUMNS} FROM groups WHERE id = ?`
  );
  const selectByJoinCode = db.prepare(
    `SELECT ${GROUP_COLUMNS} FROM groups WHERE join_code = ?`
  );
  const selectIcon = db.prepare(
    'SELECT icon, icon_mime, icon_data, updated_at FROM groups WHERE id = ?'
  );
  const insertGroup = db.prepare(
    `INSERT INTO groups (
       id, name, icon, description, owner_user_id, initial_elo, k_factor,
       join_code, created_at, updated_at
     ) VALUES (
       @id, @name, @icon, @description, @ownerUserId, @initialElo, @kFactor,
       @joinCode, @createdAt, @updatedAt
     )`
  );
  const updateGroup = db.prepare(
    `UPDATE groups SET
       name = @name,
       icon = @icon,
       description = @description,
       k_factor = @kFactor,
       allow_public_puzzles = @allowPublicPuzzles,
       icon_mime = CASE WHEN @icon = 'custom' THEN icon_mime ELSE NULL END,
       icon_data = CASE WHEN @icon = 'custom' THEN icon_data ELSE NULL END,
       updated_at = @updatedAt
     WHERE id = @id`
  );
  const hasPublicPuzzleAccessQuery = db.prepare(
    `SELECT 1 AS found
     FROM group_members m
     JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = @userId AND g.allow_public_puzzles = 1
     LIMIT 1`
  );
  const updateIcon = db.prepare(
    `UPDATE groups SET
       icon = 'custom',
       icon_mime = @iconMime,
       icon_data = @iconData,
       updated_at = @updatedAt
     WHERE id = @id`
  );
  const updateJoinCode = db.prepare(
    'UPDATE groups SET join_code = @joinCode, updated_at = @updatedAt WHERE id = @id'
  );
  const deleteGroup = db.prepare('DELETE FROM groups WHERE id = ?');

  const insertMember = db.prepare(
    `INSERT INTO group_members (
       group_id, user_id, role, group_elo, wins, draws, losses,
       access_code_hash, created_at, updated_at
     ) VALUES (
       @groupId, @userId, @role, @groupElo, 0, 0, 0,
       @accessCodeHash, @createdAt, @updatedAt
     )`
  );
  const selectMember = db.prepare(
    `SELECT
       m.id AS member_id,
       m.group_id,
       m.user_id,
       m.role,
       m.group_elo,
       m.wins,
       m.draws,
       m.losses,
       m.access_code_hash,
       m.created_at AS member_created_at,
       u.username,
       u.display_name,
       u.elo,
       u.is_group_only
     FROM group_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.group_id = @groupId AND m.user_id = @userId`
  );
  const selectMemberById = db.prepare(
    `SELECT
       m.id AS member_id,
       m.group_id,
       m.user_id,
       m.role,
       m.group_elo,
       m.wins,
       m.draws,
       m.losses,
       m.access_code_hash,
       m.created_at AS member_created_at,
       u.username,
       u.display_name,
       u.elo,
       u.is_group_only
     FROM group_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.id = @memberId`
  );
  const selectMemberByAccessCode = db.prepare(
    `SELECT
       m.id AS member_id,
       m.group_id,
       m.user_id,
       m.role,
       m.group_elo,
       m.wins,
       m.draws,
       m.losses,
       m.access_code_hash,
       m.created_at AS member_created_at,
       u.username,
       u.display_name,
       u.elo,
       u.is_group_only,
       u.status,
       u.session_version
     FROM group_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.access_code_hash = @accessCodeHash`
  );

  const listMembers = db.prepare(
    `SELECT
       m.id AS member_id,
       m.group_id,
       m.user_id,
       m.role,
       m.group_elo,
       m.wins,
       m.draws,
       m.losses,
       m.created_at AS member_created_at,
       u.username,
       u.display_name,
       u.elo,
       u.is_group_only
     FROM group_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.group_id = @groupId
     ORDER BY
       (m.role = 'owner') DESC,
       (m.role = 'admin') DESC,
       m.group_elo DESC,
       lower(u.display_name) ASC,
       u.username ASC`
  );

  const listForUser = db.prepare(
    `SELECT
       g.id, g.name, g.icon, g.description, g.owner_user_id, g.initial_elo,
       g.k_factor, g.join_code, g.icon_mime, g.allow_public_puzzles,
       g.created_at, g.updated_at,
       m.id AS member_id, m.role, m.group_elo, m.wins, m.draws, m.losses,
       (
         SELECT COUNT(*)
         FROM group_members gm
         WHERE gm.group_id = g.id
       ) AS member_count
     FROM group_members m
     JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = @userId
     ORDER BY g.created_at DESC`
  );

  const countMembers = db.prepare(
    'SELECT COUNT(*) AS total FROM group_members WHERE group_id = ?'
  );
  const deleteMember = db.prepare('DELETE FROM group_members WHERE id = @memberId');
  const updateRole = db.prepare(
    'UPDATE group_members SET role = @role, updated_at = @updatedAt WHERE id = @memberId'
  );
  const updateMemberElo = db.prepare(
    'UPDATE group_members SET group_elo = @groupElo, updated_at = @updatedAt WHERE id = @memberId'
  );
  const updateMemberStats = db.prepare(
    `UPDATE group_members SET
       wins = @wins,
       draws = @draws,
       losses = @losses,
       updated_at = @updatedAt
     WHERE id = @memberId`
  );
  const updateAccessCode = db.prepare(
    'UPDATE group_members SET access_code_hash = @accessCodeHash, updated_at = @updatedAt WHERE id = @memberId'
  );
  const listOwnedGroups = db.prepare(
    'SELECT id FROM groups WHERE owner_user_id = @userId'
  );

  const create = db.transaction(
    ({ group, member }) => {
      const now = new Date().toISOString();
      insertGroup.run(group);
      insertMember.run({
        groupId: member.groupId,
        userId: member.userId,
        role: member.role,
        groupElo: member.groupElo,
        accessCodeHash: member.accessCodeHash ?? null,
        createdAt: member.createdAt ?? now,
        updatedAt: member.updatedAt ?? now
      });
      return selectById.get(group.id);
    }
  );

  return {
    create({ group, member }) {
      create({ group, member });
      return mapGroup(selectById.get(group.id));
    },

    findById(id) {
      return mapGroup(selectById.get(id));
    },

    findByJoinCode(code) {
      return mapGroup(selectByJoinCode.get(code));
    },

    findIcon(id) {
      return selectIcon.get(id) ?? null;
    },

    listForUser(userId) {
      return listForUser.all({ userId }).map((row) => ({
        ...mapGroup(row),
        memberId: row.member_id,
        myRole: row.role,
        myGroupElo: row.group_elo,
        myWins: row.wins,
        myDraws: row.draws,
        myLosses: row.losses,
        memberCount: row.member_count
      }));
    },

    listOwnedIds(userId) {
      return listOwnedGroups.all({ userId }).map((row) => row.id);
    },

    listMembers(groupId) {
      return listMembers.all({ groupId }).map(mapMember);
    },

    findMember(groupId, userId) {
      return mapMember(selectMember.get({ groupId, userId }));
    },

    findMemberById(memberId) {
      return mapMember(selectMemberById.get({ memberId }));
    },

    findMemberByAccessCodeHash(accessCodeHash) {
      const row = selectMemberByAccessCode.get({ accessCodeHash });
      if (!row) return null;
      return {
        ...mapMember(row),
        status: row.status ?? null,
        sessionVersion: row.session_version ?? 0
      };
    },

    countMembers(groupId) {
      return countMembers.get(groupId).total;
    },

    addMember({ groupId, userId, role = 'member', groupElo, accessCodeHash = null }) {
      const now = new Date().toISOString();
      const result = insertMember.run({
        groupId,
        userId,
        role,
        groupElo,
        accessCodeHash,
        createdAt: now,
        updatedAt: now
      });
      return Number(result.lastInsertRowid);
    },

    update(groupId, patch) {
      updateGroup.run({
        id: groupId,
        name: patch.name,
        icon: patch.icon ?? 'knight',
        description: patch.description ?? null,
        kFactor: patch.kFactor,
        allowPublicPuzzles: patch.allowPublicPuzzles ? 1 : 0,
        updatedAt: new Date().toISOString()
      });
      return mapGroup(selectById.get(groupId));
    },

    hasPublicPuzzleAccess(userId) {
      return Boolean(hasPublicPuzzleAccessQuery.get({ userId }));
    },

    setJoinCode(groupId, joinCode) {
      updateJoinCode.run({
        id: groupId,
        joinCode,
        updatedAt: new Date().toISOString()
      });
      return mapGroup(selectById.get(groupId));
    },

    setIcon(groupId, iconMime, iconData) {
      updateIcon.run({
        id: groupId,
        iconMime,
        iconData,
        updatedAt: new Date().toISOString()
      });
      return mapGroup(selectById.get(groupId));
    },

    setMemberRole(memberId, role) {
      updateRole.run({
        memberId,
        role,
        updatedAt: new Date().toISOString()
      });
      return mapMember(selectMemberById.get({ memberId }));
    },

    setMemberElo(memberId, groupElo) {
      updateMemberElo.run({
        memberId,
        groupElo,
        updatedAt: new Date().toISOString()
      });
      return mapMember(selectMemberById.get({ memberId }));
    },

    setMemberStats(memberId, { wins, draws, losses }) {
      updateMemberStats.run({
        memberId,
        wins,
        draws,
        losses,
        updatedAt: new Date().toISOString()
      });
    },

    setAccessCode(memberId, accessCodeHash) {
      updateAccessCode.run({
        memberId,
        accessCodeHash,
        updatedAt: new Date().toISOString()
      });
    },

    removeMember(memberId) {
      return deleteMember.run({ memberId }).changes > 0;
    },

    removeGroup(groupId) {
      return deleteGroup.run(groupId).changes > 0;
    }
  };
}