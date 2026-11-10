import http from 'node:http';
import dotenv from 'dotenv';
import { Server } from 'socket.io';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { openDatabase } from './db/index.js';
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
  logger.fatal('Impossible d ouvrir la base de donnees', error);
}

const app = createApp({ config, logger, db });
const server = http.createServer(app);

const io = new Server(server, {
  serveClient: true,
  maxHttpBufferSize: 64 * 1024,
  pingInterval: 25000,
  pingTimeout: 20000
});

io.on('connection', (socket) => {
  logger.info(`Connexion socket ${socket.id}`);

  socket.on('disconnect', (reason) => {
    logger.info(`Deconnexion socket ${socket.id} (${reason})`);
  });
});

server.on('error', (error) => {
  logger.fatal('Erreur du serveur HTTP', error);
});

server.listen(config.port, config.host, () => {
  const displayHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
  logger.info(`Fast Chess demarre sur http://${displayHost}:${config.port} (${config.nodeEnv})`);
  logger.info(`Base de donnees: ${config.dbPath}`);
});

let shuttingDown = false;

function closeDatabase() {
  try {
    db.close();
  } catch (closeError) {
    logger.error('Erreur lors de la fermeture de la base de donnees', closeError);
    process.exitCode = 1;
  }
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info(`Arret demande (${signal})`);

  io.close();

  if (!server.listening) {
    closeDatabase();
    logger.info('Serveur arrete proprement');
    return;
  }

  server.close((error) => {
    if (error) {
      logger.error('Erreur lors de la fermeture du serveur', error);
      process.exitCode = 1;
      return;
    }

    closeDatabase();
    logger.info('Serveur arrete proprement');
  });

  setTimeout(() => {
    logger.error('Arret force apres expiration du delai');
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('uncaughtException', (error) => {
  logger.fatal('Exception non interceptee', error);
});

process.on('unhandledRejection', (reason) => {
  const error = reason instanceof Error ? reason : new Error(`Rejet non traite: ${String(reason)}`);
  logger.fatal('Promesse rejetee non traitee', error);
});
