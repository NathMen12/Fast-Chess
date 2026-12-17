import { Router } from 'express';
import { requireGlobalUser } from '../auth/middleware.js';
import { AppError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

export function createInvitesRouter({ inviteService, logger }) {
  const router = Router();
  const inviteLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: "Trop d'invitations envoyées. Réessayez plus tard.",
    logger
  });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/', requireGlobalUser, inviteLimiter, (req, res) => {
    const body = readObjectBody(req.body);
    const friendId = Number(body.friendId);
    if (!Number.isInteger(friendId) || friendId <= 0) {
      throw new AppError('Ami invalide.', { status: 400, code: 'invalid_friend' });
    }
    const mode = body.mode;
    if (mode !== 'custom' && mode !== 'training') {
      throw new AppError('Mode invalide.', { status: 400, code: 'invalid_mode' });
    }

    const result = inviteService.create(req.user, friendId, mode);
    res.status(201).json(result);
  });

  router.post('/:id/accept', requireGlobalUser, (req, res) => {
    const result = inviteService.respond(req.params.id, req.user, true);
    res.json(result);
  });

  router.post('/:id/decline', requireGlobalUser, (req, res) => {
    const result = inviteService.respond(req.params.id, req.user, false);
    res.json(result);
  });

  return router;
}