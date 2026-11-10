import { randomInt, randomUUID } from 'node:crypto';
import { ChessGame } from './chess-game.js';
import { getBotDefinition } from '../bots/definitions.js';
import {
  AppError,
  ChessMoveError,
  ConflictError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors.js';

const VALID_BOT_COLORS = new Set(['w', 'b', 'random']);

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
  constructor({ config, logger, users, games, botPool, now = () => new Date() }) {
    this.config = config;
    this.logger = logger;
    this.users = users;
    this.games = games;
    this.botPool = botPool;
    this.now = now;
    this.sessions = new Map();
    this.emitToGame = () => {};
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
      name: seat.name,
      elo: seat.elo ?? null,
      connected: seat.kind === 'bot' ? true : Boolean(seat.connected)
    };
  }

  publicGame(session) {
    const chess = session.chessGame.snapshot();
    return {
      id: session.id,
      mode: session.mode,
      status: session.status,
      title: session.title,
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
      clocks: null
    };
  }

  viewerForSession(session, identity) {
    const color = this.colorForIdentity(session, identity);
    return {
      color,
      isPlayer: Boolean(color)
    };
  }

  viewerForGame(gameId, identity) {
    const session = this.sessions.get(gameId);
    if (!session) return { color: null, isPlayer: false };
    return this.viewerForSession(session, identity);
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

    const whiteUser = row.whiteUserId ? this.users.findById(row.whiteUserId) : null;
    const blackUser = row.blackUserId ? this.users.findById(row.blackUserId) : null;

    const whiteSeat =
      row.botColor === 'w'
        ? {
            kind: 'bot',
            userId: null,
            name: row.whiteName,
            elo: bot.elo,
            connected: true
          }
        : {
            kind: 'user',
            userId: row.whiteUserId,
            name: row.whiteName,
            elo: whiteUser?.elo ?? null,
            connected: true
          };

    const blackSeat =
      row.botColor === 'b'
        ? {
            kind: 'bot',
            userId: null,
            name: row.blackName,
            elo: bot.elo,
            connected: true
          }
        : {
            kind: 'user',
            userId: row.blackUserId,
            name: row.blackName,
            elo: blackUser?.elo ?? null,
            connected: true
          };

    return {
      id: row.id,
      mode: row.mode,
      status: row.status,
      title: row.title,
      roomCode: row.roomCode,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      createdByUserId: row.createdByUserId,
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
      clocks: null
    };
  }

  pauseSession(session, reason = 'pause') {
    if (session.status !== 'active') return;
    session.status = 'paused';
    this.cancelBotMove(session);
    this.persist(session);
    this.logger.info(`Partie ${session.id} mise en pause (${reason})`);
    this.emitToGame(session.id, 'game:state', this.publicGame(session));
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
      if (humanSeat) this.pauseSession(session, 'deconnexion');
    }
  }

  pauseBotGameOnEmpty(gameId) {
    const session = this.sessions.get(gameId);
    if (session && session.mode === 'bot' && session.status === 'active') {
      this.pauseSession(session, 'deconnexion');
    }
  }

  async createBotGame(user, { botId, color = 'random' } = {}) {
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

    const whiteName = humanColor === 'w' ? user.username : bot.name;
    const blackName = humanColor === 'b' ? user.username : bot.name;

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
      createdAt: iso,
      updatedAt: iso,
      startedAt: iso
    });

    const session = this.buildBotSession(row);
    session.chessGame = chessGame;
    session.players = {
      w:
        humanColor === 'w'
          ? { kind: 'user', userId: user.id, name: user.username, elo: user.elo, connected: true }
          : { kind: 'bot', userId: null, name: bot.name, elo: bot.elo, connected: true },
      b:
        humanColor === 'b'
          ? { kind: 'user', userId: user.id, name: user.username, elo: user.elo, connected: true }
          : { kind: 'bot', userId: null, name: bot.name, elo: bot.elo, connected: true }
    };
    this.sessions.set(id, session);

    this.logger.info(`Partie d'entrainement creee: ${user.username} contre ${bot.name}`);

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
        throw new ConflictError('Cette partie est terminee.');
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
    if (row.mode !== 'bot') throw new AppError('Cette partie ne peut pas etre reprise ici.', {
      status: 400,
      code: 'not_resumable'
    });
    if (row.createdByUserId !== user.id && row.whiteUserId !== user.id && row.blackUserId !== user.id) {
      throw new ForbiddenError('Cette partie ne vous appartient pas.');
    }
    if (!['paused', 'active'].includes(row.status)) {
      throw new ConflictError('Cette partie est terminee.');
    }

    const session = this.buildBotSession(row);
    session.status = 'active';
    this.games.setStatus(gameId, 'active', this.now().toISOString());
    this.sessions.set(gameId, session);

    this.logger.info(`Partie ${gameId} rechargee depuis la base`);

    if (this.isBotTurn(session)) this.scheduleBotMove(session);

    return this.publicGame(session);
  }

  getGameForIdentity(gameId, identity) {
    if (!identity) throw new ForbiddenError();

    const session = this.sessions.get(gameId);
    if (session) {
      if (!this.canAccessRow(
        {
          createdByUserId: session.createdByUserId,
          whiteUserId: session.players.w.userId ?? null,
          blackUserId: session.players.b.userId ?? null,
          whiteGuestId: session.players.w.guestId ?? null,
          blackGuestId: session.players.b.guestId ?? null
        },
        identity
      )) {
        throw new ForbiddenError('Vous n avez pas acces a cette partie.');
      }
      return {
        game: this.publicGame(session),
        viewer: this.viewerForSession(session, identity)
      };
    }

    const row = this.games.findById(gameId);
    if (!row) throw new NotFoundError('Partie introuvable.');
    if (!this.canAccessRow(row, identity)) {
      throw new ForbiddenError('Vous n avez pas acces a cette partie.');
    }

    const sessionFromRow = this.buildBotSession(row);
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
    session.botTimer = setTimeout(() => {
      session.botTimer = null;
      void this.playBotMove(session);
    }, this.config.bots.moveDelayMs);
  }

  async playBotMove(session) {
    if (!this.isBotTurn(session)) return;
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
      this.logger.error(`Le bot ${session.bot.name} a echoue, coup de secours aleatoire`, error);
    }

    session.botThinking = false;

    if (session.status !== 'active' || !this.isBotTurn(session)) return;

    let move = null;
    if (result) {
      try {
        move = session.chessGame.applyMove(result);
      } catch (error) {
        this.logger.error('Le bot a produit un coup illegal, coup de secours aleatoire', error);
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
      throw new ConflictError('La partie n est pas active.');
    }

    const color = this.colorForIdentity(session, identity);
    if (!color) throw new ForbiddenError('Vous ne participez pas a cette partie.');
    if (session.players[color].kind !== 'user') {
      throw new ForbiddenError('Ce siege est controle par le bot.');
    }
    if (session.chessGame.turn() !== color) {
      throw new ChessMoveError('Ce n est pas votre tour.', { code: 'not_your_turn' });
    }

    const move = session.chessGame.applyMove({ from, to, promotion });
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
    if (session.status === 'finished') return;

    this.cancelBotMove(session);
    session.status = 'finished';
    session.result = result;
    session.resultReason = reason;
    session.winner = winner;
    session.endedAt = this.now().toISOString();
    session.chessGame.setResult(result);
    this.persist(session, { endedAt: session.endedAt });

    this.emitToGame(session.id, 'game:state', this.publicGame(session));

    const winnerLabel =
      winner === 'w'
        ? session.players.w.name
        : winner === 'b'
          ? session.players.b.name
          : 'aucun vainqueur';
    this.logger.info(
      `Partie ${session.id} terminee: ${result} (${reason}), ${winnerLabel}`
    );
  }

  resign({ gameId, identity }) {
    const session = this.requireSession(gameId);
    if (!identity) throw new ForbiddenError();
    if (session.status !== 'active') {
      throw new ConflictError('La partie n est pas active.');
    }

    const color = this.colorForIdentity(session, identity);
    if (!color) throw new ForbiddenError('Vous ne participez pas a cette partie.');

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
    this.games.saveState(session.id, {
      status: session.status,
      fen: chess.fen,
      pgn: chess.pgn,
      moves: chess.history,
      turn: chess.turn,
      whiteMs: session.clocks?.whiteMs ?? null,
      blackMs: session.clocks?.blackMs ?? null,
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
    this.logger.info(`Partie sauvegardee supprimee: ${gameId}`);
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

  async shutdown() {
    for (const session of this.sessions.values()) {
      if (session.status === 'active') {
        session.status = 'paused';
        this.cancelBotMove(session);
        try {
          this.persist(session);
        } catch (error) {
          this.logger.error(`Impossible de sauvegarder la partie ${session.id} a l arret`, error);
        }
      } else {
        this.cancelBotMove(session);
      }
    }
  }
}

export function createGameService(dependencies) {
  return new GameService(dependencies);
}