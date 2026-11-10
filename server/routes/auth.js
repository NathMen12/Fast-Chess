import { Router } from 'express';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../auth/passwords.js';
import { clearSessionCookie, setSessionCookie } from '../auth/cookies.js';
import { ensureGuestIdentity } from '../auth/middleware.js';
import { signUserToken } from '../auth/tokens.js';
import { validateLogin, validateRegistration } from '../auth/validation.js';
import { ConflictError, UnauthorizedError } from '../utils/errors.js';
import { createRateLimiter } from '../utils/rate-limit.js';

function isUsernameTaken(error) {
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
    message: 'Trop de tentatives de connexion. Reessayez dans quelques minutes.',
    logger
  });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/register', authLimiter, async (req, res) => {
    const { username, password } = validateRegistration(req.body);
    const passwordHash = await hashPassword(password, config.bcryptRounds);

    let user;
    try {
      user = users.create({
        username,
        passwordHash,
        elo: config.eloInitial
      });
    } catch (error) {
      if (isUsernameTaken(error)) {
        throw new ConflictError('Ce pseudo est deja utilise.');
      }
      throw error;
    }

    setSessionCookie(res, signUserToken(user, config), config);
    logger.info(`Nouveau compte cree: ${user.username}`);

    res.status(201).json({ user: users.toPublic(user) });
  });

  router.post('/login', authLimiter, async (req, res) => {
    const { username, password } = validateLogin(req.body);
    const user = users.findByUsername(username);

    const valid = user
      ? await verifyPassword(password, user.passwordHash)
      : await verifyDummyPassword(password);

    if (!valid || !user) {
      logger.alert(`Echec de connexion pour ${username} depuis ${req.ip}`);
      throw new UnauthorizedError('Pseudo ou mot de passe incorrect.');
    }

    setSessionCookie(res, signUserToken(user, config), config);
    logger.info(`Connexion reussie: ${user.username}`);

    res.json({ user: users.toPublic(user) });
  });

  router.post('/logout', (req, res) => {
    clearSessionCookie(res, config);
    if (req.user) {
      logger.info(`Deconnexion: ${req.user.username}`);
    }
    res.status(204).end();
  });

  router.get('/me', (req, res) => {
    res.json({
      user: req.user ? users.toPublic(req.user) : null,
      guest: Boolean(req.guest) && !req.user
    });
  });

  router.post('/guest', (req, res) => {
    if (req.user) {
      res.json({ guest: false });
      return;
    }

    ensureGuestIdentity(req, res, config);
    logger.info('Identite invite creee');

    res.json({ guest: true });
  });

  return router;
}