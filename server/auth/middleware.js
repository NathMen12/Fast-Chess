import { randomUUID } from 'node:crypto';
import { UnauthorizedError } from '../utils/errors.js';
import {
  GUEST_COOKIE,
  SESSION_COOKIE,
  parseCookieHeader,
  setGuestCookie
} from './cookies.js';
import { signGuestToken, verifyGuestToken, verifyUserToken } from './tokens.js';

export function createIdentityMiddleware({ config, users }) {
  return function attachIdentity(req, res, next) {
    req.user = null;
    req.guest = null;

    const cookies = req.cookies ?? parseCookieHeader(req.headers.cookie);

    const sessionToken = cookies[SESSION_COOKIE];
    if (sessionToken) {
      const payload = verifyUserToken(sessionToken, config);
      if (payload) {
        const user = users.findById(payload.userId);
        if (user) req.user = user;
      }
    }

    const guestToken = cookies[GUEST_COOKIE];
    if (!req.user && guestToken) {
      const payload = verifyGuestToken(guestToken, config);
      if (payload) req.guest = { id: payload.guestId };
    }

    next();
  };
}

export function requireUser(req, res, next) {
  if (!req.user) {
    next(new UnauthorizedError());
    return;
  }
  next();
}

export function requirePageUser(req, res, next) {
  if (!req.user) {
    const nextPath = req.originalUrl || '/';
    res.redirect(302, `/login?next=${encodeURIComponent(nextPath)}`);
    return;
  }
  next();
}

export function ensureGuestIdentity(req, res, config) {
  if (req.user) return null;
  if (req.guest) return req.guest.id;

  const guestId = randomUUID();
  const token = signGuestToken(guestId, config);
  setGuestCookie(res, token, config);
  req.guest = { id: guestId };
  return guestId;
}