const MOBILE_PATTERN =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle/i;
const DESKTOP_PATTERN = /Windows NT|Macintosh|X11|CrOS|Linux x86_64|Linux i686/i;

export function detectPlatformFromUserAgent(userAgent) {
  const value = typeof userAgent === 'string' ? userAgent : '';
  if (!value) return 'unknown';
  if (MOBILE_PATTERN.test(value)) return 'mobile';
  if (DESKTOP_PATTERN.test(value)) return 'desktop';
  return 'unknown';
}

export function normalizePlatform(value) {
  return value === 'mobile' || value === 'desktop' ? value : 'unknown';
}

export function resolvePlatform({ serverPlatform, hint, strict = false }) {
  const server = normalizePlatform(serverPlatform);

  if (strict) {
    if (server !== 'unknown') return server;
    return normalizePlatform(hint);
  }

  const normalizedHint = normalizePlatform(hint);
  if (normalizedHint !== 'unknown') return normalizedHint;
  return server;
}