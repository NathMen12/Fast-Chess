import { Server } from 'socket.io';
import { parseCookieHeader } from '../auth/cookies.js';
import { resolveIdentity } from '../auth/middleware.js';
import { AppError } from '../utils/errors.js';

function respond(ack, payload) {
  if (typeof ack === 'function') ack(payload);
}

function publicError(error) {
  if (error?.status && error.status < 500) {
    return {
      message: error.message ?? 'Requete refusee.',
      code: error.code ?? 'bad_request'
    };
  }
  return {
    message: 'Erreur interne du serveur.',
    code: 'internal_error'
  };
}

export function createRealtime({ httpServer, config, users, logger, gameService }) {
  const io = new Server(httpServer, {
    serveClient: true,
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 25000,
    pingTimeout: 20000
  });

  const roomCounts = new Map();

  io.use((socket, next) => {
    const cookies = parseCookieHeader(socket.handshake.headers.cookie);
    const { user, guest } = resolveIdentity({ cookies, config, users });

    socket.data.account = user;
    socket.data.guest = guest;
    socket.data.identity = user
      ? { userId: user.id }
      : guest
        ? { guestId: guest.id }
        : null;
    socket.data.gameIds = new Set();

    next();
  });

  function joinRoom(socket, gameId) {
    if (socket.data.gameIds.has(gameId)) return;
    socket.data.gameIds.add(gameId);
    socket.join(`game:${gameId}`);
    roomCounts.set(gameId, (roomCounts.get(gameId) ?? 0) + 1);
  }

  function handleError(socket, error, context) {
    const payload = publicError(error);
    if (error?.status && error.status < 500) {
      logger.alert(`${context}: ${payload.message}`);
    } else {
      logger.error(context, error);
    }
    socket.emit('game:error', payload);
  }

  io.on('connection', (socket) => {
    const label = socket.data.account?.username
      ? `utilisateur ${socket.data.account.username}`
      : socket.data.guest
        ? 'invite'
        : 'anonyme';
    logger.info(`Connexion socket: ${label}`);

    socket.on('game:join', async (payload, ack) => {
      try {
        const gameId = typeof payload?.gameId === 'string' ? payload.gameId : '';
        if (!gameId) {
          respond(ack, { ok: false, message: 'Partie manquante.', code: 'invalid_game' });
          return;
        }

        if (!socket.data.identity) {
          respond(ack, { ok: false, message: 'Authentification requise.', code: 'unauthorized' });
          return;
        }

        let state = gameService.getGameForIdentity(gameId, socket.data.identity);

        if (
          state.game.mode === 'bot' &&
          state.game.status === 'paused' &&
          state.viewer.isPlayer &&
          socket.data.account
        ) {
          gameService.resumeBotGame(socket.data.account, gameId);
          state = gameService.getGameForIdentity(gameId, socket.data.identity);
        }

        joinRoom(socket, gameId);
        socket.emit('game:joined', state);
        respond(ack, { ok: true, ...state });
      } catch (error) {
        handleError(socket, error, 'Echec de la jointure de partie');
        respond(ack, { ok: false, ...publicError(error) });
      }
    });

    socket.on('game:move', (payload, ack) => {
      try {
        const gameId = typeof payload?.gameId === 'string' ? payload.gameId : '';
        if (!gameId) {
          throw new AppError('Partie manquante.', { status: 400, code: 'invalid_game' });
        }
        const game = gameService.applyMove({
          gameId,
          identity: socket.data.identity,
          from: payload?.from,
          to: payload?.to,
          promotion: payload?.promotion
        });
        respond(ack, { ok: true, game });
      } catch (error) {
        handleError(socket, error, 'Coup refuse');
        respond(ack, { ok: false, ...publicError(error) });
      }
    });

    socket.on('game:resign', (payload, ack) => {
      try {
        const gameId = typeof payload?.gameId === 'string' ? payload.gameId : '';
        if (!gameId) {
          throw new AppError('Partie manquante.', { status: 400, code: 'invalid_game' });
        }
        const game = gameService.resign({
          gameId,
          identity: socket.data.identity
        });
        respond(ack, { ok: true, game });
      } catch (error) {
        handleError(socket, error, 'Abandon refuse');
        respond(ack, { ok: false, ...publicError(error) });
      }
    });

    socket.on('disconnect', (reason) => {
      logger.info(`Deconnexion socket: ${label} (${reason})`);

      for (const gameId of socket.data.gameIds) {
        const remaining = (roomCounts.get(gameId) ?? 1) - 1;
        if (remaining <= 0) {
          roomCounts.delete(gameId);
          gameService.pauseBotGameOnEmpty(gameId);
        } else {
          roomCounts.set(gameId, remaining);
        }
      }
      socket.data.gameIds.clear();
    });
  });

  gameService.setEmitter((gameId, event, payload) => {
    io.to(`game:${gameId}`).emit(event, payload);
  });

  return {
    io,
    async close() {
      await new Promise((resolve) => io.close(resolve));
    }
  };
}