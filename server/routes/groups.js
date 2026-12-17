import express from 'express';
import { Router } from 'express';
import { requireGlobalUser, requireUser } from '../auth/middleware.js';
import { setSessionCookie } from '../auth/cookies.js';
import { signUserToken } from '../auth/tokens.js';
import { AppError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

function readId(value) {
  const raw = String(value ?? '');
  if (!/^\d+$/.test(raw)) {
    throw new AppError('Identifiant invalide.', { status: 400, code: 'invalid_id' });
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new AppError('Identifiant invalide.', { status: 400, code: 'invalid_id' });
  }
  return id;
}

function readPagination(query) {
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit ?? '20', 10) || 20));
  const offset = Math.max(0, Number.parseInt(query.offset ?? '0', 10) || 0);
  return { limit, offset };
}

export function createGroupsRouter({
  config,
  users,
  groups,
  presence,
  groupService,
  gameService,
  puzzleService,
  logger
}) {
  const router = Router();

  const joinLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: 'Trop de tentatives de groupe. Patientez un instant.',
    logger
  });
  const accessLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: 'Trop de tentatives d’accès. Patientez un instant.',
    logger
  });
  const mutationLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 60,
    message: 'Trop d’actions de groupe. Patientez un instant.',
    logger
  });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', requireUser, async (req, res) => {
    res.json({ groups: await groupService.listForUser(req.user.id) });
  });

  router.post('/', requireGlobalUser, mutationLimiter, async (req, res) => {
    const group = await groupService.create(req.user, req.body);
    res.status(201).json({ group, url: `/groups/${group.id}` });
  });

  router.post('/join', requireGlobalUser, joinLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const group = await groupService.joinByCode(req.user, body.code);
    res.json({ group });
  });

  router.post('/access/login', accessLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const code = typeof body.code === 'string' ? body.code : '';
    const result = await groupService.loginByAccessCode(code);
    setSessionCookie(res, signUserToken(result.user, config), config);
    logger.info(`Connexion de groupe: ${result.user.displayName} au groupe ${result.group.name}`);
    res.json({
      user: users.toPublic(result.user),
      group: { id: result.group.id, name: result.group.name }
    });
  });

  router.get('/:id', requireUser, async (req, res) => {
    res.json({ group: await groupService.getForUser(req.params.id, req.user.id) });
  });

  router.patch('/:id', requireUser, mutationLimiter, async (req, res) => {
    const group = await groupService.update(req.params.id, req.user, req.body);
    res.json({ group });
  });

  router.delete('/:id', requireUser, mutationLimiter, async (req, res) => {
    await groupService.deleteGroup(req.params.id, req.user);
    res.status(204).end();
  });

  router.post('/:id/leave', requireUser, mutationLimiter, async (req, res) => {
    await groupService.leave(req.params.id, req.user);
    res.status(204).end();
  });

  router.post('/:id/regenerate-code', requireUser, mutationLimiter, async (req, res) => {
    const group = await groupService.regenerateJoinCode(req.params.id, req.user);
    res.json({ group });
  });

  router.get('/:id/members', requireUser, async (req, res) => {
    res.json({ members: await groupService.listMembers(req.params.id, req.user) });
  });

  router.get('/:id/leaderboard', requireUser, async (req, res) => {
    res.json({ members: await groupService.leaderboard(req.params.id, req.user) });
  });

  router.get('/:id/overview', requireUser, async (req, res) => {
    res.json({ overview: await groupService.overview(req.params.id, req.user) });
  });

  router.get('/:id/puzzles', requireUser, async (req, res) => {
    const includePublic = req.query.includePublic === '1' || req.query.includePublic === 'true';
    res.json({
      puzzles: puzzleService.listGroupPuzzles(req.params.id, req.user, { includePublic })
    });
  });

  router.get('/:id/games', requireUser, async (req, res) => {
    const result = await gameService.listGroupGames(req.params.id, req.user.id);
    res.json(result);
  });

  router.post('/:id/games', requireUser, mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const game = await gameService.createGroupGame(req.params.id, req.user, body);
    const url =
      game.status === 'waiting'
        ? `/groups/${req.params.id}/games`
        : `/game/${game.id}`;
    res.status(201).json({ game, url });
  });

  router.post('/:id/games/:gameId/join', requireUser, mutationLimiter, async (req, res) => {
    const result = await gameService.joinGroupGame(
      req.params.id,
      req.params.gameId,
      req.user
    );
    res.status(201).json({
      ...result,
      url: `/game/${result.game.id}`
    });
  });

  router.post('/:id/games/:gameId/cancel', requireUser, mutationLimiter, async (req, res) => {
    await gameService.cancelGroupGame(req.params.id, req.params.gameId, req.user);
    res.status(204).end();
  });

  router.get('/:id/history', requireUser, async (req, res) => {
    const { limit, offset } = readPagination(req.query);
    const result = await gameService.groupHistory(req.params.id, req.user.id, {
      limit,
      offset
    });
    res.json(result);
  });

  router.post('/:id/access', requireUser, mutationLimiter, async (req, res) => {
    const result = await groupService.createAccessMember(req.params.id, req.user, req.body);
    res.status(201).json(result);
  });

  router.post('/:id/access/:memberId/regenerate', requireUser, mutationLimiter, async (req, res) => {
    const code = await groupService.regenerateAccessCode(
      req.params.id,
      req.user,
      readId(req.params.memberId)
    );
    res.json({ code });
  });

  router.delete('/:id/members/:memberId', requireUser, mutationLimiter, async (req, res) => {
    await groupService.removeMember(
      req.params.id,
      req.user,
      readId(req.params.memberId)
    );
    res.status(204).end();
  });

  router.patch('/:id/members/:memberId/role', requireUser, mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const member = await groupService.setMemberRole(
      req.params.id,
      req.user,
      readId(req.params.memberId),
      body.role
    );
    res.json({ member });
  });

  router.patch('/:id/members/:memberId/elo', requireUser, mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const member = await groupService.updateMemberElo(
      req.params.id,
      req.user,
      readId(req.params.memberId),
      body.elo
    );
    res.json({ member });
  });

  router.post(
    '/:id/icon',
    requireUser,
    mutationLimiter,
    express.raw({
      type: ['image/png', 'image/jpeg', 'image/webp'],
      limit: '300kb'
    }),
    async (req, res) => {
      const contentType = String(req.headers['content-type'] ?? '')
        .split(';')[0]
        .trim();
      const group = await groupService.setIcon(
        req.params.id,
        req.user,
        req.body,
        contentType
      );
      res.json({ group });
    }
  );

  router.get('/:id/icon', requireUser, async (req, res) => {
    await groupService.getForUser(req.params.id, req.user.id);
    const icon = groups.findIcon(req.params.id);
    if (!icon?.icon_data) {
      res.status(404).end();
      return;
    }

    res.setHeader('Content-Type', icon.icon_mime ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(icon.icon_data);
  });

  return router;
}