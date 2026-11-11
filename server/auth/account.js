const DAY_MS = 24 * 60 * 60 * 1000;

export function displayNameNextChangeAt(user, cooldownDays, now = Date.now()) {
  if (!user?.displayNameChangedAt) return null;

  const changedAt = Date.parse(user.displayNameChangedAt);
  if (!Number.isFinite(changedAt)) return null;

  const next = changedAt + cooldownDays * DAY_MS;
  if (next <= now) return null;

  return new Date(next).toISOString();
}

export function withAccountMeta(user, config, now = Date.now()) {
  if (!user) return null;
  return {
    ...user,
    nextDisplayNameChangeAt: displayNameNextChangeAt(user, config.displayNameCooldownDays, now)
  };
}