import { randomBytes, randomUUID } from 'node:crypto';
import {
  generateGroupCode,
  hashAccessCode,
  isValidGroupCode,
  normalizeGroupCode
} from './auth/group-codes.js';
import { hashPassword, verifyPassword } from './auth/passwords.js';
import { validateDisplayName } from './auth/validation.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError
} from './utils/errors.js';

const MAX_MEMBERS = 100;
const MAX_ICON_BYTES = 256 * 1024;
const PRESET_ICONS = new Set([
  'knight',
  'rook',
  'queen',
  'king',
  'bishop',
  'pawn',
  'crown',
  'shield',
  'star',
  'flame',
  'trophy',
  'team'
]);

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

function validateGroupName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const length = [...name].length;
  if (length < 2 || length > 30) {
    throw new AppError('Le nom du groupe doit contenir entre 2 et 30 caractères.', {
      status: 400,
      code: 'invalid_group_name'
    });
  }
  return name;
}

function validateDescription(value) {
  const description = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  if (description.length > 200) {
    throw new AppError('La description ne doit pas dépasser 200 caractères.', {
      status: 400,
      code: 'invalid_group_description'
    });
  }
  return description;
}

function validateIcon(value, fallback = 'knight') {
  const icon = String(value ?? fallback).trim();
  if (!PRESET_ICONS.has(icon)) {
    throw new AppError('Icône invalide.', { status: 400, code: 'invalid_group_icon' });
  }
  return icon;
}

function validateInitialElo(value) {
  const elo = Number(value);
  if (!Number.isInteger(elo) || elo < 100 || elo > 3000) {
    throw new AppError("L'ELO initial doit être un entier entre 100 et 3000.", {
      status: 400,
      code: 'invalid_group_elo'
    });
  }
  return elo;
}

function validateKFactor(value) {
  const kFactor = Number(value);
  if (!Number.isInteger(kFactor) || kFactor < 8 || kFactor > 64) {
    throw new AppError('Le facteur K doit être un entier entre 8 et 64.', {
      status: 400,
      code: 'invalid_group_k'
    });
  }
  return kFactor;
}

function validateGroupElo(value) {
  const elo = Number(value);
  if (!Number.isInteger(elo) || elo < 0 || elo > 9999) {
    throw new AppError("L'ELO doit être un entier entre 0 et 9999.", {
      status: 400,
      code: 'invalid_group_elo'
    });
  }
  return elo;
}

function validateIconUpload(buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError('Image invalide.', { status: 400, code: 'invalid_icon' });
  }
  if (buffer.length > MAX_ICON_BYTES) {
    throw new AppError('Image trop volumineuse (256 Ko maximum).', {
      status: 400,
      code: 'invalid_icon'
    });
  }

  let mime = null;
  if (contentType === 'image/png' && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    mime = 'image/png';
  } else if (contentType === 'image/jpeg' && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    mime = 'image/jpeg';
  } else if (
    contentType === 'image/webp' &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    mime = 'image/webp';
  }

  if (!mime) {
    throw new AppError('Format d’image non supporté (PNG, JPEG ou WebP).', {
      status: 400,
      code: 'invalid_icon'
    });
  }

  return mime;
}

export class GroupService {
  constructor({
    config,
    logger,
    users,
    groups,
    presence,
    gameService,
    notifications
  }) {
    this.config = config;
    this.logger = logger;
    this.users = users;
    this.groups = groups;
    this.presence = presence;
    this.gameService = gameService;
    this.notifications = notifications ?? null;
  }

  memberView(member) {
    return {
      memberId: member.memberId,
      userId: member.userId,
      handle: member.handle,
      displayName: member.displayName,
      isGroupOnly: member.isGroupOnly,
      role: member.role,
      groupElo: member.groupElo,
      wins: member.wins,
      draws: member.draws,
      losses: member.losses,
      online: this.presence.isOnline(member.userId),
      joinedAt: member.createdAt
    };
  }

  groupView(group, membership, memberCount = null) {
    const role = membership?.role ?? null;
    const canManage = role === 'owner' || role === 'admin';
    return {
      id: group.id,
      name: group.name,
      icon: group.icon,
      iconUrl: group.hasCustomIcon
        ? `/api/groups/${group.id}/icon?v=${encodeURIComponent(group.updatedAt)}`
        : null,
      description: group.description ?? '',
      initialElo: group.initialElo,
      kFactor: group.kFactor,
      allowPublicPuzzles: Boolean(group.allowPublicPuzzles),
      joinCode: canManage ? group.joinCode : null,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
      memberCount: memberCount ?? null,
      myRole: role,
      myMemberId: membership?.memberId ?? null,
      myGroupElo: membership?.groupElo ?? null,
      canManage,
      isOwner: role === 'owner'
    };
  }

  generateJoinCode() {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const code = generateGroupCode();
      if (!this.groups.findByJoinCode(code)) return code;
    }
    throw new AppError('Impossible de générer un code de groupe.', {
      status: 503,
      code: 'group_code_failed'
    });
  }

  generateAccessCode() {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const code = generateGroupCode();
      const hash = hashAccessCode(code, this.config);
      if (!this.groups.findMemberByAccessCodeHash(hash)) return { code, hash };
    }
    throw new AppError("Impossible de générer un code d'accès.", {
      status: 503,
      code: 'group_access_code_failed'
    });
  }

  async create(user, bodyInput) {
    if (!user || user.isGroupOnly) {
      throw new ForbiddenError('Un compte global est requis.');
    }

    const body = readObjectBody(bodyInput);
    const name = validateGroupName(body.name);
    const description = validateDescription(body.description);
    const icon = validateIcon(body.icon);
    const initialElo = validateInitialElo(body.initialElo);
    const kFactor = validateKFactor(body.kFactor);
    const now = new Date().toISOString();
    const group = {
      id: randomUUID(),
      name,
      icon,
      description,
      ownerUserId: user.id,
      initialElo,
      kFactor,
      joinCode: this.generateJoinCode(),
      createdAt: now,
      updatedAt: now
    };
    const member = {
      groupId: group.id,
      userId: user.id,
      role: 'owner',
      groupElo: initialElo,
      accessCodeHash: null
    };

    this.groups.create({ group, member });
    this.logger.info(`Groupe cree: ${name} (${group.id}) par @${user.handle}`);
    return this.getForUser(group.id, user.id);
  }

  async joinByCode(user, code) {
    if (!user || user.isGroupOnly) {
      throw new ForbiddenError('Un compte global est requis.');
    }

    if (!isValidGroupCode(code)) {
      throw new AppError('Code de groupe invalide.', {
        status: 400,
        code: 'invalid_group_code'
      });
    }

    const group = this.groups.findByJoinCode(normalizeGroupCode(code));
    if (!group) {
      throw new NotFoundError('Groupe introuvable.');
    }

    const existing = this.groups.findMember(group.id, user.id);
    if (existing) {
      throw new ConflictError('Vous êtes déjà membre de ce groupe.');
    }

    if (this.groups.countMembers(group.id) >= MAX_MEMBERS) {
      throw new ConflictError('Ce groupe a atteint sa limite de membres.');
    }

    this.groups.addMember({
      groupId: group.id,
      userId: user.id,
      role: 'member',
      groupElo: group.initialElo
    });
    this.logger.info(`Membre ajoute au groupe ${group.name}: @${user.handle}`);
    return this.getForUser(group.id, user.id);
  }

  async listForUser(userId) {
    return this.groups.listForUser(userId).map((row) =>
      this.groupView(
        row,
        {
          role: row.myRole,
          memberId: row.memberId,
          groupElo: row.myGroupElo
        },
        row.memberCount
      )
    );
  }

  async getForUser(groupId, userId) {
    const group = this.groups.findById(groupId);
    if (!group) throw new NotFoundError('Groupe introuvable.');

    const member = this.groups.findMember(groupId, userId);
    if (!member) throw new ForbiddenError("Vous n'êtes pas membre de ce groupe.");

    return this.groupView(group, member, this.groups.countMembers(groupId));
  }

  assertManager(groupId, userId) {
    const member = this.groups.findMember(groupId, userId);
    if (!member) throw new ForbiddenError("Vous n'êtes pas membre de ce groupe.");
    if (member.role !== 'owner' && member.role !== 'admin') {
      throw new ForbiddenError('Accès réservé aux admins du groupe.');
    }
    return member;
  }

  assertOwner(groupId, userId) {
    const member = this.groups.findMember(groupId, userId);
    if (!member) throw new ForbiddenError("Vous n'êtes pas membre de ce groupe.");
    if (member.role !== 'owner') {
      throw new ForbiddenError('Accès réservé au propriétaire du groupe.');
    }
    return member;
  }

  async update(groupId, user, bodyInput) {
    this.assertManager(groupId, user.id);
    const body = readObjectBody(bodyInput);
    const current = this.groups.findById(groupId);
    if (!current) throw new NotFoundError('Groupe introuvable.');
    const name =
      body.name === undefined ? current.name : validateGroupName(body.name);
    const description =
      body.description === undefined
        ? current.description
        : validateDescription(body.description);
    let icon = current.icon;
    if (body.icon !== undefined) {
      if (body.icon === 'custom') {
        if (!current?.hasCustomIcon) {
          throw new AppError("Aucune icône personnalisée n'est définie.", {
            status: 400,
            code: 'invalid_group_icon'
          });
        }
        icon = 'custom';
      } else {
        icon = validateIcon(body.icon);
      }
    }
    const kFactor =
      body.kFactor === undefined ? current.kFactor : validateKFactor(body.kFactor);
    const allowPublicPuzzles =
      typeof body.allowPublicPuzzles === 'boolean'
        ? body.allowPublicPuzzles
        : Boolean(current.allowPublicPuzzles);

    const group = this.groups.update(groupId, {
      name,
      description,
      icon,
      kFactor,
      allowPublicPuzzles
    });
    this.logger.info(`Groupe modifie: ${group.name} (${groupId})`);
    return this.getForUser(groupId, user.id);
  }

  async regenerateJoinCode(groupId, user) {
    this.assertManager(groupId, user.id);
    const group = this.groups.setJoinCode(groupId, this.generateJoinCode());
    this.logger.alert(`Code de groupe regenere: ${group.name} (${groupId})`);
    return this.getForUser(groupId, user.id);
  }

  async setIcon(groupId, user, buffer, contentType) {
    this.assertOwner(groupId, user.id);
    const mime = validateIconUpload(buffer, contentType);
    this.groups.setIcon(groupId, mime, buffer);
    const group = this.groups.findById(groupId);
    this.logger.alert(`Icone de groupe mise a jour: ${group.name} (${groupId})`);
    return this.getForUser(groupId, user.id);
  }

  async updateMemberElo(groupId, user, memberId, value) {
    this.assertOwner(groupId, user.id);
    const target = this.groups.findMemberById(memberId);
    if (!target || target.groupId !== groupId) {
      throw new NotFoundError('Membre introuvable.');
    }

    const groupElo = validateGroupElo(value);
    this.groups.setMemberElo(target.memberId, groupElo);
    this.logger.alert(
      `ELO groupe modifie manuellement: ${target.displayName} (@${target.handle}) -> ${groupElo} par @${user.handle}`
    );
    return this.memberView(this.groups.findMemberById(memberId));
  }

  async setMemberRole(groupId, user, memberId, role) {
    this.assertOwner(groupId, user.id);
    if (role !== 'admin' && role !== 'member') {
      throw new AppError('Rôle invalide.', { status: 400, code: 'invalid_role' });
    }

    const target = this.groups.findMemberById(memberId);
    if (!target || target.groupId !== groupId) {
      throw new NotFoundError('Membre introuvable.');
    }
    if (target.role === 'owner') {
      throw new ForbiddenError('Le propriétaire ne peut pas être modifié.');
    }

    this.groups.setMemberRole(memberId, role);
    this.logger.alert(
      `Role groupe modifie: ${target.displayName} -> ${role} par @${user.handle}`
    );
    return this.memberView(this.groups.findMemberById(memberId));
  }

  async createAccessMember(groupId, user, bodyInput) {
    this.assertManager(groupId, user.id);
    const group = this.groups.findById(groupId);
    const body = readObjectBody(bodyInput);
    const displayName = validateDisplayName(body.displayName);

    if (this.groups.countMembers(groupId) >= MAX_MEMBERS) {
      throw new ConflictError('Ce groupe a atteint sa limite de membres.');
    }

    const duplicate = this.groups
      .listMembers(groupId)
      .some(
        (member) =>
          member.displayName.toLocaleLowerCase('fr') ===
          displayName.toLocaleLowerCase('fr')
      );
    if (duplicate) {
      throw new ConflictError('Ce nom est déjà utilisé dans le groupe.');
    }

    let handle = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = `g_${randomBytes(5).toString('hex')}`;
      if (!this.users.findByHandle(candidate)) {
        handle = candidate;
        break;
      }
    }
    if (!handle) {
      throw new AppError("Impossible de créer l'accès.", {
        status: 503,
        code: 'group_access_failed'
      });
    }

    const passwordHash = await hashPassword(
      randomBytes(18).toString('hex'),
      this.config.bcryptRounds
    );
    const created = this.users.create({
      handle,
      displayName,
      passwordHash,
      elo: group.initialElo,
      isGroupOnly: true
    });
    const { code, hash } = this.generateAccessCode();
    this.groups.addMember({
      groupId,
      userId: created.id,
      role: 'member',
      groupElo: group.initialElo,
      accessCodeHash: hash
    });

    this.logger.alert(
      `Acces groupe cree: ${displayName} dans ${group.name} par @${user.handle}`
    );
    return { member: this.memberView(this.groups.findMember(groupId, created.id)), code };
  }

  async regenerateAccessCode(groupId, user, memberId) {
    this.assertManager(groupId, user.id);
    const target = this.groups.findMemberById(memberId);
    if (!target || target.groupId !== groupId) {
      throw new NotFoundError('Membre introuvable.');
    }
    if (!target.isGroupOnly) {
      throw new AppError("Cet accès ne possède pas de code de groupe.", {
        status: 400,
        code: 'invalid_access_target'
      });
    }

    const { code, hash } = this.generateAccessCode();
    this.groups.setAccessCode(target.memberId, hash);
    this.users.invalidateSessions(target.userId);
    this.logger.alert(
      `Code d'acces regenere: ${target.displayName} dans le groupe ${groupId}`
    );
    return code;
  }

  async removeMember(groupId, user, memberId) {
    const actor = this.assertManager(groupId, user.id);
    const target = this.groups.findMemberById(memberId);
    if (!target || target.groupId !== groupId) {
      throw new NotFoundError('Membre introuvable.');
    }
    if (target.role === 'owner') {
      throw new ForbiddenError('Le propriétaire ne peut pas être retiré.');
    }
    if (actor.role === 'admin' && target.role === 'admin') {
      throw new ForbiddenError('Seul le propriétaire peut retirer un admin.');
    }

    this.gameService.handleGroupMemberRemoval?.(target.userId, groupId);
    if (target.isGroupOnly) {
      this.users.delete(target.userId);
      this.notifications?.disconnectUser?.(target.userId, 'session:expired', {});
    } else {
      this.groups.removeMember(target.memberId);
    }
    this.logger.alert(
      `Membre retire du groupe ${groupId}: ${target.displayName} par @${user.handle}`
    );
  }

  async leave(groupId, user) {
    const member = this.groups.findMember(groupId, user.id);
    if (!member) throw new ForbiddenError("Vous n'êtes pas membre de ce groupe.");
    if (member.role === 'owner') {
      throw new ConflictError('Le propriétaire ne peut pas quitter le groupe.');
    }
    if (user.isGroupOnly) {
      throw new ForbiddenError('Contactez un admin pour quitter ce groupe.');
    }

    this.gameService.handleGroupMemberRemoval?.(user.id, groupId);
    this.groups.removeMember(member.memberId);
    this.logger.info(`Membre quitte le groupe ${groupId}: @${user.handle}`);
  }

  async deleteGroup(groupId, user) {
    this.assertOwner(groupId, user.id);
    const group = this.groups.findById(groupId);
    const members = this.groups.listMembers(groupId);

    this.gameService.handleGroupDeletion?.(groupId);

    for (const member of members) {
      if (member.isGroupOnly) {
        this.users.delete(member.userId);
        this.notifications?.disconnectUser?.(member.userId, 'session:expired', {});
      }
    }

    this.groups.removeGroup(groupId);
    this.logger.alert(`Groupe supprime: ${group.name} (${groupId}) par @${user.handle}`);
  }

  async loginByAccessCode(code) {
    if (!isValidGroupCode(code)) {
      throw new UnauthorizedError("Code d'accès invalide.");
    }

    const member = this.groups.findMemberByAccessCodeHash(
      hashAccessCode(code, this.config)
    );
    if (!member) {
      throw new UnauthorizedError("Code d'accès invalide.");
    }

    const user = this.users.findById(member.userId);
    if (!user || !user.isGroupOnly || user.status !== 'active') {
      throw new UnauthorizedError("Code d'accès invalide.");
    }

    return { user, group: this.groups.findById(member.groupId) };
  }

  async listMembers(groupId, user) {
    const group = this.groups.findById(groupId);
    if (!group) throw new NotFoundError('Groupe introuvable.');
    if (!this.groups.findMember(groupId, user.id)) {
      throw new ForbiddenError("Vous n'êtes pas membre de ce groupe.");
    }

    return this.groups.listMembers(groupId).map((member) => this.memberView(member));
  }

  async leaderboard(groupId, user) {
    return this.listMembers(groupId, user);
  }

  async overview(groupId, user) {
    await this.getForUser(groupId, user.id);
    const group = this.groups.findById(groupId);
    const members = this.groups.listMembers(groupId);
    return {
      memberCount: members.length,
      onlineCount: members.filter((member) => this.presence.isOnline(member.userId)).length,
      averageElo:
        members.length === 0
          ? group.initialElo
          : Math.round(
              members.reduce((total, member) => total + member.groupElo, 0) /
                members.length
            ),
      topMembers: members
        .slice()
        .sort((left, right) => right.groupElo - left.groupElo)
        .slice(0, 5)
        .map((member) => this.memberView(member))
    };
  }
}