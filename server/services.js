import { createUsersRepository } from './db/users.js';
import { createGamesRepository } from './db/games.js';
import { createBotPool } from './bots/pool.js';
import { GameService } from './game/game-service.js';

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

  gameService.initialize();

  return {
    users,
    games,
    botPool,
    gameService,
    async shutdown() {
      await gameService.shutdown();
      await botPool.close();
    }
  };
}