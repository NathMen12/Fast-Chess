import http from 'node:http';
import { once } from 'node:events';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDatabase } from '../../server/db/index.js';
import { createServices } from '../../server/services.js';
import { createRealtime } from '../../server/realtime/index.js';
import { baseEnv, silentLogger } from './env.js';

export async function startTestServer(overrides = {}) {
  const config = loadConfig(
    baseEnv({
      DB_PATH: ':memory:',
      BCRYPT_ROUNDS: '4',
      ...overrides
    })
  );
  const logger = silentLogger();
  const db = openDatabase({ config, logger });
  const services = createServices({ config, db, logger });
  await services.bootstrapAdmin();
  const app = createApp({
    config,
    logger,
    users: services.users,
    gameService: services.gameService,
    friends: services.friends,
    presence: services.presence,
    notifications: services.notifications,
    inviteService: services.inviteService,
    accountService: services.accountService,
    leaderboard: services.leaderboard,
    admin: services.admin,
    groups: services.groups,
    groupService: services.groupService,
    puzzleService: services.puzzleService,
    puzzleGeneration: services.puzzleGeneration,
    puzzleGenerationPool: services.puzzleGenerationPool,
    catalogImport: services.catalogImport,
    botPool: services.botPool
  });

  const httpServer = http.createServer(app);
  const realtime = createRealtime({
    httpServer,
    config,
    users: services.users,
    logger,
    gameService: services.gameService,
    matchmaking: services.matchmaking,
    friends: services.friends,
    presence: services.presence,
    notifications: services.notifications
  });

  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  const { port } = httpServer.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    config,
    db,
    logger,
    services,
    users: services.users,
    games: services.games,
    friends: services.friends,
    presence: services.presence,
    gameService: services.gameService,
    matchmaking: services.matchmaking,
    inviteService: services.inviteService,
accountService: services.accountService,
    leaderboard: services.leaderboard,
    admin: services.admin,
    groups: services.groups,
    groupService: services.groupService,
    puzzles: services.puzzles,
    puzzleService: services.puzzleService,
    puzzleGeneration: services.puzzleGeneration,
    puzzleGenerationPool: services.puzzleGenerationPool,
    botPool: services.botPool,
    io: realtime.io,
    httpServer,
    async close() {
      await realtime.close();
      if (httpServer.listening) {
        await new Promise((resolve) => httpServer.close(resolve));
      }
      await services.shutdown();
      db.close();
    }
  };
}