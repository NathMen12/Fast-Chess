import jwt from 'jsonwebtoken';

const ISSUER = 'fast-chess';
const AUDIENCE = 'fast-chess-web';
const ALGORITHM = 'HS256';

function sign(payload, config, subject) {
  return jwt.sign(payload, config.jwtSecret, {
    algorithm: ALGORITHM,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: config.sessionDays * 24 * 60 * 60,
    ...(subject ? { subject } : {})
  });
}

function verify(token, config) {
  if (typeof token !== 'string' || token === '') return null;
  try {
    return jwt.verify(token, config.jwtSecret, {
      algorithms: [ALGORITHM],
      issuer: ISSUER,
      audience: AUDIENCE
    });
  } catch {
    return null;
  }
}

export function signUserToken(user, config) {
  return sign({ type: 'user' }, config, String(user.id));
}

export function signGuestToken(guestId, config) {
  return sign({ type: 'guest' }, config, guestId);
}

export function verifyUserToken(token, config) {
  const payload = verify(token, config);
  if (!payload || payload.type !== 'user') return null;
  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  return { userId };
}

export function verifyGuestToken(token, config) {
  const payload = verify(token, config);
  if (!payload || payload.type !== 'guest') return null;
  if (typeof payload.sub !== 'string' || payload.sub.length < 8) return null;
  return { guestId: payload.sub };
}