import { verifyPassword } from './auth/passwords.js';
import { createAccountRepository } from './db/account.js';
import { UnauthorizedError } from './utils/errors.js';

export class AccountService {
  constructor({
    db,
    logger,
    gameService,
    matchmaking,
    inviteService,
    notifications
  }) {
    this.logger = logger;
    this.gameService = gameService;
    this.matchmaking = matchmaking;
    this.inviteService = inviteService;
    this.notifications = notifications;
    this.accounts = createAccountRepository(db);
  }

  async deleteAccount(user, password) {
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      this.logger.alert(
        `Suppression de compte refusée pour ${user.displayName} (@${user.handle})`
      );
      throw new UnauthorizedError('Mot de passe incorrect.');
    }

    this.gameService.handleAccountDeletion(user.id);
    this.matchmaking.removeUser(user.id);
    this.inviteService.cancelForUser(user.id);

    this.accounts.deleteAccount(user.id);

    this.notifications.toUser(user.id, 'account:deleted', {});
    this.logger.alert(`Compte supprimé: ${user.displayName} (@${user.handle})`);
  }
}