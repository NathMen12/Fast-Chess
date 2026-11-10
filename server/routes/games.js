import { Router } from 'express';
import { listBotDefinitions } from '../bots/definitions.js';
import { requestIdentity, requireIdentity, requireUser } from '../auth/middleware.js';
import { AppError } from '../utils/errors.js';

const BOT_COLORS = new Set(['w', 'b', 'random']);

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requete invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

export function createGamesRouter({ gameService, logger }) {
  const router = Router();

  router.get('/bots', (req, res) => {
    res.json({ bots: listBotDefinitions() });
  });

  router.post('/games/bot', requireUser, async (req, res) => {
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

  router.post('/games/:id/resume', requireUser, async (req, res) => {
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

  router.get('/saved-games', requireUser, (req, res) => {
    res.json({ games: gameService.listSavedGames(req.user.id) });
  });

  router.patch('/saved-games/:id', requireUser, (req, res) => {
    const body = readObjectBody(req.body);
    const updated = gameService.renameSavedGame(req.user.id, req.params.id, body.title);
    res.json({ game: { id: updated.id, title: updated.title } });
  });

  router.delete('/saved-games/:id', requireUser, (req, res) => {
    gameService.deleteSavedGame(req.user.id, req.params.id);
    res.status(204).end();
  });

  router.get('/me/games', requireUser, (req, res) => {
    const result = gameService.history(req.user.id, {
      limit: req.query.limit,
      offset: req.query.offset
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  return router;
}