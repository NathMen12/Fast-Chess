import { Router } from 'express';
import { requireAdmin } from '../auth/middleware.js';
import { AppError, NotFoundError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

function readId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new NotFoundError('Utilisateur introuvable.');
  }
  return id;
}

function publicUser(user, online = false) {
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.displayName,
    elo: user.elo,
    isAdmin: user.isAdmin,
    status: user.status,
    suspendedAt: user.suspendedAt,
    suspendedReason: user.suspendedReason,
    createdAt: user.createdAt,
    games: user.games,
    rankedGames: user.rankedGames,
    online
  };
}

export function createAdminRouter({
  admin,
  presence,
  accountService,
  logger
}) {
  const router = Router();

  const mutationLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 40,
    key: (req) => req.user?.id ?? req.ip,
    message: 'Trop d’actions administrateur. Patientez un instant.',
    logger
  });

  router.use(requireAdmin);
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/overview', (req, res) => {
    const stats = admin.stats();
    res.json({
      stats: {
        ...stats,
        online: presence.onlineUserIds().length
      }
    });
  });

  router.get('/users', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const role = typeof req.query.role === 'string' ? req.query.role : 'all';
    const pageSize = 25;
    const total = admin.count({ query, status, role });
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const requestedPage = Number.parseInt(req.query.page ?? '1', 10);
    const page = Number.isInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, pages)
      : 1;
    const offset = (page - 1) * pageSize;

    const list = admin.list({ query, status, role, limit: pageSize, offset });
    res.json({
      users: list.map((user) =>
        publicUser(user, presence.isOnline(user.id))
      ),
      total,
      page,
      pageSize,
      pages
    });
  });

  router.get('/users/:id', (req, res) => {
    const id = readId(req.params.id);
    const user = admin.findById(id);
    if (!user || user.isGroupOnly) throw new NotFoundError('Utilisateur introuvable.');

    res.json({ user: publicUser(user, presence.isOnline(id)) });
  });

  router.delete('/users/:id', mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const confirmation =
      typeof body.confirmation === 'string' ? body.confirmation.trim() : '';
    if (confirmation !== 'SUPPRIMER') {
      throw new AppError('Saisissez SUPPRIMER pour confirmer la suppression.', {
        status: 400,
        code: 'invalid_confirmation'
      });
    }

    const password = typeof body.password === 'string' ? body.password : '';
    await accountService.deleteUserByAdmin(req.user, readId(req.params.id), password);
    res.status(204).end();
  });

  router.post('/users/:id/password', mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const password = typeof body.password === 'string' ? body.password : '';
    const updated = await accountService.resetPassword(
      req.user,
      readId(req.params.id),
      password,
      body.newPassword
    );

    res.json({ user: publicUser(updated) });
  });

  router.patch('/users/:id/status', mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    const password = typeof body.password === 'string' ? body.password : '';
    const reason =
      typeof body.reason === 'string' ? body.reason.trim().slice(0, 140) : '';
    const updated = await accountService.setUserStatus(
      req.user,
      readId(req.params.id),
      password,
      body.status,
      reason || null
    );

    res.json({ user: publicUser(updated) });
  });

  router.patch('/users/:id/admin', mutationLimiter, async (req, res) => {
    const body = readObjectBody(req.body);
    if (typeof body.isAdmin !== 'boolean') {
      throw new AppError('Le rôle administrateur doit être un booléen.', {
        status: 400,
        code: 'invalid_role'
      });
    }

    const password = typeof body.password === 'string' ? body.password : '';
    const updated = await accountService.setAdminRole(
      req.user,
      readId(req.params.id),
      password,
      body.isAdmin
    );

    res.json({ user: publicUser(updated) });
  });

  return router;
}