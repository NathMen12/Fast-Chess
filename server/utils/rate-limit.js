export function createRateLimiter({
  windowMs,
  max,
  key = (req) => req.ip,
  message = 'Trop de tentatives. Reessayez plus tard.',
  now = () => Date.now(),
  logger
}) {
  const entries = new Map();

  function middleware(req, res, next) {
    const currentTime = now();
    const identity = key(req) || 'inconnu';
    let entry = entries.get(identity);

    if (!entry || entry.resetAt <= currentTime) {
      entry = { count: 0, resetAt: currentTime + windowMs };
      entries.set(identity, entry);
    }

    entry.count += 1;

    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - currentTime) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      if (entry.count === max + 1) {
        logger?.alert(`Limite de debit atteinte pour ${identity}`);
      }
      res.status(429).json({ error: message, code: 'rate_limited' });
      return;
    }

    next();
  }

  middleware.reset = () => entries.clear();

  return middleware;
}