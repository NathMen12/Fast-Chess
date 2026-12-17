import { randomUUID } from 'node:crypto';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import {
  GUEST_COOKIE,
  SESSION_COOKIE,
  parseCookieHeader,
  setGuestCookie
} from './cookies.js';
import { signGuestToken, verifyGuestToken, verifyUserToken } from './tokens.js';

export function resolveIdentity({ cookies, config, users }) {
  let user = null;
  let guest = null;
  let suspended = false;

  const sessionToken = cookies?.[SESSION_COOKIE];
  if (sessionToken) {
    const payload = verifyUserToken(sessionToken, config);
    if (payload) {
      const found = users.findById(payload.userId);
      if (found && (found.sessionVersion ?? 0) === payload.sessionVersion) {
        if (found.status === 'active') {
          user = found;
        } else {
          suspended = true;
        }
      }
    }
  }

  const guestToken = cookies?.[GUEST_COOKIE];
  if (!user && !suspended && guestToken) {
    const payload = verifyGuestToken(guestToken, config);
    if (payload) guest = { id: payload.guestId };
  }

  return { user, guest, suspended };
}

export function createIdentityMiddleware({ config, users }) {
  return function attachIdentity(req, res, next) {
    const cookies = req.cookies ?? parseCookieHeader(req.headers.cookie);
    const { user, guest } = resolveIdentity({ cookies, config, users });
    req.user = user;
    req.guest = guest;
    next();
  };
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    next(new UnauthorizedError());
    return;
  }
  if (!req.user.isAdmin) {
    next(new ForbiddenError('Accès réservé aux administrateurs.'));
    return;
  }
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) {
    next(new UnauthorizedError());
    return;
  }
  next();
}

export function requireGlobalUser(req, res, next) {
  if (!req.user) {
    next(new UnauthorizedError());
    return;
  }
  if (req.user.isGroupOnly) {
    next(new ForbiddenError('Ce compte est limite a son groupe.'));
    return;
  }
  next();
}

export function rejectGroupOnly(req, res, next) {
  if (req.user?.isGroupOnly) {
    next(new ForbiddenError('Ce compte est limite a son groupe.'));
    return;
  }
  next();
}

export function requireIdentity(req, res, next) {
  if (!req.user && !req.guest) {
    next(new UnauthorizedError());
    return;
  }
  next();
}

export function requestIdentity(req) {
  return {
    userId: req.user?.id ?? null,
    guestId: req.guest?.id ?? null,
    isGroupOnly: Boolean(req.user?.isGroupOnly)
  };
}

export function requirePageUser(req, res, next) {
  if (!req.user) {
    const nextPath = req.originalUrl || '/';
    res.redirect(302, `/login?next=${encodeURIComponent(nextPath)}`);
    return;
  }
  next();
}

export function requirePageGlobalUser(req, res, next) {
  if (!req.user) {
    const nextPath = req.originalUrl || '/';
    res.redirect(302, `/login?next=${encodeURIComponent(nextPath)}`);
    return;
  }
  if (req.user.isGroupOnly) {
    res.redirect(302, '/groups');
    return;
  }
  next();
}

export function redirectGroupOnly(req, res, next) {
  if (req.user?.isGroupOnly) {
    res.redirect(302, '/groups');
    return;
  }
  next();
}

export function requirePageAdmin(req, res, next) {
  if (!req.user || !req.user.isAdmin) {
    res.redirect(302, '/');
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