import { Server } from 'socket.io';
import { parseCookieHeader } from '../auth/cookies.js';
import { resolveIdentity } from '../auth/middleware.js';
import { AppError, UnauthorizedError } from '../utils/errors.js';
import { detectPlatformFromUserAgent } from '../utils/platform.js';

function respond(ack, payload) {
  if (typeof ack === 'function') ack(payload);
}

function publicError(error) {
  if (error?.status && error.status < 500) {
    return {
      message: error.message ?? 'Requête refusée.',
      code: error.code ?? 'bad_request'
    };
  }
  return {
    message: 'Erreur interne du serveur.',
    code: 'internal_error'
  };
}

export function createRealtime({
  httpServer,
  config,
  users,
  logger,
  gameService,
  matchmaking,
  friends,
  presence,
  notifications
}) {
  const io = new Server(httpServer, {
    serveClient: true,
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 25000,
    pingTimeout: 20000
  });

  function notifyFriendsPresence(userId, online) {
    for (const friendId of friends.friendIds(userId)) {
      io.to(`user:${friendId}`).emit('friend:presence', { userId, online });
    }
  }

  function emitCursorToSpectators(gameId, payload) {
    const sockets = io.sockets.adapter.rooms.get(`game:${gameId}`);
    if (!sockets) return;

    for (const socketId of sockets) {
      const target = io.sockets.sockets.get(socketId);
      if (!target) continue;

      const viewer = gameService.viewerForGame(gameId, target.data.identity);
      if (viewer?.canSpectate) {
        target.volatile.emit('game:cursor', payload);
      }
    }
  }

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
    socket.data.lastCursorAt = 0;
    socket.data.serverPlatform = detectPlatformFromUserAgent(
      socket.handshake.headers['user-agent']
    );
    socket.data.sessionVersion = user?.sessionVersion ?? 0;

    next();
  });

  function requireCurrentSession(socket, next) {
    if (!socket.data.account) {
      next();
      return;
    }

    const current = users.findById(socket.data.account.id);
    if (
      !current ||
      (current.sessionVersion ?? 0) !== (socket.data.sessionVersion ?? 0)
    ) {
      socket.emit('session:expired');
      socket.disconnect(true);
      return;
    }

    if (current.status !== 'active') {
      socket.emit('account:suspended');
      socket.disconnect(true);
      return;
    }

    next();
  }

  function joinRoom(socket, gameId) {
    if (socket.data.gameIds.has(gameId)) return;
    socket.data.gameIds.add(gameId);
    socket.join(`game:${gameId}`);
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
    socket.use((packet, next) => requireCurrentSession(socket, next));

    const label = socket.data.account
      ? `utilisateur ${socket.data.account.displayName} (@${socket.data.account.handle})`
      : socket.data.guest
        ? 'invité'
        : 'anonyme';
    logger.info(`Connexion socket: ${label}`);

    if (socket.data.account) {
      socket.join(`user:${socket.data.account.id}`);
      const cameOnline = presence.add(socket.data.account.id, socket.id);
      if (cameOnline) {
        notifyFriendsPresence(socket.data.account.id, true);
      }
    }

    socket.on('queue:join', (payload, ack) => {
      try {
        if (!socket.data.account || socket.data.account.isGroupOnly) {
          throw new UnauthorizedError('Un compte global est requis.');
        }
        const mode = payload?.mode;
        const status = matchmaking.join(
          socket.data.account,
          mode,
          socket.id
        );
        respond(ack, { ok: true, status });
      } catch (error) {
        const payloadError = publicError(error);
        if (error?.status && error.status < 500) {
          logger.alert(`File d'attente refusée: ${payloadError.message}`);
        } else {
          logger.error('Échec de jointure de file', error);
        }
        socket.emit('queue:error', payloadError);
        respond(ack, { ok: false, ...payloadError });
      }
    });

    socket.on('queue:leave', (payload, ack) => {
      if (socket.data.account) {
        matchmaking.leave(socket.data.account.id, payload?.mode);
      }
      respond(ack, { ok: true });
    });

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
        gameService.playerJoinedSeat(
          gameId,
          socket.data.identity,
          socket.id,
          socket.data.serverPlatform
        );
        state = gameService.getGameForIdentity(gameId, socket.data.identity);
        socket.emit('game:joined', state);
        respond(ack, { ok: true, ...state });
      } catch (error) {
        handleError(socket, error, 'Échec de la jointure de partie');
        respond(ack, { ok: false, ...publicError(error) });
      }
    });

    socket.on('game:platform', (payload) => {
      try {
        const gameId = typeof payload?.gameId === 'string' ? payload.gameId : '';
        if (!gameId || !socket.data.gameIds.has(gameId)) return;
        if (payload?.platform !== 'mobile' && payload?.platform !== 'desktop') return;

        gameService.setSeatPlatform(gameId, socket.data.identity, {
          serverPlatform: socket.data.serverPlatform,
          hint: payload.platform
        });
      } catch (error) {
        handleError(socket, error, 'Plateforme refusée');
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
        handleError(socket, error, 'Coup refusé');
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
        handleError(socket, error, 'Abandon refusé');
        respond(ack, { ok: false, ...publicError(error) });
      }
    });

    socket.on('game:cursor', (payload) => {
      try {
        const gameId = typeof payload?.gameId === 'string' ? payload.gameId : '';
        if (!gameId || !socket.data.gameIds.has(gameId)) return;

        const descriptor = gameService.playerDescriptor(gameId, socket.data.identity);
        if (!descriptor) return;

        const now = Date.now();
        if (now - socket.data.lastCursorAt < 25) return;
        socket.data.lastCursorAt = now;

        const x = Math.min(1, Math.max(0, Number(payload?.x)));
        const y = Math.min(1, Math.max(0, Number(payload?.y)));
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;

        gameService.recordCursor(
          gameId,
          descriptor.color,
          x,
          y,
          payload?.visible !== false
        );

        emitCursorToSpectators(gameId, {
          color: descriptor.color,
          label: descriptor.label,
          x,
          y,
          visible: payload?.visible !== false
        });
      } catch (error) {
        handleError(socket, error, 'Curseur refusé');
      }
    });

    socket.on('disconnect', (reason) => {
      logger.info(`Déconnexion socket: ${label} (${reason})`);
      matchmaking.leaveSocket(socket.id);

      if (socket.data.account) {
        const wentOffline = presence.remove(socket.data.account.id, socket.id);
        if (wentOffline) {
          notifyFriendsPresence(socket.data.account.id, false);
        }
      }

      for (const gameId of socket.data.gameIds) {
        const descriptor = gameService.playerDescriptor(gameId, socket.data.identity);
        if (descriptor) {
          emitCursorToSpectators(gameId, {
            color: descriptor.color,
            label: descriptor.label,
            x: 0,
            y: 0,
            visible: false
          });
        }
        gameService.playerLeftSeat(gameId, socket.data.identity, socket.id);
      }
      socket.data.gameIds.clear();
    });
  });

  gameService.setEmitter((gameId, event, payload) => {
    io.to(`game:${gameId}`).emit(event, payload);
  });

  notifications.setEmitter((userId, event, payload) => {
    io.to(`user:${userId}`).emit(event, payload);
  });

  notifications.setSessionController({
    disconnectUser(userId, event, payload) {
      for (const socket of io.sockets.sockets.values()) {
        if (socket.data?.account?.id !== userId) continue;
        if (event) socket.emit(event, payload ?? {});
        socket.disconnect(true);
      }
    },
    evictUserFromGame(userId, gameId) {
      for (const socket of io.sockets.sockets.values()) {
        if (socket.data?.account?.id !== userId) continue;
        if (socket.data.gameIds?.has(gameId)) {
          socket.emit('game:error', {
            message: 'Accès à la partie retiré.',
            code: 'access_revoked'
          });
          socket.data.gameIds.delete(gameId);
        }
        socket.leave(`game:${gameId}`);
      }
    },
    evictGame(gameId) {
      for (const socket of io.sockets.sockets.values()) {
        if (!socket.data.gameIds?.has(gameId)) continue;
        socket.emit('game:error', {
          message: 'Accès à la partie retiré.',
          code: 'access_revoked'
        });
        socket.data.gameIds.delete(gameId);
        socket.leave(`game:${gameId}`);
      }
    }
  });

  if (matchmaking) {
    matchmaking.setNotifier((userId, event, payload) => {
      io.to(`user:${userId}`).emit(event, payload);
    });
  }

  return {
    io,
    async close() {
      await new Promise((resolve) => io.close(resolve));
    }
  };
}