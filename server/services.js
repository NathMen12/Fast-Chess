import { createUsersRepository } from './db/users.js';
import { createGamesRepository } from './db/games.js';
import { createBotPool } from './bots/pool.js';
import { GameService } from './game/game-service.js';
import { Matchmaking } from './game/matchmaking.js';

export function createServices({ config, db, logger }) {
  const users = createUsersRepository(db);
  const games = createGamesRepository(db);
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

  gameService.initialize();

  return {
    users,
    games,
    botPool,
    gameService,
    matchmaking,
    async shutdown() {
      matchmaking.close();
      await gameService.shutdown();
      await botPool.close();
    }
  };
}