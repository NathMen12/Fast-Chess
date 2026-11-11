import { createUsersRepository } from './db/users.js';
import { createGamesRepository } from './db/games.js';
import { createFriendsRepository } from './db/friends.js';
import { createLeaderboardRepository } from './db/leaderboard.js';
import { createBotPool } from './bots/pool.js';
import { GameService } from './game/game-service.js';
import { Matchmaking } from './game/matchmaking.js';
import { InviteService } from './game/invite-service.js';
import { Presence } from './presence.js';
import { NotificationHub } from './notifications.js';
import { AccountService } from './account-service.js';

export function createServices({ config, db, logger }) {
  const users = createUsersRepository(db);
  const games = createGamesRepository(db);
  const friends = createFriendsRepository(db);
  const leaderboard = createLeaderboardRepository(db);
  const presence = new Presence();
  const notifications = new NotificationHub();
  const botPool = createBotPool({ size: config.bots.workers, logger });
  const gameService = new GameService({
    config,
    logger,
    users,
    games,
    botPool
  });
  const matchmaking = new Matchmaking({
    config,
    logger,
    users,
    gameService
  });
  const inviteService = new InviteService({
    logger,
    users,
    friends,
    presence,
    gameService,
    notifications
  });
  const accountService = new AccountService({
    db,
    logger,
    gameService,
    matchmaking,
    inviteService,
    notifications
  });

  gameService.initialize();

  return {
    users,
    games,
    friends,
    presence,
    notifications,
    botPool,
    gameService,
    matchmaking,
    inviteService,
    accountService,
    leaderboard,
    async shutdown() {
      matchmaking.close();
      inviteService.close();
      await gameService.shutdown();
      await botPool.close();
    }
  };
}