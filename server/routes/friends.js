import { Router } from 'express';
import { requireGlobalUser } from '../auth/middleware.js';
import { validateHandle } from '../auth/validation.js';
import { AppError, ConflictError, NotFoundError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

const SEARCH_PATTERN = /^[\p{L}\p{N} _'’@-]{2,30}$/u;

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

export function createFriendsRouter({ users, friends, presence, notifications, logger }) {
  const router = Router();
  const searchLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    message: 'Trop de recherches. Patientez un instant.',
    logger
  });
  const requestLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 40,
    message: 'Trop de demandes. Réessayez plus tard.',
    logger
  });

  const publicPlayer = (user) => ({
    id: user.id,
    handle: user.handle,
    displayName: user.displayName,
    elo: user.elo,
    online: presence.isOnline(user.id)
  });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', requireGlobalUser, (req, res) => {
    const list = friends.list(req.user.id).map((friend) => ({
      ...publicPlayer(friend),
      friendsSince: friend.friendsSince
    }));
    res.json({ friends: list });
  });

  router.get('/requests', requireGlobalUser, (req, res) => {
    res.json({
      incoming: friends.incoming(req.user.id).map((request) => ({
        id: request.id,
        createdAt: request.createdAt,
        user: publicPlayer(request.user)
      })),
      outgoing: friends.outgoing(req.user.id).map((request) => ({
        id: request.id,
        createdAt: request.createdAt,
        user: publicPlayer(request.user)
      }))
    });
  });

  router.get('/search', requireGlobalUser, searchLimiter, (req, res) => {
    const rawQuery = String(req.query.q ?? '').trim();
    if (!SEARCH_PATTERN.test(rawQuery)) {
      throw new AppError('Recherche invalide: 2 caractères minimum.', {
        status: 400,
        code: 'invalid_search'
      });
    }

    const query = rawQuery.replace(/^@/, '');
    const results = users.search(query, { excludeId: req.user.id, limit: 10 }).map((user) => ({
      ...publicPlayer(user),
      relation: friends.relationBetween(req.user.id, user.id)
    }));

    res.json({ results });
  });

  router.post('/requests', requireGlobalUser, requestLimiter, (req, res) => {
    const body = readObjectBody(req.body);
    const handle = validateHandle(body.handle ?? body.username);
    const target = users.findByHandle(handle);
    if (!target || target.isGroupOnly) throw new NotFoundError('Joueur introuvable.');
    if (target.id === req.user.id) {
      throw new ConflictError('Vous ne pouvez pas vous ajouter vous-même.');
    }

    const result = friends.sendRequest(req.user.id, target.id);
    const requester = publicPlayer(req.user);
    const targetPublic = publicPlayer(target);

    if (result.status === 'friends') {
      throw new ConflictError('Vous êtes déjà amis.');
    }

    if (result.status === 'pending_out') {
      if (result.created) {
        notifications.toUser(target.id, 'friend:request', {
          id: result.requestId,
          from: requester,
          createdAt: new Date().toISOString()
        });
        logger.info(
          `Demande d'ami envoyée: ${req.user.displayName} (@${req.user.handle}) -> ${target.displayName} (@${target.handle})`
        );
      }
      res.status(201).json({ status: 'pending', requestId: result.requestId });
      return;
    }

    if (result.status === 'accepted') {
      notifications.toUser(target.id, 'friend:accepted', { friend: requester });
      notifications.toUser(req.user.id, 'friend:accepted', { friend: targetPublic });
      logger.info(
        `Demande croisée acceptée: ${req.user.displayName} et ${target.displayName}`
      );
      res.json({ status: 'accepted', friend: targetPublic });
      return;
    }

    throw new ConflictError('Demande impossible.');
  });

  router.post('/requests/:id/accept', requireGlobalUser, (req, res) => {
    const requestId = Number(req.params.id);
    const request = friends.accept(requestId, req.user.id);
    if (!request) throw new NotFoundError('Demande introuvable.');

    const requester = users.findById(request.from_user_id);
    if (!requester) throw new NotFoundError('Joueur introuvable.');

    notifications.toUser(requester.id, 'friend:accepted', {
      friend: publicPlayer(req.user)
    });
    logger.info(
      `Demande d'ami acceptée par ${req.user.displayName} (@${req.user.handle})`
    );
    res.json({ friend: publicPlayer(requester) });
  });

  router.post('/requests/:id/decline', requireGlobalUser, (req, res) => {
    const requestId = Number(req.params.id);
    const request = friends.decline(requestId, req.user.id);
    if (!request) throw new NotFoundError('Demande introuvable.');

    notifications.toUser(request.from_user_id, 'friend:refused', {
      user: publicPlayer(req.user)
    });
    logger.info(
      `Demande d'ami refusée par ${req.user.displayName} (@${req.user.handle})`
    );
    res.status(204).end();
  });

  router.delete('/:userId', requireGlobalUser, (req, res) => {
    const otherId = Number(req.params.userId);
    const removed = friends.removeFriend(req.user.id, otherId);
    if (!removed) throw new NotFoundError('Amitié introuvable.');

    notifications.toUser(otherId, 'friend:removed', {
      user: publicPlayer(req.user)
    });
    logger.info(
      `Amitié retirée: ${req.user.displayName} (@${req.user.handle}) et ${otherId}`
    );
    res.status(204).end();
  });

  return router;
}