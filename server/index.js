import http from 'node:http';
import dotenv from 'dotenv';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { openDatabase } from './db/index.js';
import { createServices } from './services.js';
import { createRealtime } from './realtime/index.js';
import { logger } from './utils/logger.js';

dotenv.config({ quiet: true });

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  logger.fatal('Impossible de charger la configuration', error);
}

let db;
try {
  db = openDatabase({ config, logger });
} catch (error) {
  logger.fatal("Impossible d'ouvrir la base de données", error);
}

const services = createServices({ config, db, logger });

try {
  await services.bootstrapAdmin();
} catch (error) {
  logger.fatal("Initialisation du compte administrateur impossible", error);
}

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
const server = http.createServer(app);
const realtime = createRealtime({
  httpServer: server,
  config,
  users: services.users,
  logger,
  gameService: services.gameService,
  matchmaking: services.matchmaking,
  friends: services.friends,
  presence: services.presence,
  notifications: services.notifications
});

server.on('error', (error) => {
  logger.fatal('Erreur du serveur HTTP', error);
});

server.listen(config.port, config.host, () => {
  const displayHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
  logger.info(`Fast Chess démarre sur http://${displayHost}:${config.port} (${config.nodeEnv})`);
  logger.info(`Base de données: ${config.dbPath}`);
  services.catalogImport?.start();
});

let shuttingDown = false;

function closeDatabase() {
  try {
    db.close();
  } catch (error) {
    logger.error('Erreur lors de la fermeture de la base de données', error);
    process.exitCode = 1;
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info(`Arrêt demande (${signal})`);

  const forceExit = setTimeout(() => {
    logger.error('Arrêt force après expiration du délai');
    process.exit(1);
  }, 8000);
  forceExit.unref();

  try {
    await realtime.close();

    if (server.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }

    await services.shutdown();
    closeDatabase();
    clearTimeout(forceExit);
    logger.info('Serveur arrêté proprement');
  } catch (error) {
    logger.error("Erreur pendant l'arrêt du serveur", error);
    process.exitCode = 1;
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('uncaughtException', (error) => {
  logger.fatal('Exception non interceptee', error);
});

process.on('unhandledRejection', (reason) => {
  const error = reason instanceof Error ? reason : new Error(`Rejet non traite: ${String(reason)}`);
  logger.fatal('Promesse rejetee non traitee', error);
});