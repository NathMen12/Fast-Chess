import { AppError, ConflictError, ForbiddenError } from '../utils/errors.js';

const MODES = new Set(['ranked', 'training']);
const MATCH_TICK_MS = 750;
const STATUS_INTERVAL_MS = 2000;

export class Matchmaking {
  constructor({ config, logger, users, gameService, notify = () => {}, autoTick = true }) {
    this.config = config;
    this.logger = logger;
    this.users = users;
    this.gameService = gameService;
    this.notify = notify;
    this.queues = {
      ranked: new Map(),
      training: new Map()
    };
    this.timer = autoTick ? setInterval(() => {
      try {
        this.tick();
      } catch (error) {
        this.logger?.error('Erreur dans la boucle de matchmaking', error);
      }
    }, MATCH_TICK_MS) : null;
    this.timer?.unref?.();
  }

  setNotifier(notify) {
    this.notify = typeof notify === 'function' ? notify : () => {};
  }

  allowedRange(entry, nowMs = Date.now()) {
    if (entry.mode !== 'ranked') return null;
    const elapsed = Math.max(0, nowMs - entry.joinedAt);
    const expansions = Math.floor(elapsed / this.config.queue.rangeIntervalMs);
    return Math.min(
      this.config.queue.baseRange + expansions * this.config.queue.rangeStep,
      this.config.queue.maxRange
    );
  }

  statusFor(entry, nowMs = Date.now()) {
    return {
      mode: entry.mode,
      elapsedMs: Math.max(0, nowMs - entry.joinedAt),
      range: this.allowedRange(entry, nowMs),
      maxRange: entry.mode === 'ranked' ? this.config.queue.maxRange : null,
      waiting: true
    };
  }

  join(user, mode, socketId, nowMs = Date.now()) {
    if (!user) throw new ForbiddenError('Un compte est requis pour ce mode.');
    if (!MODES.has(mode)) {
      throw new AppError("File d'attente invalide.", { status: 400, code: 'invalid_queue' });
    }
    if (this.gameService.hasActiveHumanGame(user.id)) {
      throw new ConflictError('Vous avez déjà une partie en cours.');
    }

    const existing = this.queues.ranked.get(user.id) ?? this.queues.training.get(user.id);
    if (existing) {
      if (existing.mode === mode) {
        existing.socketId = socketId;
        existing.displayName = user.displayName;
        existing.handle = user.handle;
        if (mode === 'ranked') existing.elo = user.elo;
        return this.statusFor(existing, nowMs);
      }
      this.removeUser(existing.userId);
    }

    const entry = {
      userId: user.id,
      handle: user.handle,
      displayName: user.displayName,
      elo: user.elo,
      socketId,
      joinedAt: nowMs,
      mode,
      lastStatusAt: 0
    };
    this.queues[mode].set(user.id, entry);
    this.logger.info(`${user.displayName} (@${user.handle}) rejoint la file ${mode}`);
    const status = this.statusFor(entry, nowMs);
    this.notify(user.id, 'queue:joined', status);
    return status;
  }

  removeUser(userId) {
    for (const queue of Object.values(this.queues)) {
      queue.delete(userId);
    }
  }

  leave(userId, mode) {
    if (mode && this.queues[mode]) {
      this.queues[mode].delete(userId);
    } else {
      this.removeUser(userId);
    }
  }

  leaveSocket(socketId) {
    for (const queue of Object.values(this.queues)) {
      for (const [userId, entry] of queue.entries()) {
        if (entry.socketId === socketId) queue.delete(userId);
      }
    }
  }

  tick(nowMs = Date.now()) {
    this.pruneInactive(nowMs);
    this.pairRanked(nowMs);
    this.pairTraining(nowMs);
    this.broadcastStatuses(nowMs);
  }

  pruneInactive(nowMs) {
    for (const queue of Object.values(this.queues)) {
      for (const [userId, entry] of queue.entries()) {
        if (this.gameService.hasActiveHumanGame(userId)) {
          queue.delete(userId);
          this.notify(userId, 'queue:error', {
            message: 'Vous avez déjà une partie en cours. La recherche est annulée.',
            code: 'active_game'
          });
          continue;
        }
        const user = this.users.findById(userId);
        if (!user) {
          queue.delete(userId);
          continue;
        }
        if (entry.mode === 'ranked') entry.elo = user.elo;
        entry.displayName = user.displayName;
        entry.handle = user.handle;
        entry.lastStatusAt = entry.lastStatusAt || 0;
      }
    }
  }

  pairRanked(nowMs) {
    const entries = [...this.queues.ranked.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    const used = new Set();

    for (let index = 0; index < entries.length; index += 1) {
      const first = entries[index];
      if (used.has(first.userId)) continue;

      let best = null;
      for (let otherIndex = index + 1; otherIndex < entries.length; otherIndex += 1) {
        const second = entries[otherIndex];
        if (used.has(second.userId)) continue;

        const difference = Math.abs(first.elo - second.elo);
        const allowed = Math.min(
          this.allowedRange(first, nowMs),
          this.allowedRange(second, nowMs)
        );
        if (difference > allowed) continue;
        if (!best || difference < best.difference) {
          best = { other: second, difference };
        }
      }

      if (best) {
        used.add(first.userId);
        used.add(best.other.userId);
        this.queues.ranked.delete(first.userId);
        this.queues.ranked.delete(best.other.userId);
        this.startMatch('ranked', [first, best.other]);
      }
    }
  }

  pairTraining() {
    const entries = [...this.queues.training.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    while (entries.length >= 2) {
      const first = entries.shift();
      const second = entries.shift();
      this.queues.training.delete(first.userId);
      this.queues.training.delete(second.userId);
      this.startMatch('training', [first, second]);
    }
  }

  startMatch(mode, entries) {
    try {
      const users = entries.map((entry) => this.users.findById(entry.userId));
      if (users.some((user) => !user)) {
        throw new ConflictError('Un joueur de la file est introuvable.');
      }

      const result = this.gameService.createHumanGame({ mode, players: users });
      const opponentNames = {
        [entries[0].userId]: entries[1].displayName,
        [entries[1].userId]: entries[0].displayName
      };
      const opponentHandles = {
        [entries[0].userId]: entries[1].handle,
        [entries[1].userId]: entries[0].handle
      };
      const opponentElos = {
        [entries[0].userId]: entries[1].elo,
        [entries[1].userId]: entries[0].elo
      };

      for (const entry of entries) {
        this.notify(entry.userId, 'queue:matched', {
          mode,
          gameId: result.game.id,
          url: `/game/${result.game.id}`,
          color: result.colors[entry.userId],
          opponent: {
            name: opponentNames[entry.userId],
            handle: opponentHandles[entry.userId],
            elo: opponentElos[entry.userId]
          }
        });
      }

      this.logger.info(
        `Match ${mode}: ${entries[0].displayName} contre ${entries[1].displayName} (${result.game.id})`
      );
    } catch (error) {
      this.logger.error("Échec de création d'un match", error);
      for (const entry of entries) {
        this.notify(entry.userId, 'queue:error', {
          message: "Le match n'a pas pu démarrer. Relancez la recherche.",
          code: 'match_failed'
        });
      }
    }
  }

  broadcastStatuses(nowMs) {
    for (const queue of Object.values(this.queues)) {
      for (const entry of queue.values()) {
        if (nowMs - entry.lastStatusAt < STATUS_INTERVAL_MS) continue;
        entry.lastStatusAt = nowMs;
        this.notify(entry.userId, 'queue:status', this.statusFor(entry, nowMs));
      }
    }
  }

  close() {
    clearInterval(this.timer);
    this.timer = null;
    for (const queue of Object.values(this.queues)) {
      queue.clear();
    }
  }
}