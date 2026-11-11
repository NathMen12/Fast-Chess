import { Router } from 'express';
import { requireUser } from '../auth/middleware.js';
import { validateDisplayName } from '../auth/validation.js';
import { displayNameNextChangeAt, withAccountMeta } from '../auth/account.js';
import { AppError } from '../utils/errors.js';

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

export function createAccountRouter({ config, users, logger }) {
  const router = Router();

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', requireUser, (req, res) => {
    res.json({
      user: withAccountMeta(users.toSelf(req.user), config)
    });
  });

  router.patch('/display-name', requireUser, (req, res) => {
    const body = readObjectBody(req.body);
    const displayName = validateDisplayName(body.displayName);

    const nextChangeAt = displayNameNextChangeAt(
      req.user,
      config.displayNameCooldownDays
    );
    if (nextChangeAt) {
      throw new AppError('Vous avez déjà changé de nom affiché récemment.', {
        status: 409,
        code: 'display_name_cooldown',
        details: { nextChangeAt }
      });
    }

    const updated = users.setDisplayName(req.user.id, displayName);
    logger.info(
      `Nom affiché modifié: ${req.user.displayName} (@${req.user.handle}) -> ${updated.displayName}`
    );

    res.json({ user: withAccountMeta(users.toSelf(updated), config) });
  });

  return router;
}