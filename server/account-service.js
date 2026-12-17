import { hashPassword, verifyPassword } from './auth/passwords.js';
import { validatePassword } from './auth/validation.js';
import { createAccountRepository } from './db/account.js';
import { AppError, ConflictError, NotFoundError, UnauthorizedError } from './utils/errors.js';

export class AccountService {
  constructor({
    db,
    logger,
    gameService,
    matchmaking,
    inviteService,
    notifications,
    users,
    config,
    presence,
    groups
  }) {
    this.logger = logger;
    this.gameService = gameService;
    this.matchmaking = matchmaking;
    this.inviteService = inviteService;
    this.notifications = notifications;
    this.users = users;
    this.config = config;
    this.presence = presence;
    this.groups = groups ?? null;
    this.accounts = createAccountRepository(db);
    this.mutationQueue = Promise.resolve();
  }

  enqueue(action) {
    const result = this.mutationQueue.then(action);
    this.mutationQueue = result.catch(() => {});
    return result;
  }

  async verifyAdminPassword(admin, password) {
    const valid = await verifyPassword(password, admin.passwordHash);
    if (!valid) {
      this.logger.alert(
        `Action administrateur refusee pour ${admin.displayName} (@${admin.handle})`
      );
      throw new UnauthorizedError('Mot de passe administrateur incorrect.');
    }
  }

  purgeAccount(user) {
    this.gameService.handleAccountDeletion(user.id);
    const ownedGroups = this.groups?.listOwnedIds(user.id) ?? [];
    for (const groupId of ownedGroups) {
      const members = this.groups.listMembers(groupId);
      this.gameService.handleGroupDeletion(groupId);
      for (const member of members) {
        if (!member.isGroupOnly) continue;
        this.notifications.disconnectUser(member.userId, 'session:expired', {});
        this.users.delete(member.userId);
      }
    }
    this.matchmaking.removeUser(user.id);
    this.inviteService.cancelForUser(user.id);
    this.accounts.deleteAccount(user.id);
    this.notifications.disconnectUser(user.id, 'account:deleted', {});
  }

  async deleteAccount(user, password) {
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      this.logger.alert(
        `Suppression de compte refusee pour ${user.displayName} (@${user.handle})`
      );
      throw new UnauthorizedError('Mot de passe incorrect.');
    }

    return this.enqueue(() => {
      this.purgeAccount(user);
      this.logger.alert(`Compte supprime: ${user.displayName} (@${user.handle})`);
    });
  }

  async deleteUserByAdmin(admin, targetId, password) {
    await this.verifyAdminPassword(admin, password);

    return this.enqueue(() => {
      const target = this.users.findById(targetId);
      if (!target) throw new NotFoundError('Utilisateur introuvable.');
      this.assertSafeTarget(admin, target);

      if (
        target.isAdmin &&
        target.status === 'active' &&
        this.users.countActiveAdmins() <= 1
      ) {
        throw new ConflictError("Impossible de supprimer le dernier administrateur actif.", {
          code: 'last_admin'
        });
      }

      this.purgeAccount(target);
      this.logger.alert(
        `Administrateur ${admin.displayName} (@${admin.handle}) a supprime ${target.displayName} (@${target.handle})`
      );
      return target;
    });
  }

  async resetPassword(admin, targetId, password, newPassword) {
    await this.verifyAdminPassword(admin, password);
    const nextPassword = validatePassword(newPassword);

    return this.enqueue(async () => {
      const target = this.users.findById(targetId);
      if (!target) throw new NotFoundError('Utilisateur introuvable.');
      this.assertSafeTarget(admin, target);

      const passwordHash = await hashPassword(nextPassword, this.config.bcryptRounds);
      const updated = this.users.updatePassword(target.id, passwordHash);
      this.notifications.disconnectUser(target.id, 'session:expired', {});
      this.logger.alert(
        `Administrateur ${admin.displayName} (@${admin.handle}) a reinitialise le mot de passe de ${target.displayName} (@${target.handle})`
      );
      return updated;
    });
  }

  async setUserStatus(admin, targetId, password, status, reason) {
    await this.verifyAdminPassword(admin, password);

    if (status !== 'active' && status !== 'suspended') {
      throw new AppError('Statut invalide.', { status: 400, code: 'invalid_status' });
    }

    return this.enqueue(() => {
      const target = this.users.findById(targetId);
      if (!target) throw new NotFoundError('Utilisateur introuvable.');
      this.assertSafeTarget(admin, target);

      if (
        status === 'suspended' &&
        target.isAdmin &&
        target.status === 'active' &&
        this.users.countActiveAdmins() <= 1
      ) {
        throw new ConflictError("Impossible de suspendre le dernier administrateur actif.", {
          code: 'last_admin'
        });
      }

      const updated = this.users.setStatus(target.id, status, { reason });
      this.logger.alert(
        `Administrateur ${admin.displayName} (@${admin.handle}) a ${status === 'suspended' ? 'suspendu' : 'reactive'} ${target.displayName} (@${target.handle})`
      );

      if (status === 'suspended') {
        this.gameService.handleAccountSuspension(target.id);
        this.matchmaking.removeUser(target.id);
        this.inviteService.cancelForUser(target.id);
        this.notifications.disconnectUser(target.id, 'account:suspended', { reason: reason ?? null });
      }

      return updated;
    });
  }

  async setAdminRole(admin, targetId, password, isAdmin) {
    await this.verifyAdminPassword(admin, password);

    return this.enqueue(() => {
      const target = this.users.findById(targetId);
      if (!target) throw new NotFoundError('Utilisateur introuvable.');
      this.assertSafeTarget(admin, target);

      if (
        !isAdmin &&
        target.isAdmin &&
        target.status === 'active' &&
        this.users.countActiveAdmins() <= 1
      ) {
        throw new ConflictError("Impossible de retirer le dernier administrateur actif.", {
          code: 'last_admin'
        });
      }

      const updated = this.users.setAdmin(target.id, isAdmin);
      this.logger.alert(
        `Administrateur ${admin.displayName} (@${admin.handle}) a ${isAdmin ? 'promu' : 'retrograde'} ${target.displayName} (@${target.handle})`
      );
      return updated;
    });
  }

  assertSelfAction(admin, target) {
    if (target.id === admin.id) {
      throw new AppError(
        'Cette action doit être effectuée par un autre administrateur.',
        { status: 400, code: 'self_action' }
      );
    }
  }

  assertGlobalTarget(target) {
    if (target.isGroupOnly) {
      throw new NotFoundError('Utilisateur introuvable.');
    }
  }

  assertSafeTarget(admin, target) {
    this.assertSelfAction(admin, target);
    this.assertGlobalTarget(target);
  }
}