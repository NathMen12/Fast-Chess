import { Router } from 'express';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../auth/passwords.js';
import { clearSessionCookie, setSessionCookie } from '../auth/cookies.js';
import { ensureGuestIdentity } from '../auth/middleware.js';
import { signUserToken } from '../auth/tokens.js';
import { validateLogin, validateRegistration } from '../auth/validation.js';
import { withAccountMeta } from '../auth/account.js';
import { AppError, ConflictError, UnauthorizedError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

function isHandleTaken(error) {
  return (
    error?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /UNIQUE constraint failed: users\.username/i.test(error?.message ?? '')
  );
}

export function createAuthRouter({ config, users, logger }) {
  const router = Router();

  const authLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.',
    logger
  });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/register', authLimiter, async (req, res) => {
    const { displayName, handle, password } = validateRegistration(req.body);
    const passwordHash = await hashPassword(password, config.bcryptRounds);

    let user;
    try {
      user = users.create({
        handle,
        displayName,
        passwordHash,
        elo: config.eloInitial
      });
    } catch (error) {
      if (isHandleTaken(error)) {
        throw new ConflictError('Cet identifiant est déjà utilisé.');
      }
      throw error;
    }

    setSessionCookie(res, signUserToken(user, config), config);
    logger.info(`Nouveau compte créé: ${displayName} (@${handle})`);

    res.status(201).json({ user: users.toPublic(user) });
  });

  router.post('/login', authLimiter, async (req, res) => {
    const { handle, password } = validateLogin(req.body);
    const user = users.findByHandle(handle);

    const valid = user
      ? await verifyPassword(password, user.passwordHash)
      : await verifyDummyPassword(password);

    if (!valid || !user) {
      logger.alert(`Échec de connexion pour @${handle} depuis ${req.ip}`);
      throw new UnauthorizedError('Identifiant ou mot de passe incorrect.');
    }

    if (user.status !== 'active') {
      logger.alert(`Connexion refusée pour @${user.handle}: compte suspendu`);
      throw new AppError('Ce compte est suspendu.', {
        status: 403,
        code: 'account_suspended',
        details: {
          reason: user.suspendedReason,
          suspendedAt: user.suspendedAt
        }
      });
    }

    setSessionCookie(res, signUserToken(user, config), config);
    logger.info(`Connexion réussie: ${user.displayName} (@${user.handle})`);

    res.json({ user: users.toPublic(user) });
  });

  router.post('/logout', (req, res) => {
    clearSessionCookie(res, config);
    if (req.user) {
      logger.info(`Déconnexion: ${req.user.displayName} (@${req.user.handle})`);
    }
    res.status(204).end();
  });

  router.get('/me', (req, res) => {
    res.json({
      user: req.user ? withAccountMeta(users.toSelf(req.user), config) : null,
      guest: Boolean(req.guest) && !req.user
    });
  });

  router.post('/guest', (req, res) => {
    if (req.user) {
      res.json({ guest: false });
      return;
    }

    ensureGuestIdentity(req, res, config);
    logger.info('Identité invitée créée');

    res.json({ guest: true });
  });

  return router;
}