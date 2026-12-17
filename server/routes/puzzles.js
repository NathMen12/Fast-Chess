import { Router } from 'express';
import {
  ensureGuestIdentity,
  requestIdentity,
  requireGlobalUser,
  requireUser
} from '../auth/middleware.js';
import { AppError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{6,80}$/;

function puzzleIdentity(req, res, config) {
  if (!req.user && !req.guest) {
    ensureGuestIdentity(req, res, config);
  }
  return requestIdentity(req);
}

export function createPuzzlesRouter({ config, puzzleService, logger }) {
  const router = Router();

  const mutationLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 120,
    message: 'Trop d’actions sur les problèmes. Patientez un instant.'
  });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/levels', (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json({
      levels: puzzleService.levels ?? ['very_easy', 'easy', 'medium', 'hard', 'expert'],
      summaries: puzzleService.levelSummaries(identity)
    });
  });

  router.get('/daily', (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.dailyChallenge(identity));
  });

  router.post('/next', (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const level = typeof body.level === 'string' ? body.level : null;
    if (!level) {
      throw new AppError('Niveau manquant.', { status: 400, code: 'invalid_puzzle_level' });
    }
    const excludeIds = Array.isArray(body.excludeIds) ? body.excludeIds.map((id) => String(id)).slice(0, 500) : [];
    const mode = body.mode === 'review_failed' ? 'review_failed' : 'chain';
    res.json(puzzleService.nextPuzzle({ level, excludeIds, identity, mode }));
  });

  router.get('/', (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    const level = typeof req.query.level === 'string' ? req.query.level : null;
    const source = typeof req.query.source === 'string' ? req.query.source : null;
    const groupId = typeof req.query.groupId === 'string' ? req.query.groupId : null;
    res.json({
      puzzles: puzzleService.listPuzzles({ level, source, groupId, identity }),
      levels: puzzleService.levels ?? ['very_easy', 'easy', 'medium', 'hard', 'expert']
    });
  });

  router.post('/', requireGlobalUser, mutationLimiter, (req, res) => {
    const puzzle = puzzleService.createPuzzle(req.user, req.body);
    logger?.info(`Problème créé: ${puzzle.title} (${puzzle.id})`);
    res.status(201).json({ puzzle });
  });

  router.get('/by-token/:token', (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!TOKEN_PATTERN.test(token)) {
      throw new AppError('Lien de problème invalide.', { status: 400, code: 'invalid_puzzle_token' });
    }
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.getPuzzleByToken(token, identity));
  });

  router.get('/me/progress', requireUser, (req, res) => {
    res.json(puzzleService.myProgress(req.user));
  });

  router.get('/:id', (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.getPuzzle(req.params.id, identity));
  });

  router.post('/:id/attempts', mutationLimiter, (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    const result = puzzleService.startAttempt(req.params.id, identity);
    res.status(201).json(result);
  });

  router.post('/:id/attempts/:attemptId/move', mutationLimiter, (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.submitMove(req.params.id, identity, req.body));
  });

  router.post('/:id/move', mutationLimiter, (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.submitMove(req.params.id, identity, req.body));
  });

  router.post('/:id/hint', (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.hint(req.params.id, identity));
  });

  router.post('/:id/reveal', mutationLimiter, (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.reveal(req.params.id, identity));
  });

  router.post('/:id/abandon', mutationLimiter, (req, res) => {
    const identity = puzzleIdentity(req, res, config);
    res.json(puzzleService.abandon(req.params.id, identity, req.body ?? {}));
  });

  router.get('/:id/attempts-summary', requireUser, (req, res) => {
    res.json(puzzleService.attemptsSummary(req.params.id, req.user));
  });

  router.post('/:id/attempts/reset', requireUser, mutationLimiter, (req, res) => {
    res.json(puzzleService.resetPuzzleAttempts(req.params.id, req.user));
  });

  router.patch('/:id', requireUser, mutationLimiter, (req, res) => {
    const puzzle = puzzleService.updatePuzzle(req.params.id, req.user, req.body);
    res.json({ puzzle });
  });

  router.delete('/:id', requireUser, mutationLimiter, (req, res) => {
    puzzleService.deletePuzzle(req.params.id, req.user);
    res.status(204).end();
  });

  return router;
}
