export const SESSION_COOKIE = 'fc_session';
export const GUEST_COOKIE = 'fc_guest';

function cookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: config.sessionDays * 24 * 60 * 60 * 1000
  };
}

function clearOptions(config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/'
  };
}

export function setSessionCookie(res, token, config) {
  res.cookie(SESSION_COOKIE, token, cookieOptions(config));
}

export function clearSessionCookie(res, config) {
  res.clearCookie(SESSION_COOKIE, clearOptions(config));
}

export function setGuestCookie(res, token, config) {
  res.cookie(GUEST_COOKIE, token, cookieOptions(config));
}

export function parseCookieHeader(header) {
  const cookies = {};
  if (typeof header !== 'string' || header.trim() === '') return cookies;

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    if (!name) continue;
    let value = part.slice(separator + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      continue;
    }
    cookies[name] = value;
  }

  return cookies;
}