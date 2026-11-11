import { randomUUID } from 'node:crypto';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const INVITE_TTL_MS = 60 * 1000;
const INVITE_MODES = new Set(['custom', 'training']);

export class InviteService {
  constructor({ logger, users, friends, presence, gameService, notifications }) {
    this.logger = logger;
    this.users = users;
    this.friends = friends;
    this.presence = presence;
    this.gameService = gameService;
    this.notifications = notifications;
    this.invites = new Map();
  }

  publicInvite(invite) {
    return {
      id: invite.id,
      mode: invite.mode,
      from: {
        id: invite.fromUser.id,
        handle: invite.fromUser.handle,
        displayName: invite.fromUser.displayName,
        elo: invite.fromUser.elo
      },
      expiresAt: invite.expiresAt
    };
  }

  create(fromUser, friendUserId, mode) {
    if (!fromUser) throw new ForbiddenError();
    if (!INVITE_MODES.has(mode)) {
      throw new ConflictError("Mode d'invitation invalide.");
    }

    const friend = this.users.findById(friendUserId);
    if (!friend) throw new NotFoundError('Joueur introuvable.');
    if (friend.id === fromUser.id) {
      throw new ConflictError('Vous ne pouvez pas vous inviter vous-même.');
    }
    if (!this.friends.areFriends(fromUser.id, friend.id)) {
      throw new ForbiddenError('Vous devez être amis pour vous inviter.');
    }
    if (!this.presence.isOnline(friend.id)) {
      throw new ConflictError('Cet ami est hors ligne.');
    }
    if (this.gameService.hasActiveHumanGame(fromUser.id)) {
      throw new ConflictError('Vous avez déjà une partie en cours.');
    }
    if (this.gameService.hasActiveHumanGame(friend.id)) {
      throw new ConflictError('Cet ami a déjà une partie en cours.');
    }

    let roomCode = null;
    if (mode === 'custom') {
      const room = this.gameService.createCustomRoom(
        { userId: fromUser.id },
        { color: 'random', timeControl: '10+0' }
      );
      roomCode = room.code;
    }

    const invite = {
      id: randomUUID(),
      mode,
      fromUser,
      toUserId: friend.id,
      roomCode,
      status: 'pending',
      createdAt: Date.now(),
      expiresAt: Date.now() + INVITE_TTL_MS,
      timer: null
    };

    invite.timer = setTimeout(() => {
      this.expire(invite.id);
    }, INVITE_TTL_MS);
    invite.timer.unref?.();

    this.invites.set(invite.id, invite);
    this.notifications.toUser(friend.id, 'invite:received', this.publicInvite(invite));
    this.logger.info(
      `Invitation ${mode} envoyée de ${fromUser.displayName} (@${fromUser.handle}) a ${friend.displayName} (@${friend.handle})`
    );

    return {
      invite: this.publicInvite(invite),
      roomCode
    };
  }

  expire(inviteId) {
    const invite = this.invites.get(inviteId);
    if (!invite || invite.status !== 'pending') return;
    this.cleanup(invite);
    invite.status = 'expired';
    this.notifications.toUser(invite.toUserId, 'invite:expired', { id: invite.id });
    this.notifications.toUser(invite.fromUser.id, 'invite:resolved', {
      id: invite.id,
      mode: invite.mode,
      status: 'expired'
    });
    this.logger.info(`Invitation ${invite.id} expirée`);
  }

  cleanup(invite) {
    if (invite.timer) {
      clearTimeout(invite.timer);
      invite.timer = null;
    }
    this.invites.delete(invite.id);
    if (invite.roomCode) {
      try {
        this.gameService.cancelCustomRoom(invite.roomCode, {
          userId: invite.fromUser.id
        });
      } catch (error) {
        this.logger.error("Impossible d'annuler la salle de l'invitation", error);
      }
    }
  }

  respond(inviteId, responder, accept) {
    const invite = this.invites.get(inviteId);
    if (!invite) throw new NotFoundError('Invitation introuvable ou expirée.');
    if (invite.toUserId !== responder.id) {
      throw new ForbiddenError('Cette invitation ne vous est pas destinee.');
    }
    if (invite.status !== 'pending' || Date.now() > invite.expiresAt) {
      this.expire(invite.id);
      throw new ConflictError('Cette invitation a expire.');
    }

    if (!accept) {
      this.cleanup(invite);
      invite.status = 'declined';
      this.notifications.toUser(invite.fromUser.id, 'invite:resolved', {
        id: invite.id,
        mode: invite.mode,
        status: 'declined'
      });
      return { accepted: false };
    }

    try {
      if (invite.mode === 'custom') {
        const result = this.gameService.joinCustomRoom(invite.roomCode, {
          userId: responder.id
        });
        this.cleanup(invite);
        invite.status = 'accepted';
        this.notifications.toUser(invite.fromUser.id, 'invite:resolved', {
          id: invite.id,
          mode: 'custom',
          status: 'accepted',
          url: `/game/${result.game.id}`
        });
        return {
          accepted: true,
          mode: 'custom',
          url: `/game/${result.game.id}`,
          game: result.game,
          viewer: result.viewer
        };
      }

      const fromUser = this.users.findById(invite.fromUser.id);
      if (!fromUser) throw new NotFoundError("Créateur de l'invitation introuvable.");
      const result = this.gameService.createHumanGame({
        mode: 'training',
        players: [fromUser, responder]
      });
      this.cleanup(invite);
      invite.status = 'accepted';
      this.notifications.toUser(invite.fromUser.id, 'invite:resolved', {
        id: invite.id,
        mode: 'training',
        status: 'accepted',
        url: `/game/${result.game.id}`
      });
      return {
        accepted: true,
        mode: 'training',
        url: `/game/${result.game.id}`,
        game: result.game,
        viewer: {
          color: result.colors[responder.id],
          isPlayer: true
        }
      };
    } catch (error) {
      this.cleanup(invite);
      invite.status = 'failed';
      this.notifications.toUser(invite.fromUser.id, 'invite:resolved', {
        id: invite.id,
        mode: invite.mode,
        status: 'failed',
        message: error.message ?? 'Invitation impossible.'
      });
      throw error;
    }
  }

  close() {
    for (const invite of this.invites.values()) {
      if (invite.timer) clearTimeout(invite.timer);
    }
    this.invites.clear();
  }

  cancelForUser(userId) {
    for (const invite of [...this.invites.values()]) {
      if (invite.status !== 'pending') continue;
      const isInviter = invite.fromUser.id === userId;
      const isTarget = invite.toUserId === userId;
      if (!isInviter && !isTarget) continue;

      const otherUserId = isInviter ? invite.toUserId : invite.fromUser.id;
      this.cleanup(invite);
      invite.status = 'cancelled';
      this.notifications.toUser(otherUserId, 'invite:resolved', {
        id: invite.id,
        mode: invite.mode,
        status: 'failed',
        message: 'Le compte associé a été supprimé.'
      });
    }
  }
}