import { Router } from 'express';
import { listBotDefinitions } from '../bots/definitions.js';
import {
  requestIdentity,
  rejectGroupOnly,
  requireGlobalUser,
  requireIdentity,
  ensureGuestIdentity
} from '../auth/middleware.js';
import { listTimeControls } from '../game/time-controls.js';
import { AppError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

const BOT_COLORS = new Set(['w', 'b', 'random']);
const CUSTOM_COLORS = new Set(['w', 'b', 'random']);

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

function ensureIdentity(req, res, config) {
  if (!req.user && !req.guest) {
    ensureGuestIdentity(req, res, config);
  }
  return requestIdentity(req);
}

export function createGamesRouter({ config, gameService, logger }) {
  const router = Router();

  const customRoomLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 60,
    message: 'Trop de salles personnalisées créées. Patientez un instant.',
    logger
  });

  router.get('/bots', (req, res) => {
    res.json({ bots: listBotDefinitions() });
  });

  router.get('/time-controls', (req, res) => {
    res.json({ controls: listTimeControls() });
  });

  router.post('/games/bot', requireGlobalUser, async (req, res) => {
    const body = readObjectBody(req.body);
    const botId = typeof body.botId === 'string' ? body.botId.trim() : '';
    if (!botId) {
      throw new AppError('Bot manquant.', { status: 400, code: 'invalid_bot' });
    }

    const color = body.color ?? 'random';
    if (!BOT_COLORS.has(color)) {
      throw new AppError('Couleur invalide.', { status: 400, code: 'invalid_color' });
    }

    const game = await gameService.createBotGame(req.user, { botId, color });
    const viewer = gameService.viewerForGame(game.id, requestIdentity(req));

    res.status(201).json({
      game,
      viewer,
      url: `/game/${game.id}`
    });
  });

  router.post('/games/:id/resume', requireGlobalUser, async (req, res) => {
    const game = gameService.resumeBotGame(req.user, req.params.id);
    const viewer = gameService.viewerForGame(game.id, requestIdentity(req));

    res.json({ game, viewer, url: `/game/${game.id}` });
  });

  router.get('/games/:id', requireIdentity, (req, res) => {
    const { game, viewer } = gameService.getGameForIdentity(
      req.params.id,
      requestIdentity(req)
    );
    res.json({ game, viewer });
  });

  router.get('/games/:id/cursors', requireIdentity, (req, res) => {
    const cursors = gameService.getCursors(req.params.id, requestIdentity(req));
    res.json({ cursors });
  });

  router.use('/custom-games', rejectGroupOnly);

  router.post('/custom-games', customRoomLimiter, (req, res) => {
    const identity = ensureIdentity(req, res, config);
    const body = readObjectBody(req.body);
    const color = body.color ?? 'w';
    if (!CUSTOM_COLORS.has(color)) {
      throw new AppError('Couleur invalide.', { status: 400, code: 'invalid_color' });
    }

    const timeControl = typeof body.timeControl === 'string' ? body.timeControl : '10+0';
    const seedGameId =
      typeof body.seedGameId === 'string' && body.seedGameId
        ? body.seedGameId
        : null;

    const room = gameService.createCustomRoom(identity, {
      color,
      timeControl,
      seedGameId
    });

    res.status(201).json({ room, url: room.invitePath });
  });

  router.get('/custom-games/:code', (req, res) => {
    const identity = ensureIdentity(req, res, config);
    const room = gameService.getCustomRoom(req.params.code, identity);
    res.json({ room });
  });

  router.patch('/custom-games/:code', (req, res) => {
    const identity = ensureIdentity(req, res, config);
    const body = readObjectBody(req.body);
    const patch = {};

    if (body.color !== undefined) patch.color = body.color;
    if (body.timeControl !== undefined) patch.timeControl = body.timeControl;
    if (body.seedGameId !== undefined) {
      patch.seedGameId =
        typeof body.seedGameId === 'string' && body.seedGameId ? body.seedGameId : null;
    }

    const room = gameService.updateCustomRoom(req.params.code, identity, patch);
    res.json({ room });
  });

  router.post('/custom-games/:code/join', (req, res) => {
    const identity = ensureIdentity(req, res, config);
    const result = gameService.joinCustomRoom(req.params.code, identity);
    res.status(201).json({
      ...result,
      url: `/game/${result.game.id}`
    });
  });

  router.get('/saved-games', requireGlobalUser, (req, res) => {
    res.json({ games: gameService.listSavedGames(req.user.id) });
  });

  router.patch('/saved-games/:id', requireGlobalUser, (req, res) => {
    const body = readObjectBody(req.body);
    const updated = gameService.renameSavedGame(req.user.id, req.params.id, body.title);
    res.json({ game: { id: updated.id, title: updated.title } });
  });

  router.delete('/saved-games/:id', requireGlobalUser, (req, res) => {
    gameService.deleteSavedGame(req.user.id, req.params.id);
    res.status(204).end();
  });

  router.get('/me/games', requireGlobalUser, (req, res) => {
    const result = gameService.history(req.user.id, {
      limit: req.query.limit,
      offset: req.query.offset
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  return router;
}