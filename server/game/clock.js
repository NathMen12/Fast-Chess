export function createClock(initialMs, incrementMs = 0) {
  if (!initialMs || initialMs <= 0) return null;
  return {
    initialMs,
    incrementMs: incrementMs ?? 0,
    whiteMs: initialMs,
    blackMs: initialMs,
    active: false,
    turn: 'w',
    turnStartedAt: null,
    lastBroadcastAt: 0
  };
}

export function startClock(clock, nowMs, turn = 'w') {
  if (!clock || clock.active) return;
  clock.active = true;
  clock.turn = turn;
  clock.turnStartedAt = nowMs;
}

export function stopClock(clock) {
  if (!clock) return;
  clock.active = false;
  clock.turnStartedAt = null;
}

export function remainingFor(clock, color, nowMs) {
  if (!clock) return null;
  const base = color === 'w' ? clock.whiteMs : clock.blackMs;
  if (!clock.active || clock.turnStartedAt === null || clock.turn !== color) {
    return base;
  }
  const elapsed = Math.max(0, nowMs - clock.turnStartedAt);
  return Math.max(0, base - elapsed);
}

export function snapshotClock(clock, nowMs) {
  if (!clock) return null;
  return {
    initialMs: clock.initialMs,
    incrementMs: clock.incrementMs,
    whiteMs: remainingFor(clock, 'w', nowMs),
    blackMs: remainingFor(clock, 'b', nowMs),
    active: clock.active,
    turn: clock.turn
  };
}

export function consumeMove(clock, color, nowMs) {
  if (!clock) return { timedOut: false };

  if (!clock.active || clock.turnStartedAt === null) {
    clock.turnStartedAt = nowMs;
    clock.turn = color === 'w' ? 'b' : 'w';
    return { timedOut: false };
  }

  const remaining = remainingFor(clock, color, nowMs);
  if (remaining <= 0) {
    return { timedOut: true, remaining: 0 };
  }

  clock.whiteMs = remainingFor(clock, 'w', nowMs);
  clock.blackMs = remainingFor(clock, 'b', nowMs);

  if (color === 'w') clock.whiteMs += clock.incrementMs;
  else clock.blackMs += clock.incrementMs;

  clock.turn = color === 'w' ? 'b' : 'w';
  clock.turnStartedAt = nowMs;
  return { timedOut: false, remaining };
}

export function isExpired(clock, color, nowMs) {
  if (!clock || !clock.active) return false;
  return remainingFor(clock, color, nowMs) <= 0;
}

export function formatTimeControl(initialMs, incrementMs = 0) {
  if (!initialMs) return '-';
  return `${Math.round(initialMs / 60000)}+${Math.round(incrementMs / 1000)}`;
}