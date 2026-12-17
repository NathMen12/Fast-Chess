import { randomInt, randomUUID } from 'node:crypto';
import { ChessGame } from './chess-game.js';
import { getBotDefinition } from '../bots/definitions.js';
import { CUSTOM_TIME_CONTROLS, timeControlLabel } from './time-controls.js';
import {
  createClock,
  startClock,
  stopClock,
  remainingFor,
  snapshotClock,
  consumeMove,
  isExpired
} from './clock.js';
import { calculateElo } from './elo.js';
import { resolvePlatform } from '../utils/platform.js';
import {
  AppError,
  ChessMoveError,
  ConflictError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors.js';

const VALID_BOT_COLORS = new Set(['w', 'b', 'random']);
const VALID_CUSTOM_COLORS = new Set(['w', 'b', 'random']);
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const ROOM_TTL_MS = 30 * 60 * 1000;
const ROOM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const START_TIMEOUT_MS = 30000;
const CLOCK_TICK_MS = 250;

function oppositeColor(color) {
  return color === 'w' ? 'b' : 'w';
}

function pgnDate(date) {
  return date.toISOString().slice(0, 10).replaceAll('-', '.');
}

function botLabel(row, bot) {
  return bot?.name ?? row.botId ?? 'Bot';
}

function winnerFromResult(result) {
  if (result === '1-0') return 'w';
  if (result === '0-1') return 'b';
  return null;
}

export class GameService {
  constructor({ config, logger, users, games, botPool, groups, notifications, now = () => new Date() }) {
    this.config = config;
    this.logger = logger;
    this.users = users;
    this.games = games;
    this.botPool = botPool;
    this.groups = groups;
    this.notifications = notifications ?? null;
    this.now = now;
    this.sessions = new Map();
    this.rooms = new Map();
    this.cursorBuffer = new Map();
    this.cursorLastAt = new Map();
    this.cursorTimer = setInterval(() => this.flushCursors(), 2000);
    this.cursorTimer.unref?.();
    this.emitToGame = () => {};
    this.clockTimer = setInterval(() => this.tickClocks(), CLOCK_TICK_MS);
    this.clockTimer.unref?.();
  }

  recordCursor(gameId, color, x, y, visible = true) {
    const session = this.sessions.get(gameId);
    if (!session || session.status !== 'active') return;
    if (!session.groupId) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;

    const key = `${gameId}:${color}`;
    const now = Date.now();
    const last = this.cursorLastAt.get(key) ?? 0;
    if (now - last < 80) return;
    this.cursorLastAt.set(key, now);

    let samples = this.cursorBuffer.get(gameId);
    if (!samples) {
      samples = [];
      this.cursorBuffer.set(gameId, samples);
    }

    samples.push({
      gameId,
      color,
      x: Math.min(1, Math.max(0, x)),
      y: Math.min(1, Math.max(0, y)),
      visible,
      ply: session.chessGame.history().length,
      createdAt: this.now().toISOString()
    });

    if (samples.length > 6000) samples.splice(0, samples.length - 6000);
  }

  flushCursors() {
    if (this.cursorBuffer.size === 0) return;
    const pending = [...this.cursorBuffer.values()].flat();
    if (pending.length === 0) {
      this.cursorBuffer.clear();
      return;
    }

    try {
      this.games.addCursors(pending);
      this.cursorBuffer.clear();
    } catch (error) {
      this.logger.error('Impossible d’enregistrer les curseurs de partie', error);
    }
  }

  getCursors(gameId, identity) {
    const session = this.sessions.get(gameId);
    const row = this.games.findById(gameId);
    if (!session && !row) throw new NotFoundError('Partie introuvable.');

    const accessRow = session
      ? {
          groupId: session.groupId ?? null,
          createdByUserId: session.createdByUserId,
          whiteUserId: session.players.w.userId ?? null,
          blackUserId: session.players.b.userId ?? null,
          whiteGuestId: session.players.w.guestId ?? null,
          blackGuestId: session.players.b.guestId ?? null
        }
      : row;
    if (!this.canAccessRow(accessRow, identity)) {
      throw new ForbiddenError('Vous n’avez pas accès à cette partie.');
    }

    this.flushCursors();
    return this.games.listCursors(gameId);
  }

  setEmitter(emitter) {
    this.emitToGame = typeof emitter === 'function' ? emitter : () => {};
  }

  initialize() {
    const paused = this.games.pauseActiveBotGames(this.now().toISOString());
    const aborted = this.games.abortUnfinishedHumanGames(this.now().toISOString());
    if (paused > 0) {
      this.logger.info(`${paused} partie(s) de bot remise(s) en pause`);
    }
    if (aborted > 0) {
      this.logger.alert(`${aborted} partie(s) humaine(s) interrompue(s) par un redemarrage`);
    }
  }

  requireSession(gameId) {
    const session = this.sessions.get(gameId);
    if (!session) throw new NotFoundError('Partie introuvable.');
    return session;
  }

  identityProfile(identity) {
    if (identity?.userId) {
      const user = this.users.findById(identity.userId);
      if (!user) throw new ForbiddenError('Compte introuvable.');
      return {
        kind: 'user',
        userId: user.id,
        guestId: null,
        name: user.displayName,
        elo: user.elo
      };
    }

    if (identity?.guestId) {
      return {
        kind: 'guest',
        userId: null,
        guestId: identity.guestId,
        name: 'Anonymous Player',
        elo: null
      };
    }

    throw new ForbiddenError('Authentification requise.');
  }

  identityMatches(left, right) {
    if (!left || !right) return false;
    if (left.userId && right.userId) return left.userId === right.userId;
    if (left.guestId && right.guestId) return left.guestId === right.guestId;
    return false;
  }

  newSeat(profile) {
    return {
      kind: profile.kind,
      userId: profile.userId ?? null,
      guestId: profile.guestId ?? null,
      name: profile.name,
      elo: profile.elo ?? null,
      platform: profile.platform ?? (profile.kind === 'bot' ? 'desktop' : 'unknown'),
      connected: false,
      sockets: new Set(),
      disconnectTimer: null,
      disconnectDeadline: null
    };
  }

  prepareSeats(session) {
    for (const color of ['w', 'b']) {
      const seat = session.players[color];
      if (!seat) continue;
      if (!(seat.sockets instanceof Set)) seat.sockets = new Set();
      if (seat.connected === undefined) seat.connected = seat.kind === 'bot';
      if (seat.disconnectTimer === undefined) seat.disconnectTimer = null;
      if (seat.disconnectDeadline === undefined) seat.disconnectDeadline = null;
      if (!seat.platform) seat.platform = seat.kind === 'bot' ? 'desktop' : 'unknown';
    }
    return session;
  }

  normalizeRoomCode(code) {
    const normalized = String(code ?? '').trim().toUpperCase();
    if (!ROOM_CODE_PATTERN.test(normalized)) {
      throw new NotFoundError('Salle introuvable.');
    }
    return normalized;
  }

  generateRoomCode() {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
        code += ROOM_CODE_CHARS[randomInt(0, ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code) && !this.games.roomCodeExists?.(code)) return code;
    }
    throw new AppError('Impossible de générer un code de salle.', {
      status: 503,
      code: 'room_code_failed'
    });
  }

  findRoom(code) {
    const normalized = this.normalizeRoomCode(code);
    const room = this.rooms.get(normalized);
    if (!room) throw new NotFoundError('Salle introuvable.');
    return room;
  }

  loadSeedGame(userId, seedGameId) {
    const row = this.games.findById(seedGameId);
    if (!row) throw new NotFoundError('Partie sauvegardée introuvable.');
    if (row.mode !== 'bot') {
      throw new AppError('Seules les parties sauvegardées contre un bot peuvent être chargées.', {
        status: 400,
        code: 'invalid_seed'
      });
    }
    if (row.createdByUserId !== userId && row.whiteUserId !== userId && row.blackUserId !== userId) {
      throw new ForbiddenError('Cette partie sauvegardée ne vous appartient pas.');
    }
    if (!['paused', 'active'].includes(row.status)) {
      throw new ConflictError('Cette partie sauvegardée est terminée.');
    }
    if (row.groupId) {
      throw new ForbiddenError('Les parties de groupe ne peuvent pas être chargées.');
    }

    const sourceSession = this.sessions.get(row.id);
    if (sourceSession && sourceSession.status === 'active') {
      this.pauseSession(sourceSession, 'chargement_partie');
    }

    const playerColor = row.whiteUserId === userId ? 'w' : 'b';
    const opponentName = playerColor === 'w' ? row.blackName : row.whiteName;

    return {
      gameId: row.id,
      pgn: row.pgn,
      playerColor,
      label: row.title || `Partie contre ${opponentName}`
    };
  }

  roomPublic(room, identity = null) {
    if (room.session && room.session.status === 'active') {
      room.status = 'active';
    }

    const isCreator = Boolean(identity && this.identityMatches(room.creator, identity));
    const viewerColor = room.session && identity
      ? this.colorForIdentity(room.session, identity)
      : null;
    const creatorColor = room.session
      ? this.colorForIdentity(room.session, room.creator)
      : null;

    return {
      code: room.code,
      status: room.status,
      createdAt: room.createdAt,
      creator: {
        name: room.creator.name,
        isGuest: room.creator.kind === 'guest',
        color: creatorColor
      },
      settings: {
        colorPreference: room.colorPreference,
        effectiveColor: room.seed ? room.seed.playerColor : room.colorPreference,
        timeControl: {
          id: room.timeControl.id,
          label: room.timeControl.label,
          initialMs: room.timeControl.initialMs,
          incrementMs: room.timeControl.incrementMs
        },
        seed: room.seed
          ? {
              id: room.seed.gameId,
              label: room.seed.label,
              playerColor: room.seed.playerColor
            }
          : null
      },
      invitePath: `/room/${room.code}`,
      gameId: room.gameId,
      players: room.session
        ? {
            w: {
              name: room.session.players.w.name,
              kind: room.session.players.w.kind
            },
            b: {
              name: room.session.players.b.name,
              kind: room.session.players.b.kind
            }
          }
        : null,
      viewer: {
        isCreator,
        color: viewerColor,
        isPlayer: Boolean(viewerColor)
      },
      canJoin: room.status === 'waiting' && !isCreator
    };
  }

  colorForIdentity(session, identity) {
    if (!identity) return null;
    for (const color of ['w', 'b']) {
      const seat = session.players[color];
      if (!seat) continue;
      if (seat.kind === 'user' && identity.userId && seat.userId === identity.userId) {
        return color;
      }
      if (seat.kind === 'guest' && identity.guestId && seat.guestId === identity.guestId) {
        return color;
      }
    }
    return null;
  }

  canAccessRow(row, identity) {
    if (!row || !identity) return false;
    if (row.groupId) {
      if (!identity.userId) return false;
      return Boolean(this.groups?.findMember(row.groupId, identity.userId));
    }
    if (identity.userId) {
      if (
        row.createdByUserId === identity.userId ||
        row.whiteUserId === identity.userId ||
        row.blackUserId === identity.userId
      ) {
        return true;
      }
    }
    if (identity.guestId) {
      if (row.whiteGuestId === identity.guestId || row.blackGuestId === identity.guestId) {
        return true;
      }
    }
    return false;
  }

  seatPublic(seat) {
    return {
      kind: seat.kind,
      userId: seat.userId ?? null,
      name: seat.name,
      elo: seat.elo ?? null,
      platform: seat.platform ?? 'unknown',
      connected: seat.kind === 'bot' ? true : Boolean(seat.connected),
      reconnectDeadline: seat.disconnectDeadline ?? null
    };
  }

  publicGame(session) {
    const chess = session.chessGame.snapshot();
    return {
      id: session.id,
      mode: session.mode,
      status: session.status,
      playing: Boolean(session.playing),
      title: session.title,
      groupId: session.groupId ?? null,
      groupRated: Boolean(session.groupRated),
      roomCode: session.roomCode ?? null,
      createdAt: session.createdAt,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      fen: chess.fen,
      turn: chess.turn,
      moveNumber: chess.moveNumber,
      history: chess.history,
      lastMove: chess.lastMove,
      inCheck: chess.inCheck,
      checkSquare: chess.checkSquare,
      result: session.result ?? chess.result.result,
      resultReason: session.resultReason ?? chess.result.reason,
      winner: session.winner ?? chess.result.winner ?? winnerFromResult(session.result ?? chess.result.result),
      players: {
        w: this.seatPublic(session.players.w),
        b: this.seatPublic(session.players.b)
      },
      bot: session.bot
        ? {
            id: session.bot.id,
            name: session.bot.name,
            style: session.bot.style,
            level: session.bot.level,
            elo: session.bot.elo,
            symbolType: session.bot.symbolType ?? 'q',
            description: session.bot.description
          }
        : null,
      clocks: session.clocks
        ? {
            ...snapshotClock(session.clocks, performance.now()),
            turn: chess.turn
          }
        : null,
      elo: session.eloDeltas
        ? {
            applied: true,
            scope: session.groupId ? 'group' : 'global',
            ...session.eloDeltas
          }
        : null
    };
  }

  viewerForSession(session, identity) {
    const color = this.colorForIdentity(session, identity);
    const canSpectate = Boolean(
      session.groupId &&
      identity?.userId &&
      this.groups?.findMember(session.groupId, identity.userId)
    );
    return {
      color,
      isPlayer: Boolean(color),
      canSpectate: canSpectate && !color
    };
  }

  viewerForGame(gameId, identity) {
    const session = this.sessions.get(gameId);
    if (!session) return { color: null, isPlayer: false };
    return this.viewerForSession(session, identity);
  }

  eloForUser(row, userId) {
    if (!userId) return null;
    if (row.groupId) {
      const member = this.groups?.findMember(row.groupId, userId);
      if (member) return member.groupElo;
    }
    return this.users.findById(userId)?.elo ?? null;
  }

  buildBotSession(row) {
    const bot = getBotDefinition(row.botId) ?? {
      id: row.botId,
      name: botLabel(row, null),
      style: 'positional',
      level: 2,
      elo: null,
      description: ''
    };

    const whiteSeat =
      row.botColor === 'w'
        ? {
            kind: 'bot',
            userId: null,
            guestId: null,
            name: row.whiteName,
            elo: bot.elo,
            platform: 'desktop',
            connected: true
          }
        : {
            kind: 'user',
            userId: row.whiteUserId,
            guestId: null,
            name: row.whiteName,
            elo: this.eloForUser(row, row.whiteUserId),
            platform: 'unknown',
            connected: true
          };

    const blackSeat =
      row.botColor === 'b'
        ? {
            kind: 'bot',
            userId: null,
            guestId: null,
            name: row.blackName,
            elo: bot.elo,
            platform: 'desktop',
            connected: true
          }
        : {
            kind: 'user',
            userId: row.blackUserId,
            guestId: null,
            name: row.blackName,
            elo: this.eloForUser(row, row.blackUserId),
            platform: 'unknown',
            connected: true
          };

    return this.prepareSeats({
      id: row.id,
      mode: row.mode,
      status: row.status,
      title: row.title,
      roomCode: row.roomCode,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      createdByUserId: row.createdByUserId,
      groupId: row.groupId ?? null,
      groupRated: Boolean(row.groupRated),
      bot,
      botId: row.botId,
      botColor: row.botColor,
      chessGame: new ChessGame({ pgn: row.pgn }),
      players: { w: whiteSeat, b: blackSeat },
      result: row.result === '*' ? null : row.result,
      resultReason: row.resultReason,
      winner: winnerFromResult(row.result),
      botTimer: null,
      botThinking: false,
      playing: row.status === 'active',
      clocks: null
    });
  }

  buildMultiplayerSessionFromRow(row) {
    const buildSeat = (color) => {
      const userId = color === 'w' ? row.whiteUserId : row.blackUserId;
      const guestId = color === 'w' ? row.whiteGuestId : row.blackGuestId;
      const name = color === 'w' ? row.whiteName : row.blackName;

      if (row.botColor === color) {
        const bot = getBotDefinition(row.botId);
        return {
          kind: 'bot',
          userId: null,
          guestId: null,
          name,
          elo: bot?.elo ?? null,
          connected: true
        };
      }

      if (userId) {
        const user = this.users.findById(userId);
        return {
          kind: 'user',
          userId,
          guestId: null,
          name,
          elo: this.eloForUser(row, userId),
          connected: false
        };
      }

      return {
        kind: 'guest',
        userId: null,
        guestId: guestId ?? null,
        name,
        elo: null,
        connected: false
      };
    };

    const bot = row.botId ? getBotDefinition(row.botId) : null;
    const clocks = row.clockInitialMs
      ? {
          initialMs: row.clockInitialMs,
          incrementMs: row.clockIncrementMs,
          whiteMs: row.whiteMs,
          blackMs: row.blackMs,
          active: false
        }
      : null;

    return this.prepareSeats({
      id: row.id,
      mode: row.mode,
      status: row.status,
      title: row.title,
      roomCode: row.roomCode,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      createdByUserId: row.createdByUserId,
      groupId: row.groupId ?? null,
      groupRated: Boolean(row.groupRated),
      bot: bot
        ? {
            ...bot
          }
        : null,
      botId: row.botId,
      botColor: row.botColor,
      chessGame: new ChessGame({ pgn: row.pgn }),
      players: { w: buildSeat('w'), b: buildSeat('b') },
      result: row.result === '*' ? null : row.result,
      resultReason: row.resultReason,
      winner: winnerFromResult(row.result),
      botTimer: null,
      botThinking: false,
      playing: row.status === 'active',
      clocks,
      eloApplied: Boolean(row.eloApplied),
      eloDeltas: row.eloApplied
        ? {
            whiteBefore: row.eloWhiteBefore,
            blackBefore: row.eloBlackBefore,
            whiteDelta: row.eloWhiteDelta,
            blackDelta: row.eloBlackDelta,
            whiteAfter:
              row.eloWhiteBefore !== null && row.eloWhiteDelta !== null
                ? row.eloWhiteBefore + row.eloWhiteDelta
                : null,
            blackAfter:
              row.eloBlackBefore !== null && row.eloBlackDelta !== null
                ? row.eloBlackBefore + row.eloBlackDelta
                : null
          }
        : null
    });
  }

  buildSessionFromRow(row) {
    return row.mode === 'bot'
      ? this.buildBotSession(row)
      : this.buildMultiplayerSessionFromRow(row);
  }

  pauseSession(session, reason = 'pause') {
    if (session.status !== 'active') return;
    session.status = 'paused';
    this.cancelBotMove(session);
    this.persist(session);
    this.logger.info(`Partie ${session.id} mise en pause (${reason})`);
    this.emitToGame(session.id, 'game:state', this.publicGame(session));
  }

  cleanupSession(session) {
    if (this.sessions.get(session.id) === session) {
      this.sessions.delete(session.id);
    }
    this.cursorLastAt.delete(`${session.id}:w`);
    this.cursorLastAt.delete(`${session.id}:b`);
    this.cursorBuffer.delete(session.id);
  }

  scheduleRoomCleanup(room) {
    if (room.timer) clearTimeout(room.timer);
    room.timer = setTimeout(() => {
      room.timer = null;
      if (this.rooms.get(room.code) === room) {
        this.rooms.delete(room.code);
      }
    }, ROOM_TTL_MS);
    room.timer.unref?.();
  }

  pauseUserBotGames(userId) {
    for (const session of this.sessions.values()) {
      if (session.mode !== 'bot' || session.status !== 'active') continue;
      const humanSeat =
        session.players.w.kind === 'user' && session.players.w.userId === userId
          ? session.players.w
          : session.players.b.kind === 'user' && session.players.b.userId === userId
            ? session.players.b
            : null;
      if (humanSeat) this.pauseSession(session, 'déconnexion');
    }
  }

  pauseBotGameOnEmpty(gameId) {
    const session = this.sessions.get(gameId);
    if (session && session.mode === 'bot' && session.status === 'active') {
      this.pauseSession(session, 'déconnexion');
    }
  }

  playerDescriptor(gameId, identity) {
    const session = this.sessions.get(gameId);
    if (!session) return null;
    const color = this.colorForIdentity(session, identity);
    if (!color) return null;
    return {
      color,
      label: session.players[color].name,
      kind: session.players[color].kind
    };
  }

  playerJoinedSeat(gameId, identity, socketId, serverPlatform = 'unknown') {
    const session = this.sessions.get(gameId);
    if (!session) return null;
    const color = this.colorForIdentity(session, identity);
    if (!color) return null;

    const seat = session.players[color];
    seat.sockets.add(socketId);
    seat.connected = true;
    seat.disconnectDeadline = null;
    seat.platform = resolvePlatform({ serverPlatform });
    if (seat.disconnectTimer) {
      clearTimeout(seat.disconnectTimer);
      seat.disconnectTimer = null;
    }

    this.activateSession(session);
    this.emitToGame(gameId, 'game:state', this.publicGame(session));
    return this.publicGame(session);
  }

  setSeatPlatform(gameId, identity, { serverPlatform, hint } = {}) {
    const session = this.sessions.get(gameId);
    if (!session) return null;
    const color = this.colorForIdentity(session, identity);
    if (!color) return null;

    const platform = resolvePlatform({
      serverPlatform,
      hint,
      strict: session.mode === 'ranked'
    });

    const seat = session.players[color];
    if (seat.platform === platform) return this.publicGame(session);

    seat.platform = platform;
    this.emitToGame(gameId, 'game:state', this.publicGame(session));
    return this.publicGame(session);
  }

  playerLeftSeat(gameId, identity, socketId) {
    const session = this.sessions.get(gameId);
    if (!session) return;
    const color = this.colorForIdentity(session, identity);
    if (!color) return;

    const seat = session.players[color];
    seat.sockets.delete(socketId);
    if (seat.sockets.size > 0) return;

    seat.connected = false;

    if (session.mode === 'bot') {
      this.pauseSession(session, 'déconnexion');
      return;
    }

    if (session.status !== 'active') return;

    if (!session.playing) {
      this.emitToGame(gameId, 'game:state', this.publicGame(session));
      return;
    }

    seat.disconnectDeadline = Date.now() + this.config.disconnectGraceMs;
    if (seat.disconnectTimer) clearTimeout(seat.disconnectTimer);
    seat.disconnectTimer = setTimeout(() => {
      seat.disconnectTimer = null;
      this.handleDisconnectTimeout(session, color);
    }, this.config.disconnectGraceMs);
    seat.disconnectTimer.unref?.();

    this.logger.alert(
      `${seat.name} déconnecté de la partie ${gameId}; forfait dans ${Math.round(
        this.config.disconnectGraceMs / 1000
      )} s`
    );
    this.emitToGame(gameId, 'game:state', this.publicGame(session));
  }

  handleDisconnectTimeout(session, color) {
    if (session.status !== 'active') return;
    const seat = session.players[color];
    if (seat.connected) return;
    seat.disconnectDeadline = null;

    const otherColor = oppositeColor(color);
    if (!session.players[otherColor].connected) {
      this.abortSession(session, 'both_disconnected');
      return;
    }

    const result = otherColor === 'w' ? '1-0' : '0-1';
    this.finishSession(session, {
      result,
      reason: 'disconnect',
      winner: otherColor
    });
  }

  clearDisconnectTimers(session) {
    for (const color of ['w', 'b']) {
      const seat = session.players[color];
      if (!seat) continue;
      if (seat.disconnectTimer) {
        clearTimeout(seat.disconnectTimer);
        seat.disconnectTimer = null;
      }
      seat.disconnectDeadline = null;
    }
  }

  setStartTimer(session, duration = START_TIMEOUT_MS) {
    if (session.startTimer) clearTimeout(session.startTimer);
    session.startTimer = setTimeout(() => {
      session.startTimer = null;
      if (!session.playing && session.status === 'active') {
        this.abortSession(session, 'start_timeout');
      }
    }, duration);
    session.startTimer.unref?.();
  }

  clearStartTimer(session) {
    if (session.startTimer) {
      clearTimeout(session.startTimer);
      session.startTimer = null;
    }
  }

  activateSession(session) {
    if (session.playing || session.status !== 'active') return;
    if (!session.players.w.connected || !session.players.b.connected) return;

    session.playing = true;
    this.clearStartTimer(session);

    if (session.clocks) {
      const now = performance.now();
      startClock(session.clocks, now, session.chessGame.turn());
      session.clocks.lastBroadcastAt = now;
    }

    this.logger.info(`Partie ${session.id} commence, deux joueurs connectes`);
    this.emitToGame(session.id, 'game:state', this.publicGame(session));
  }

  hasActiveHumanGame(userId) {
    if (!userId) return false;
    for (const session of this.sessions.values()) {
      if (session.mode === 'bot' || session.status !== 'active') continue;
      if (
        (session.players.w.kind === 'user' && session.players.w.userId === userId) ||
        (session.players.b.kind === 'user' && session.players.b.userId === userId)
      ) {
        return true;
      }
    }
    return false;
  }

  hasActiveGameForIdentity(identity) {
    if (!identity) return false;
    for (const session of this.sessions.values()) {
      if (session.mode === 'bot' || session.status !== 'active') continue;
      if (this.colorForIdentity(session, identity)) return true;
    }
    return false;
  }

  createHumanGame({ mode, players }) {
    if (!['ranked', 'training'].includes(mode)) {
      throw new AppError('Mode de partie invalide.', { status: 400, code: 'invalid_mode' });
    }
    if (!Array.isArray(players) || players.length !== 2) {
      throw new AppError('Deux joueurs sont requis.', { status: 400, code: 'invalid_players' });
    }
    if (players[0].id === players[1].id) {
      throw new ConflictError('Un joueur ne peut pas jouer contre lui-même.');
    }
    for (const player of players) {
      if (this.hasActiveHumanGame(player.id)) {
        throw new ConflictError('Ce joueur a déjà une partie en cours.');
      }
    }

    const white = players[randomInt(0, 2)];
    const black = players[0].id === white.id ? players[1] : players[0];
    const id = randomUUID();
    const now = this.now();
    const iso = now.toISOString();
    const clock = mode === 'ranked'
      ? createClock(this.config.rankedInitialMs, this.config.rankedIncrementMs)
      : null;

    const chessGame = new ChessGame({
      headers: {
        Event: mode === 'ranked' ? 'Fast Chess - Classe' : 'Fast Chess - Entrainement',
        Site: `/game/${id}`,
        Date: pgnDate(now),
        White: white.displayName,
        Black: black.displayName,
        WhiteElo: white.elo,
        BlackElo: black.elo,
        TimeControl: clock ? timeControlLabel(clock) : '-',
        Result: '*'
      }
    });
    const chess = chessGame.snapshot();

    this.games.create({
      id,
      mode,
      status: 'active',
      createdByUserId: null,
      whiteUserId: white.id,
      blackUserId: black.id,
      whiteName: white.displayName,
      blackName: black.displayName,
      botId: null,
      botColor: null,
      clockInitialMs: clock?.initialMs ?? null,
      clockIncrementMs: clock?.incrementMs ?? 0,
      whiteMs: clock?.whiteMs ?? null,
      blackMs: clock?.blackMs ?? null,
      turn: chess.turn,
      fen: chess.fen,
      pgn: chess.pgn,
      moves: chess.history,
      result: '*',
      createdAt: iso,
      updatedAt: iso,
      startedAt: iso
    });

    const session = this.prepareSeats({
      id,
      mode,
      status: 'active',
      playing: false,
      title: null,
      roomCode: null,
      createdAt: iso,
      startedAt: iso,
      endedAt: null,
      createdByUserId: null,
      bot: null,
      botId: null,
      botColor: null,
      chessGame,
      players: {
        w: this.newSeat({
          kind: 'user',
          userId: white.id,
          guestId: null,
          name: white.displayName,
          elo: white.elo
        }),
        b: this.newSeat({
          kind: 'user',
          userId: black.id,
          guestId: null,
          name: black.displayName,
          elo: black.elo
        })
      },
      result: null,
      resultReason: null,
      winner: null,
      botTimer: null,
      botThinking: false,
      clocks: clock,
      startTimer: null,
      eloDeltas: null,
      eloApplied: false
    });

    this.sessions.set(id, session);
    this.setStartTimer(session);

    this.logger.info(
      `Partie ${mode} créée: ${white.displayName} (Blancs) contre ${black.displayName} (Noirs)`
    );

    return {
      game: this.publicGame(session),
      colors: {
        [white.id]: 'w',
        [black.id]: 'b'
      }
    };
  }

  tickClocks() {
    const now = performance.now();

    for (const session of this.sessions.values()) {
      if (session.status !== 'active' || !session.playing || !session.clocks?.active) continue;

      const turn = session.chessGame.turn();
      if (isExpired(session.clocks, turn, now)) {
        this.handleTimeout(session, turn);
        continue;
      }

      if (now - (session.clocks.lastBroadcastAt ?? 0) >= 1000) {
        session.clocks.lastBroadcastAt = now;
        this.emitToGame(session.id, 'game:clock', {
          ...snapshotClock(session.clocks, now),
          turn
        });
      }
    }
  }

  handleTimeout(session, color) {
    if (session.status !== 'active') return;
    const winner = oppositeColor(color);
    const result = winner === 'w' ? '1-0' : '0-1';
    this.finishSession(session, { result, reason: 'timeout', winner });
  }

  applyEloIfNeeded(session) {
    if (session.mode !== 'ranked' || session.eloApplied) return;
    if (!session.result || session.result === '*') return;

    const whiteUserId = session.players.w.userId;
    const blackUserId = session.players.b.userId;
    if (!whiteUserId || !blackUserId) return;

    const white = this.users.findById(whiteUserId);
    const black = this.users.findById(blackUserId);
    if (!white || !black) return;

    const calculation = calculateElo({
      whiteElo: white.elo,
      blackElo: black.elo,
      result: session.result,
      kFactor: this.config.eloK
    });

    const whiteAfter = white.elo + calculation.whiteDelta;
    const blackAfter = black.elo + calculation.blackDelta;

    this.games.applyElo({
      gameId: session.id,
      whiteUserId,
      blackUserId,
      whiteBefore: white.elo,
      blackBefore: black.elo,
      whiteDelta: calculation.whiteDelta,
      blackDelta: calculation.blackDelta,
      whiteAfter,
      blackAfter,
      updatedAt: this.now().toISOString()
    });

    session.eloApplied = true;
    session.eloDeltas = {
      whiteBefore: white.elo,
      blackBefore: black.elo,
      whiteDelta: calculation.whiteDelta,
      blackDelta: calculation.blackDelta,
      whiteAfter,
      blackAfter
    };
    session.players.w.elo = whiteAfter;
    session.players.b.elo = blackAfter;

    this.logger.info(
      `ELO ${session.id}: ${white.displayName} ${white.elo}->${whiteAfter} (${calculation.whiteDelta}), ${black.displayName} ${black.elo}->${blackAfter} (${calculation.blackDelta})`
    );
  }

  applyGroupResult(session) {
    if (session.groupStatsApplied) return;
    if (!session.result || session.result === '*') return;
    if (
      session.players.w.kind !== 'user' ||
      session.players.b.kind !== 'user' ||
      session.bot
    ) {
      session.groupStatsApplied = true;
      return;
    }

    const whiteMember = session.players.w.userId
      ? this.groups?.findMember(session.groupId, session.players.w.userId)
      : null;
    const blackMember = session.players.b.userId
      ? this.groups?.findMember(session.groupId, session.players.b.userId)
      : null;
    if (!whiteMember && !blackMember) {
      session.groupStatsApplied = true;
      return;
    }

    const group = this.groups?.findById(session.groupId);
    const whiteOutcome =
      session.result === '1/2-1/2'
        ? 'draw'
        : session.result === '1-0'
          ? 'win'
          : 'loss';
    const blackOutcome =
      whiteOutcome === 'draw' ? 'draw' : whiteOutcome === 'win' ? 'loss' : 'win';

    let whiteBefore = whiteMember?.groupElo ?? group?.initialElo ?? 0;
    let blackBefore = blackMember?.groupElo ?? group?.initialElo ?? 0;
    let whiteAfter = whiteBefore;
    let blackAfter = blackBefore;
    let whiteDelta = 0;
    let blackDelta = 0;
    let rated = false;

    if (session.groupRated && whiteMember && blackMember && group) {
      const calculation = calculateElo({
        whiteElo: whiteMember.groupElo,
        blackElo: blackMember.groupElo,
        result: session.result,
        kFactor: group.kFactor
      });
      whiteDelta = calculation.whiteDelta;
      blackDelta = calculation.blackDelta;
      whiteAfter = whiteMember.groupElo + whiteDelta;
      blackAfter = blackMember.groupElo + blackDelta;
      whiteBefore = whiteMember.groupElo;
      blackBefore = blackMember.groupElo;
      rated = true;
    }

    this.games.recordGroupResult({
      gameId: session.id,
      whiteMemberId: whiteMember?.memberId ?? null,
      blackMemberId: blackMember?.memberId ?? null,
      rated,
      whiteOutcome,
      blackOutcome,
      whiteBefore: rated ? whiteBefore : null,
      blackBefore: rated ? blackBefore : null,
      whiteAfter: rated ? whiteAfter : null,
      blackAfter: rated ? blackAfter : null,
      whiteDelta: rated ? whiteDelta : null,
      blackDelta: rated ? blackDelta : null,
      updatedAt: this.now().toISOString()
    });

    if (rated) {
      session.eloApplied = true;
      session.eloDeltas = {
        whiteBefore,
        blackBefore,
        whiteDelta,
        blackDelta,
        whiteAfter,
        blackAfter
      };
      session.players.w.elo = whiteAfter;
      session.players.b.elo = blackAfter;
    }

    session.groupStatsApplied = true;
  }

  async createBotGame(user, { botId, color = 'random', groupId = null, groupRated = false } = {}) {
    if (!user) throw new ForbiddenError();
    const bot = getBotDefinition(botId);
    if (!bot) throw new NotFoundError('Bot introuvable.');

    const requestedColor = VALID_BOT_COLORS.has(color) ? color : 'random';
    const humanColor = requestedColor === 'random' ? (randomInt(0, 2) === 0 ? 'w' : 'b') : requestedColor;
    const botColor = oppositeColor(humanColor);
    const id = randomUUID();
    const now = this.now();
    const iso = now.toISOString();

    for (const session of this.sessions.values()) {
      if (
        session.mode === 'bot' &&
        session.status === 'active' &&
        session.createdByUserId === user.id
      ) {
        this.pauseSession(session, 'nouvelle_partie');
      }
    }

    const whiteName = humanColor === 'w' ? user.displayName : bot.name;
    const blackName = humanColor === 'b' ? user.displayName : bot.name;

    const chessGame = new ChessGame({
      headers: {
        Event: 'Fast Chess - Entrainement',
        Site: `/game/${id}`,
        Date: pgnDate(now),
        White: whiteName,
        Black: blackName,
        WhiteElo: humanColor === 'w' ? user.elo : bot.elo,
        BlackElo: humanColor === 'b' ? user.elo : bot.elo,
        TimeControl: '-',
        Result: '*'
      }
    });

    const chess = chessGame.snapshot();

    const row = this.games.create({
      id,
      mode: 'bot',
      status: 'active',
      createdByUserId: user.id,
      whiteUserId: humanColor === 'w' ? user.id : null,
      blackUserId: humanColor === 'b' ? user.id : null,
      whiteName,
      blackName,
      botId: bot.id,
      botColor,
      clockInitialMs: null,
      clockIncrementMs: 0,
      turn: chess.turn,
      fen: chess.fen,
      pgn: chess.pgn,
      moves: chess.history,
      result: '*',
      seedGameId: null,
      groupId,
      groupRated: Boolean(groupId && groupRated),
      createdAt: iso,
      updatedAt: iso,
      startedAt: iso
    });

    const session = this.buildBotSession(row);
    session.groupStatsApplied = false;
    session.chessGame = chessGame;
    const humanElo = this.eloForUser(row, user.id);
    const humanSeat = this.newSeat({
      kind: 'user',
      userId: user.id,
      guestId: null,
      name: user.displayName,
      elo: humanElo
    });
    humanSeat.connected = true;
    const botSeat = this.newSeat({
      kind: 'bot',
      name: bot.name,
      elo: bot.elo,
      platform: 'desktop'
    });
    botSeat.connected = true;
    session.players = {
      w: humanColor === 'w' ? humanSeat : botSeat,
      b: humanColor === 'b' ? humanSeat : botSeat
    };
    this.prepareSeats(session);
    this.sessions.set(id, session);

    this.logger.info(`Partie d'entraînement créée: ${user.displayName} contre ${bot.name}`);

    if (this.isBotTurn(session)) {
      this.scheduleBotMove(session);
    }

    return this.publicGame(session);
  }

  resumeBotGame(user, gameId) {
    if (!user) throw new ForbiddenError();

    const existing = this.sessions.get(gameId);
    if (existing) {
      if (existing.createdByUserId !== user.id && this.colorForIdentity(existing, { userId: user.id }) === null) {
        throw new ForbiddenError('Cette partie ne vous appartient pas.');
      }
      if (existing.status === 'finished' || existing.status === 'aborted') {
        throw new ConflictError('Cette partie est terminée.');
      }
      if (existing.status === 'paused') {
        existing.status = 'active';
        this.games.setStatus(gameId, 'active', this.now().toISOString());
        this.logger.info(`Partie ${gameId} reprise`);
        if (this.isBotTurn(existing)) this.scheduleBotMove(existing);
      }
      return this.publicGame(existing);
    }

    const row = this.games.findById(gameId);
    if (!row) throw new NotFoundError('Partie introuvable.');
    if (row.mode !== 'bot') throw new AppError('Cette partie ne peut pas être reprise ici.', {
      status: 400,
      code: 'not_resumable'
    });
    if (row.createdByUserId !== user.id && row.whiteUserId !== user.id && row.blackUserId !== user.id) {
      throw new ForbiddenError('Cette partie ne vous appartient pas.');
    }
    if (!['paused', 'active'].includes(row.status)) {
      throw new ConflictError('Cette partie est terminée.');
    }

    const session = this.buildBotSession(row);
    session.status = 'active';
    this.games.setStatus(gameId, 'active', this.now().toISOString());
    this.sessions.set(gameId, session);

    this.logger.info(`Partie ${gameId} rechargee depuis la base`);

    if (this.isBotTurn(session)) this.scheduleBotMove(session);

    return this.publicGame(session);
  }

  createCustomRoom(identity, { color = 'w', timeControl = '10+0', seedGameId = null } = {}) {
    const profile = this.identityProfile(identity);
    if (this.hasActiveGameForIdentity(profile)) {
      throw new ConflictError('Vous avez déjà une partie en cours.');
    }
    if (!VALID_CUSTOM_COLORS.has(color)) {
      throw new AppError('Couleur invalide.', { status: 400, code: 'invalid_color' });
    }

    const control = CUSTOM_TIME_CONTROLS.find((entry) => entry.id === timeControl);
    if (!control) {
      throw new AppError('Cadence invalide.', { status: 400, code: 'invalid_time_control' });
    }

    let seed = null;
    if (seedGameId) {
      if (profile.kind !== 'user') {
        throw new ForbiddenError('Connectez-vous pour charger une partie sauvegardée.');
      }
      seed = this.loadSeedGame(profile.userId, seedGameId);
    }

    const code = this.generateRoomCode();
    const nowIso = this.now().toISOString();
    const room = {
      code,
      createdAt: nowIso,
      creator: {
        kind: profile.kind,
        userId: profile.userId,
        guestId: profile.guestId,
        name: profile.name,
        elo: profile.elo
      },
      colorPreference: color,
      timeControl: control,
      seed,
      status: 'waiting',
      gameId: null,
      session: null,
      expiresAt: Date.now() + ROOM_TTL_MS,
      timer: null
    };

    room.timer = setTimeout(() => {
      if (room.status !== 'waiting') return;
      this.rooms.delete(room.code);
      room.status = 'expired';
      this.logger.info(`Salle personnalisée expirée: ${room.code}`);
    }, ROOM_TTL_MS);
    room.timer.unref?.();

    this.rooms.set(code, room);
    this.logger.info(`Salle personnalisée créée: ${code} par ${profile.name}`);

    return this.roomPublic(room, identity);
  }

  getCustomRoom(code, identity) {
    const room = this.findRoom(code);
    return this.roomPublic(room, identity);
  }

  cancelCustomRoom(code, identity) {
    const room = this.rooms.get(this.normalizeRoomCode(code));
    if (!room) return false;
    if (!this.identityMatches(room.creator, identity)) {
      throw new ForbiddenError('Seul le créateur peut annuler cette salle.');
    }
    if (room.status !== 'waiting') return false;

    if (room.timer) {
      clearTimeout(room.timer);
      room.timer = null;
    }
    room.status = 'cancelled';
    this.rooms.delete(room.code);
    this.logger.info(`Salle personnalisée annulée: ${room.code}`);
    return true;
  }

  updateCustomRoom(code, identity, patch = {}) {
    const room = this.findRoom(code);
    if (!this.identityMatches(room.creator, identity)) {
      throw new ForbiddenError('Seul le créateur peut modifier cette salle.');
    }
    if (room.status !== 'waiting') {
      throw new ConflictError('Les réglages sont verrouillés une fois la partie commencée.');
    }

    if (patch.color !== undefined) {
      if (!VALID_CUSTOM_COLORS.has(patch.color)) {
        throw new AppError('Couleur invalide.', { status: 400, code: 'invalid_color' });
      }
      room.colorPreference = patch.color;
    }

    if (patch.timeControl !== undefined) {
      const control = CUSTOM_TIME_CONTROLS.find((entry) => entry.id === patch.timeControl);
      if (!control) {
        throw new AppError('Cadence invalide.', { status: 400, code: 'invalid_time_control' });
      }
      room.timeControl = control;
    }

    if (patch.seedGameId !== undefined) {
      if (!patch.seedGameId) {
        room.seed = null;
      } else {
        if (room.creator.kind !== 'user') {
          throw new ForbiddenError('Connectez-vous pour charger une partie sauvegardée.');
        }
        room.seed = this.loadSeedGame(room.creator.userId, patch.seedGameId);
      }
    }

    return this.roomPublic(room, identity);
  }

  joinCustomRoom(code, identity) {
    const room = this.findRoom(code);
    const joiner = this.identityProfile(identity);

    if (this.identityMatches(room.creator, identity)) {
      throw new ConflictError('Vous etes déjà le créateur de cette salle.');
    }
    if (room.status !== 'waiting' || room.gameId) {
      throw new ConflictError('Cette partie a déjà commence ou est terminée.');
    }
    if (this.hasActiveGameForIdentity(joiner)) {
      throw new ConflictError('Vous avez déjà une partie en cours.');
    }
    if (this.hasActiveGameForIdentity(room.creator)) {
      throw new ConflictError('Le créateur a déjà une partie en cours.');
    }

    const creator = {
      kind: room.creator.kind,
      userId: room.creator.userId,
      guestId: room.creator.guestId,
      name: room.creator.name,
      elo: room.creator.elo
    };

    let creatorColor = room.seed
      ? room.seed.playerColor
      : room.colorPreference === 'random'
        ? randomInt(0, 2) === 0
          ? 'w'
          : 'b'
        : room.colorPreference;
    const joinerColor = oppositeColor(creatorColor);

    const seats = {
      w: creatorColor === 'w' ? creator : joiner,
      b: creatorColor === 'w' ? joiner : creator
    };
    const whiteName = seats.w.name;
    const blackName = seats.b.name;

    const id = randomUUID();
    const now = this.now();
    const iso = now.toISOString();

    let chessGame;
    if (room.seed) {
      chessGame = new ChessGame({ pgn: room.seed.pgn });
      if (chessGame.isGameOver()) {
        throw new ConflictError('La partie sauvegardée sélectionnée est terminée.');
      }
    } else {
      chessGame = new ChessGame();
    }

    chessGame.setHeaders({
      Event: 'Fast Chess - Personnalisée',
      Site: `/game/${id}`,
      Date: pgnDate(now),
      White: whiteName,
      Black: blackName,
      WhiteElo: seats.w.elo ?? undefined,
      BlackElo: seats.b.elo ?? undefined,
      TimeControl: timeControlLabel(room.timeControl),
      Result: '*'
    });
    chessGame.setResult('*');

    const chess = chessGame.snapshot();

    const row = this.games.create({
      id,
      mode: 'custom',
      status: 'active',
      roomCode: code,
      createdByUserId: creator.kind === 'user' ? creator.userId : null,
      whiteUserId: seats.w.kind === 'user' ? seats.w.userId : null,
      blackUserId: seats.b.kind === 'user' ? seats.b.userId : null,
      whiteGuestId: seats.w.kind === 'guest' ? seats.w.guestId : null,
      blackGuestId: seats.b.kind === 'guest' ? seats.b.guestId : null,
      whiteName,
      blackName,
      botId: null,
      botColor: null,
      clockInitialMs: room.timeControl.initialMs,
      clockIncrementMs: room.timeControl.incrementMs,
      whiteMs: room.timeControl.initialMs,
      blackMs: room.timeControl.initialMs,
      turn: chess.turn,
      fen: chess.fen,
      pgn: chess.pgn,
      moves: chess.history,
      result: '*',
      seedGameId: room.seed?.gameId ?? null,
      createdAt: iso,
      updatedAt: iso,
      startedAt: iso
    });

    const session = this.prepareSeats({
      id,
      mode: 'custom',
      status: 'active',
      playing: false,
      title: null,
      roomCode: code,
      createdAt: iso,
      startedAt: iso,
      endedAt: null,
      createdByUserId: creator.kind === 'user' ? creator.userId : null,
      bot: null,
      botId: null,
      botColor: null,
      chessGame,
      players: {
        w: this.newSeat(seats.w),
        b: this.newSeat(seats.b)
      },
      result: null,
      resultReason: null,
      winner: null,
      botTimer: null,
      botThinking: false,
      clocks: createClock(room.timeControl.initialMs, room.timeControl.incrementMs),
      startTimer: null,
      eloDeltas: null,
      eloApplied: false
    });

    this.sessions.set(id, session);
    this.setStartTimer(session);
    room.status = 'active';
    room.gameId = id;
    room.session = session;
    if (room.timer) {
      clearTimeout(room.timer);
      room.timer = null;
    }

    this.logger.info(
      `Partie personnalisée ${code} démarrée: ${whiteName} contre ${blackName}`
    );

    return {
      game: this.publicGame(session),
      viewer: this.viewerForSession(session, identity),
      room: this.roomPublic(room, identity)
    };
  }

  getGameForIdentity(gameId, identity) {
    if (!identity) throw new ForbiddenError();

    const session = this.sessions.get(gameId);
    if (session) {
      if (!this.canAccessRow(
        {
          createdByUserId: session.createdByUserId,
          groupId: session.groupId ?? null,
          whiteUserId: session.players.w.userId ?? null,
          blackUserId: session.players.b.userId ?? null,
          whiteGuestId: session.players.w.guestId ?? null,
          blackGuestId: session.players.b.guestId ?? null
        },
        identity
      )) {
        throw new ForbiddenError('Vous n’avez pas accès à cette partie.');
      }
      return {
        game: this.publicGame(session),
        viewer: this.viewerForSession(session, identity)
      };
    }

    const row = this.games.findById(gameId);
    if (!row) throw new NotFoundError('Partie introuvable.');
    if (!this.canAccessRow(row, identity)) {
      throw new ForbiddenError('Vous n’avez pas accès à cette partie.');
    }
    if (row.groupId && row.status === 'waiting') {
      throw new ConflictError("La partie n'a pas encore commencé.");
    }

    const sessionFromRow = this.buildSessionFromRow(row);
    return {
      game: this.publicGame(sessionFromRow),
      viewer: this.viewerForSession(sessionFromRow, identity)
    };
  }

  isBotTurn(session) {
    return (
      session.mode === 'bot' &&
      session.status === 'active' &&
      Boolean(session.botColor) &&
      session.chessGame.turn() === session.botColor
    );
  }

  cancelBotMove(session) {
    session.botGeneration = (session.botGeneration ?? 0) + 1;
    if (session.botTimer) {
      clearTimeout(session.botTimer);
      session.botTimer = null;
    }
    session.botThinking = false;
  }

  scheduleBotMove(session) {
    if (!this.isBotTurn(session) || session.botTimer || session.botThinking) return;
    if (!this.botPool) {
      this.logger.error('Aucun pool de bots disponible pour jouer le coup.');
      return;
    }

    session.botThinking = false;
    const generation = session.botGeneration ?? 0;
    session.botTimer = setTimeout(() => {
      session.botTimer = null;
      void this.playBotMove(session, generation);
    }, this.config.bots.moveDelayMs);
  }

  async playBotMove(session, generation = session.botGeneration ?? 0) {
    if (!this.isBotTurn(session)) return;
    if ((session.botGeneration ?? 0) !== generation) return;
    session.botThinking = true;

    let result = null;
    try {
      result = await this.botPool.run(
        {
          fen: session.chessGame.fen(),
          style: session.bot.style,
          level: session.bot.level,
          maxThinkMs: this.config.bots.maxThinkMs
        },
        { timeoutMs: this.config.bots.maxThinkMs + 3000 }
      );
    } catch (error) {
      this.logger.error(`Le bot ${session.bot.name} a échoué, coup de secours aléatoire`, error);
    }

    if (this.sessions.get(session.id) !== session) return;
    if ((session.botGeneration ?? 0) !== generation) return;
    session.botThinking = false;

    if (session.status !== 'active' || !this.isBotTurn(session)) return;

    let move = null;
    if (result) {
      try {
        move = session.chessGame.applyMove(result);
      } catch (error) {
        this.logger.error('Le bot a produit un coup illégal, coup de secours aléatoire', error);
      }
    }

    if (!move) {
      const legal = session.chessGame.legalMoves();
      if (legal.length === 0) {
        this.finalizeFromChess(session);
        return;
      }
      const fallback = legal[Math.floor(Math.random() * legal.length)];
      try {
        move = session.chessGame.applyMove(fallback);
      } catch (error) {
        this.logger.error('Impossible de jouer le coup de secours du bot', error);
        return;
      }
    }

    this.afterMove(session, move);
  }

  applyMove({ gameId, identity, from, to, promotion }) {
    const session = this.requireSession(gameId);
    if (!identity) throw new ForbiddenError();
    if (session.status !== 'active') {
      throw new ConflictError("La partie n'est pas active.");
    }
    if (!session.playing) {
      throw new ConflictError("La partie n'a pas encore commence.");
    }

    const color = this.colorForIdentity(session, identity);
    if (!color) throw new ForbiddenError('Vous ne participez pas à cette partie.');
    if (session.players[color].kind === 'bot') {
      throw new ForbiddenError('Ce siege est controle par le bot.');
    }
    if (session.chessGame.turn() !== color) {
      throw new ChessMoveError("Ce n'est pas votre tour.", { code: 'not_your_turn' });
    }

    const now = performance.now();
    if (session.clocks?.active && isExpired(session.clocks, color, now)) {
      this.handleTimeout(session, color);
      throw new ConflictError('Temps ecoule.');
    }

    const move = session.chessGame.applyMove({ from, to, promotion });

    if (session.clocks) {
      const clockResult = consumeMove(session.clocks, color, now);
      if (clockResult.timedOut) {
        this.handleTimeout(session, color);
        throw new ConflictError('Temps ecoule.');
      }
    }

    this.afterMove(session, move);
    return this.publicGame(session);
  }

  afterMove(session, move) {
    const outcome = session.chessGame.getResult();

    if (outcome.result !== '*') {
      this.finishSession(session, {
        result: outcome.result,
        reason: outcome.reason,
        winner: outcome.winner
      });
      return;
    }

    this.persist(session);
    this.emitToGame(session.id, 'game:state', this.publicGame(session));

    if (this.isBotTurn(session)) {
      this.scheduleBotMove(session);
    }
  }

  finalizeFromChess(session) {
    const outcome = session.chessGame.getResult();
    if (outcome.result === '*') {
      this.pauseSession(session, 'position_finale_inconnue');
      return;
    }
    this.finishSession(session, {
      result: outcome.result,
      reason: outcome.reason,
      winner: outcome.winner
    });
  }

  finishSession(session, { result, reason, winner }) {
    if (session.status === 'finished' || session.status === 'aborted') return;

    this.cancelBotMove(session);
    this.clearStartTimer(session);
    this.clearDisconnectTimers(session);

    if (session.clocks) {
      const now = performance.now();
      if (session.clocks.active) {
        session.clocks.whiteMs = remainingFor(session.clocks, 'w', now);
        session.clocks.blackMs = remainingFor(session.clocks, 'b', now);
      }
      stopClock(session.clocks);
    }

    session.status = 'finished';
    session.result = result;
    session.resultReason = reason;
    session.winner = winner;
    session.endedAt = this.now().toISOString();
    session.chessGame.setResult(result);
    this.persist(session, { endedAt: session.endedAt });
    this.flushCursors();
    if (session.groupId) {
      this.applyGroupResult(session);
    } else {
      this.applyEloIfNeeded(session);
    }

    if (session.roomCode) {
      const room = this.rooms.get(session.roomCode);
      if (room) {
        room.status = 'finished';
        this.scheduleRoomCleanup(room);
      }
    }

    this.emitToGame(session.id, 'game:state', this.publicGame(session));

    const winnerLabel =
      winner === 'w'
        ? session.players.w.name
        : winner === 'b'
          ? session.players.b.name
          : 'aucun vainqueur';
    this.logger.info(
      `Partie ${session.id} terminée: ${result} (${reason}), ${winnerLabel}`
    );
    this.cleanupSession(session);
  }

  abortSession(session, reason) {
    if (session.status === 'finished' || session.status === 'aborted') return;

    this.cancelBotMove(session);
    this.clearStartTimer(session);
    this.clearDisconnectTimers(session);
    if (session.clocks) {
      if (session.clocks.active) {
        const now = performance.now();
        session.clocks.whiteMs = remainingFor(session.clocks, 'w', now);
        session.clocks.blackMs = remainingFor(session.clocks, 'b', now);
      }
      stopClock(session.clocks);
    }
    session.status = 'aborted';
    session.result = '*';
    session.resultReason = reason;
    session.winner = null;
    session.endedAt = this.now().toISOString();
    this.persist(session, { endedAt: session.endedAt });
    this.flushCursors();

    if (session.roomCode) {
      const room = this.rooms.get(session.roomCode);
      if (room) {
        room.status = 'finished';
        this.scheduleRoomCleanup(room);
      }
    }

    this.emitToGame(session.id, 'game:state', this.publicGame(session));
    this.logger.alert(`Partie ${session.id} annulée (${reason})`);
    this.cleanupSession(session);
  }

  resign({ gameId, identity }) {
    const session = this.requireSession(gameId);
    if (!identity) throw new ForbiddenError();
    if (session.status !== 'active') {
      throw new ConflictError("La partie n'est pas active.");
    }

    const color = this.colorForIdentity(session, identity);
    if (!color) throw new ForbiddenError('Vous ne participez pas à cette partie.');

    const winner = oppositeColor(color);
    const result = winner === 'w' ? '1-0' : '0-1';

    this.finishSession(session, {
      result,
      reason: 'resignation',
      winner
    });

    return this.publicGame(session);
  }

  persist(session, { endedAt = null } = {}) {
    const chess = session.chessGame.snapshot();
    const clock = session.clocks ? snapshotClock(session.clocks, performance.now()) : null;
    this.games.saveState(session.id, {
      status: session.status,
      fen: chess.fen,
      pgn: chess.pgn,
      moves: chess.history,
      turn: chess.turn,
      whiteMs: clock?.whiteMs ?? null,
      blackMs: clock?.blackMs ?? null,
      result: session.result ?? chess.result.result,
      resultReason: session.resultReason ?? chess.result.reason,
      updatedAt: this.now().toISOString(),
      endedAt
    });
  }

  listSavedGames(userId) {
    return this.games.listSavedBotGames(userId).map((row) => {
      const bot = getBotDefinition(row.botId);
      return {
        id: row.id,
        title: row.title,
        botId: row.botId,
        botName: bot?.name ?? botLabel(row, null),
        botStyle: bot?.style ?? 'positional',
        botLevel: bot?.level ?? null,
        playerColor: row.whiteUserId === userId ? 'w' : 'b',
        status: row.status,
        turn: row.turn,
        moveCount: row.moves.length,
        updatedAt: row.updatedAt,
        fen: row.fen
      };
    });
  }

  renameSavedGame(userId, gameId, rawTitle) {
    const row = this.games.findById(gameId);
    if (!row) throw new NotFoundError('Partie introuvable.');
    if (row.mode !== 'bot' || row.createdByUserId !== userId) {
      throw new ForbiddenError('Cette partie ne vous appartient pas.');
    }

    const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
    if (title.length > 60) {
      throw new AppError('Le titre ne doit pas depasser 60 caracteres.', {
        status: 400,
        code: 'invalid_title'
      });
    }

    const updated = this.games.setTitle(gameId, title || null, this.now().toISOString());
    const session = this.sessions.get(gameId);
    if (session) session.title = updated.title;
    return updated;
  }

  deleteSavedGame(userId, gameId) {
    const row = this.games.findById(gameId);
    if (!row) throw new NotFoundError('Partie introuvable.');
    if (row.mode !== 'bot' || row.createdByUserId !== userId) {
      throw new ForbiddenError('Cette partie ne vous appartient pas.');
    }

    const session = this.sessions.get(gameId);
    if (session) {
      this.cancelBotMove(session);
      this.sessions.delete(gameId);
    }

    this.games.delete(gameId);
    this.logger.info(`Partie sauvegardée supprimée: ${gameId}`);
    return true;
  }

  history(userId, { limit = 20, offset = 0 } = {}) {
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const rows = this.games.listHistory(userId, { limit: safeLimit, offset: safeOffset });

    const items = rows.map((row) => {
      const playerColor = row.whiteUserId === userId ? 'w' : row.blackUserId === userId ? 'b' : null;
      const opponentSeat = playerColor === 'w' ? 'b' : 'w';
      const opponentName = opponentSeat === 'w' ? row.whiteName : row.blackName;
      let outcome = 'draw';
      if (row.result === '1-0') outcome = playerColor === 'w' ? 'win' : 'loss';
      else if (row.result === '0-1') outcome = playerColor === 'b' ? 'win' : 'loss';
      else if (row.result === '*') outcome = 'incomplete';

      return {
        id: row.id,
        mode: row.mode,
        status: row.status,
        result: row.result,
        resultReason: row.resultReason,
        outcome,
        playerColor,
        opponent: opponentName,
        botId: row.botId,
        date: row.endedAt ?? row.updatedAt,
        eloDelta:
          playerColor === 'w'
            ? row.eloWhiteDelta
            : playerColor === 'b'
              ? row.eloBlackDelta
              : null
      };
    });

    return {
      games: items,
      total: this.games.countHistory(userId)
    };
  }

  handleAccountSuspension(userId) {
    for (const session of [...this.sessions.values()]) {
      const color = this.colorForIdentity(session, { userId });
      if (!color) continue;

      if (session.mode === 'bot') {
        if (session.status === 'active') {
          this.cancelBotMove(session);
          this.clearStartTimer(session);
          this.clearDisconnectTimers(session);
          if (session.clocks) {
            stopClock(session.clocks);
          }
          session.status = 'paused';
          this.persist(session);
        }
        continue;
      }

      this.abortSession(session, 'account_suspended');
    }

    for (const [code, room] of [...this.rooms]) {
      if (room.creator?.userId !== userId) continue;
      if (room.timer) {
        clearTimeout(room.timer);
        room.timer = null;
      }
      room.status = 'cancelled';
      this.rooms.delete(code);
    }
  }

  handleAccountDeletion(userId) {
    for (const session of [...this.sessions.values()]) {
      const color = this.colorForIdentity(session, { userId });
      if (!color) continue;

      if (session.mode === 'bot') {
        this.cancelBotMove(session);
        this.clearStartTimer(session);
        this.clearDisconnectTimers(session);
        this.cleanupSession(session);
        continue;
      }

      this.abortSession(session, 'account_deleted');
    }

    for (const [code, room] of [...this.rooms]) {
      if (room.creator?.userId !== userId) continue;
      if (room.timer) {
        clearTimeout(room.timer);
        room.timer = null;
      }
      room.status = 'cancelled';
      this.rooms.delete(code);
    }
  }

  groupMemberOrThrow(groupId, userId) {
    if (!userId) throw new ForbiddenError('Authentification requise.');
    const member = this.groups?.findMember(groupId, userId);
    if (!member) throw new ForbiddenError("Vous n'êtes pas membre de ce groupe.");
    return member;
  }

  waitingGamePublic(row, viewerUserId = null) {
    const creatorColor = row.whiteUserId ? 'w' : 'b';
    const creatorUserId = creatorColor === 'w' ? row.whiteUserId : row.blackUserId;
    const buildSeat = (color) => {
      const userId = color === 'w' ? row.whiteUserId : row.blackUserId;
      const name = color === 'w' ? row.whiteName : row.blackName;
      const member = userId ? this.groups?.findMember(row.groupId, userId) : null;
      return {
        kind: userId ? 'user' : 'waiting',
        userId,
        name,
        elo: member?.groupElo ?? null,
        connected: false
      };
    };
    return {
      id: row.id,
      mode: row.mode,
      status: row.status,
      groupId: row.groupId,
      groupRated: Boolean(row.groupRated),
      title: row.title,
      createdAt: row.createdAt,
      waitingExpiresAt: row.waitingExpiresAt,
      creatorColor,
      creatorUserId,
      canJoin: Boolean(viewerUserId && viewerUserId !== creatorUserId),
      players: {
        w: buildSeat('w'),
        b: buildSeat('b')
      },
      clock: row.clockInitialMs
        ? {
            initialMs: row.clockInitialMs,
            incrementMs: row.clockIncrementMs,
            label: timeControlLabel({
              initialMs: row.clockInitialMs,
              incrementMs: row.clockIncrementMs
            })
          }
        : { initialMs: null, incrementMs: 0, label: 'Sans pendule' }
    };
  }

  groupGameSummary(row) {
    const session = this.sessions.get(row.id);
    if (session) {
      return this.publicGame(session);
    }
    const fromRow = this.buildSessionFromRow(row);
    return this.publicGame(fromRow);
  }

  listGroupGames(groupId, userId) {
    this.groupMemberOrThrow(groupId, userId);
    const now = this.now().toISOString();
    this.games.expireGroupWaiting(now);

    const rows = this.games.listGroupActive(groupId);
    const active = [];
    const waiting = [];

    for (const row of rows) {
      if (row.status === 'waiting') {
        waiting.push(this.waitingGamePublic(row, userId));
      } else {
        active.push(this.groupGameSummary(row));
      }
    }

    return { active, waiting };
  }

  async createGroupGame(groupId, user, bodyInput) {
    this.groupMemberOrThrow(groupId, user.id);
    const body = bodyInput ?? {};
    const opponent = body.opponent === 'bot' ? 'bot' : 'human';
    const rated = body.rated === true && opponent !== 'bot';
    const color = ['w', 'b', 'random'].includes(body.color) ? body.color : 'random';
    const now = this.now();
    const iso = now.toISOString();
    this.games.expireGroupWaiting(iso);

    if (this.hasActiveHumanGame(user.id)) {
      throw new ConflictError('Vous avez déjà une partie en cours.');
    }
    if (this.games.hasWaitingGroupGame(user.id, iso)) {
      throw new ConflictError("Vous avez déjà une partie de groupe en attente.");
    }

    if (opponent === 'bot') {
      const botId = typeof body.botId === 'string' ? body.botId.trim() : '';
      if (!botId) {
        throw new AppError('Bot manquant.', { status: 400, code: 'invalid_bot' });
      }
      return this.createBotGame(user, {
        botId,
        color,
        groupId,
        groupRated: false
      });
    }

    const control = CUSTOM_TIME_CONTROLS.find(
      (entry) => entry.id === (body.timeControl ?? '10+0')
    );
    if (!control) {
      throw new AppError('Cadence invalide.', {
        status: 400,
        code: 'invalid_time_control'
      });
    }

    const creatorColor =
      color === 'random' ? (randomInt(0, 2) === 0 ? 'w' : 'b') : color;
    const whiteIsCreator = creatorColor === 'w';
    const id = randomUUID();
    const name = user.displayName;
    const otherName = 'En attente';
    const chessGame = new ChessGame();

    chessGame.setHeaders({
      Event: 'Fast Chess - Groupe',
      Site: `/groups/${groupId}`,
      Date: pgnDate(now),
      White: whiteIsCreator ? name : otherName,
      Black: whiteIsCreator ? otherName : name,
      TimeControl: timeControlLabel(control),
      Result: '*'
    });
    const chess = chessGame.snapshot();

    const row = this.games.create({
      id,
      mode: 'custom',
      status: 'waiting',
      roomCode: null,
      title: null,
      createdByUserId: user.id,
      whiteUserId: whiteIsCreator ? user.id : null,
      blackUserId: whiteIsCreator ? null : user.id,
      whiteGuestId: null,
      blackGuestId: null,
      whiteName: whiteIsCreator ? name : otherName,
      blackName: whiteIsCreator ? otherName : name,
      botId: null,
      botColor: null,
      clockInitialMs: control.initialMs,
      clockIncrementMs: control.incrementMs,
      whiteMs: control.initialMs,
      blackMs: control.initialMs,
      turn: chess.turn,
      fen: chess.fen,
      pgn: chess.pgn,
      moves: [],
      result: '*',
      seedGameId: null,
      groupId,
      groupRated: rated,
      waitingExpiresAt: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
      createdAt: iso,
      updatedAt: iso,
      startedAt: null
    });

    this.logger.info(
      `Partie de groupe en attente creee: ${name} (${id}) dans ${groupId}`
    );
    return this.waitingGamePublic(row, user.id);
  }

  joinGroupGame(groupId, gameId, user) {
    this.groupMemberOrThrow(groupId, user.id);
    const joinNow = this.now().toISOString();
    this.games.expireGroupWaiting(joinNow);
    const row = this.games.findGroupWaiting(gameId, groupId, joinNow);
    if (!row) {
      throw new ConflictError("Cette partie de groupe n'est plus en attente.");
    }

    const creatorColor = row.whiteUserId ? 'w' : 'b';
    const creatorUserId = creatorColor === 'w' ? row.whiteUserId : row.blackUserId;
    if (creatorUserId === user.id) {
      throw new ConflictError('Vous êtes déjà le créateur de cette partie.');
    }
    if (this.hasActiveHumanGame(user.id)) {
      throw new ConflictError('Vous avez déjà une partie en cours.');
    }

    const now = this.now().toISOString();
    const updated = this.games.joinGroupWaiting(gameId, groupId, {
      joinerColor: oppositeColor(creatorColor),
      userId: user.id,
      userName: user.displayName,
      now
    });
    if (!updated) {
      throw new ConflictError("Cette partie de groupe n'est plus en attente.");
    }

    const session = this.buildSessionFromRow(updated);
    session.groupId = groupId;
    session.groupRated = Boolean(updated.groupRated);
    session.groupStatsApplied = false;
    session.playing = false;
    if (session.clocks) {
      session.clocks.active = false;
    }
    this.sessions.set(session.id, session);
    this.setStartTimer(session, 5 * 60 * 1000);
    this.logger.info(`Partie de groupe demarree: ${updated.id} (${groupId})`);

    return {
      game: this.publicGame(session),
      viewer: this.viewerForSession(session, { userId: user.id })
    };
  }

  cancelGroupGame(groupId, gameId, user) {
    this.groupMemberOrThrow(groupId, user.id);
    const now = this.now().toISOString();
    this.games.expireGroupWaiting(now);
    const row = this.games.findGroupWaiting(gameId, groupId, now);
    if (!row) throw new NotFoundError('Partie en attente introuvable.');

    const creatorUserId = row.whiteUserId ?? row.blackUserId;
    if (creatorUserId !== user.id) {
      throw new ForbiddenError('Seul le créateur peut annuler cette attente.');
    }

    this.games.abortGroupWaiting(gameId, 'cancelled', now);
    this.logger.info(`Attente de groupe annulee: ${gameId} (${groupId})`);
  }

  groupHistory(groupId, userId, { limit = 20, offset = 0 } = {}) {
    this.groupMemberOrThrow(groupId, userId);
    const rows = this.games.listGroupHistory(groupId, { limit, offset });
    const total = this.games.countGroupHistory(groupId);
    const games = rows.map((row) => ({
      id: row.id,
      status: row.status,
      groupRated: Boolean(row.groupRated),
      result: row.result,
      resultReason: row.resultReason,
      endedAt: row.endedAt,
      white: { name: row.whiteName, userId: row.whiteUserId },
      black: { name: row.blackName, userId: row.blackUserId },
      elo: {
        whiteDelta: row.eloWhiteDelta,
        blackDelta: row.eloBlackDelta
      },
      replayUrl: `/replay/${row.id}`
    }));

    return { games, total, limit, offset };
  }

  handleGroupMemberRemoval(userId, groupId) {
    for (const session of [...this.sessions.values()]) {
      if (session.groupId !== groupId) continue;
      const color = this.colorForIdentity(session, { userId });
      if (!color) continue;
      this.abortSession(session, 'group_removed');
      this.notifications?.evictUserFromGame?.(userId, session.id);
    }

    const now = this.now().toISOString();
    for (const row of this.games.listWaitingByGroupCreator(groupId, userId, now)) {
      this.games.abortGroupWaiting(row.id, 'group_removed', now);
    }
  }

  handleGroupDeletion(groupId) {
    for (const session of [...this.sessions.values()]) {
      if (session.groupId !== groupId) continue;
      this.abortSession(session, 'group_deleted');
      this.notifications?.evictGame?.(session.id);
    }
  }

  async shutdown() {
    for (const session of this.sessions.values()) {
      this.cancelBotMove(session);
      this.clearStartTimer(session);
      this.clearDisconnectTimers(session);
      if (session.clocks) stopClock(session.clocks);

      if (session.status !== 'active') continue;

      if (session.mode === 'bot') {
        session.status = 'paused';
        try {
          this.persist(session);
        } catch (error) {
          this.logger.error(`Impossible de sauvegarder la partie ${session.id} à l'arrêt`, error);
        }
        continue;
      }

      session.status = 'aborted';
      session.result = '*';
      session.resultReason = 'server_restart';
      session.winner = null;
      session.endedAt = this.now().toISOString();
      try {
        this.persist(session, { endedAt: session.endedAt });
      } catch (error) {
        this.logger.error(`Impossible d'archiver la partie ${session.id} à l'arrêt`, error);
      }
    }

    for (const room of this.rooms.values()) {
      if (room.timer) {
        clearTimeout(room.timer);
        room.timer = null;
      }
    }

    clearInterval(this.clockTimer);
    this.clockTimer = null;
    clearInterval(this.cursorTimer);
    this.cursorTimer = null;
    this.flushCursors();
  }
}

export function createGameService(dependencies) {
  return new GameService(dependencies);
}