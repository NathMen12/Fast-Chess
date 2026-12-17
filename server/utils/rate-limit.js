export function createRateLimiter({
  windowMs,
  max,
  key = (req) => req.ip,
  message = 'Trop de tentatives. Réessayez plus tard.',
  now = () => Date.now(),
  logger
}) {
  const entries = new Map();
  const maxEntries = 5000;
  let nextSweepAt = 0;

  function sweep(currentTime) {
    if (currentTime < nextSweepAt) return;
    nextSweepAt = currentTime + windowMs;
    for (const [key, entry] of entries) {
      if (entry.resetAt <= currentTime) entries.delete(key);
    }
    while (entries.size >= maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  }

  function middleware(req, res, next) {
    const currentTime = now();
    sweep(currentTime);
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