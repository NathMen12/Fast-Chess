import { Router } from 'express';
import { requireGlobalUser } from '../auth/middleware.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { setSessionCookie, clearSessionCookie } from '../auth/cookies.js';
import { signUserToken } from '../auth/tokens.js';
import { validateDisplayName, validatePassword } from '../auth/validation.js';
import { displayNameNextChangeAt, withAccountMeta } from '../auth/account.js';
import { AppError, UnauthorizedError } from '../utils/errors.js';

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

export function createAccountRouter({ config, users, logger, accountService }) {
  const router = Router();

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', requireGlobalUser, (req, res) => {
    res.json({
      user: withAccountMeta(users.toSelf(req.user), config)
    });
  });

  router.patch('/display-name', requireGlobalUser, (req, res) => {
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

  router.patch('/leaderboard-visibility', requireGlobalUser, (req, res) => {
    const body = readObjectBody(req.body);
    if (typeof body.hidden !== 'boolean') {
      throw new AppError('Choix de visibilite invalide.', {
        status: 400,
        code: 'invalid_leaderboard_visibility'
      });
    }

    const updated = users.setLeaderboardHidden(req.user.id, body.hidden);
    logger.info(
      `Visibilite classement modifiee: ${updated.displayName} (@${updated.handle}) -> ${updated.leaderboardHidden ? 'masque' : 'visible'}`
    );

    res.json({ user: withAccountMeta(users.toSelf(updated), config) });
  });

  router.post('/password', requireGlobalUser, async (req, res) => {
    const body = readObjectBody(req.body);
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = validatePassword(body.newPassword);

    const validCurrent = await verifyPassword(currentPassword, req.user.passwordHash);
    if (!validCurrent) {
      logger.alert(
        `Mot de passe actuel incorrect pour ${req.user.displayName} (@${req.user.handle})`
      );
      throw new UnauthorizedError('Le mot de passe actuel est incorrect.');
    }

    const samePassword = await verifyPassword(newPassword, req.user.passwordHash);
    if (samePassword) {
      throw new AppError("Le nouveau mot de passe doit être différent de l'ancien.", {
        status: 400,
        code: 'same_password'
      });
    }

    const passwordHash = await hashPassword(newPassword, config.bcryptRounds);
    const updated = users.updatePassword(req.user.id, passwordHash);
    setSessionCookie(res, signUserToken(updated, config), config);

    logger.info(
      `Mot de passe modifié: ${updated.displayName} (@${updated.handle}); autres sessions invalidées`
    );

    res.json({ user: withAccountMeta(users.toSelf(updated), config) });
  });

  router.delete('/', requireGlobalUser, async (req, res) => {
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
    await accountService.deleteAccount(req.user, password);

    clearSessionCookie(res, config);
    res.status(204).end();
  });

  return router;
}